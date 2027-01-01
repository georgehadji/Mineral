import type { Pool, PoolClient } from 'pg';
import type { UUID } from '@mineral/domain';
import {
  canSend,
  maxCostUsd,
  parseCall,
  prepareCalls,
  NoProviderError,
  NotChargedError,
  sendCall,
  usageFor,
  type ModelOutcome,
  type ModelRequest,
  type PreparedCall,
  type ProviderUsage,
  type Transport,
} from '@mineral/ai';
import { inTransaction } from './client.ts';
import { reserveSpend, settleSpend, type ReserveOptions } from './spend-repository.ts';

/**
 * The only place a model call meets SQL. Every call is logged to
 * research.model_runs whether it hit the provider, hit the cache or failed,
 * and every live response is stored in research.model_cache under its request
 * hash.
 *
 * Replay is the point. The cache holds the exact bytes the provider returned,
 * and a hit is parsed through the same schema the live path uses, so a second
 * call with the same request produces the same object without a network round
 * trip -- and without an API key, which is what makes a recorded run
 * reproducible on a machine that has no credentials at all.
 *
 * A provider that cannot answer is followed by the next one that serves the same
 * model, and a model that cannot by the next one for its tier. Each
 * attempt reserves its own budget and leaves its own row in the log.
 */

export interface CallModelInput<T> extends ModelRequest<T> {
  researchRunId?: UUID | null;
  moduleRunId?: UUID | null;
  promptVersionId?: UUID | null;
  transport?: Transport;
  apiKey?: string;
  anthropicApiKey?: string;
  /** Refuse a live call. A replay that misses is a failure, not a fresh call. */
  cacheOnly?: boolean;
  /**
   * Throws when the answer parses but breaks a rule of its caller. It runs
   * before the answer is cached, because a cached answer is final: the same
   * request gets it back every time.
   */
  accept?: (value: T) => void;
  /** The daily budget; read from the environment when absent. */
  spend?: ReserveOptions;
}

export interface CallModelResult<T> {
  modelRunId: UUID;
  provider: string;
  /** The model that answered, which is a fallback when the first could not. */
  model: string;
  value: T;
  /** True when the provider was never contacted. */
  cached: boolean;
  requestHash: string;
  responseHash: string;
  inputTokens: number;
  outputTokens: number;
  /** What the provider charged. Zero for a cache hit, null if unreported. */
  costUsd: number | null;
  latencyMs: number | null;
}

interface CacheRow {
  response_body: string;
}

/** A model was asked and gave no usable answer, so another one may. */
class ModelFailure extends Error {
  readonly reason: unknown;
  /** True when it did answer, and the answer was the problem. */
  readonly answered: boolean;
  constructor(reason: unknown, answered: boolean) {
    super(messageOf(reason));
    this.reason = reason;
    this.answered = answered;
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export async function callModel<T>(pool: Pool, input: CallModelInput<T>): Promise<CallModelResult<T>> {
  // A schema that cannot be expressed is a programming error, not a failed
  // call, so it throws here and is not logged as one.
  const calls = prepareCalls(input);

  // Every model's stored answer is looked for before any model is asked. A
  // question a fallback answered has its answer, and asking again is free.
  for (const call of calls) {
    const outcome = await replay(pool, call.requestHash, (body) => readAnswer(input, call, body));
    if (outcome) return record(pool, input, call, outcome, null);
  }
  if (input.cacheOnly) {
    const error = new Error(`no cached response for request ${calls[0].requestHash}`);
    await logFailure(pool, input, calls[0], null, error);
    throw error;
  }

  // With no key at all the last call is tried anyway, to fail with the reason.
  const sendable = calls.filter((call) => canSend(call, input));
  const failures: { model: string; reason: unknown }[] = [];
  const outOfUse = new Set<string>();
  for (const call of sendable.length > 0 ? sendable : calls.slice(-1)) {
    if (outOfUse.has(call.provider) || outOfUse.has(call.model)) continue;
    try {
      return await askModel(pool, input, call);
    } catch (error) {
      // The budget and the database are the same for every model.
      if (!(error instanceof ModelFailure)) throw error;
      // No key or credit there rules out the provider. A bad answer rules out
      // the model, which would only be paid to give it again elsewhere.
      if (error.reason instanceof NoProviderError) outOfUse.add(call.provider);
      if (error.answered) outOfUse.add(call.model);
      failures.push({ model: call.model, reason: error.reason });
    }
  }
  if (failures.length === 1) throw failures[0]!.reason;
  throw new Error(
    `no model gave a usable answer: ${failures.map((f) => `${f.model}: ${messageOf(f.reason)}`).join('; ')}`,
    { cause: failures[0]!.reason },
  );
}

function readAnswer<T>(input: CallModelInput<T>, call: PreparedCall<T>, body: string): ModelOutcome<T> {
  const outcome = parseCall(call, body);
  input.accept?.(outcome.value);
  return outcome;
}

/** One live call to one model. Throws ModelFailure when that model is at fault. */
async function askModel<T>(
  pool: Pool,
  input: CallModelInput<T>,
  call: PreparedCall<T>,
): Promise<CallModelResult<T>> {
  let reservation: UUID;
  try {
    reservation = await reserveSpend(pool, maxCostUsd(call), input.spend);
  } catch (error) {
    await logFailure(pool, input, call, null, error);
    throw error;
  }

  let answered: string | null = null;
  let live: LiveAnswer;
  let outcome: ModelOutcome<T>;
  try {
    const sent = await sendCall(call, input);
    answered = sent.body;
    live = { ...sent, reservation };
    outcome = readAnswer(input, call, sent.body);
  } catch (error) {
    // Usage comes from the response itself: an answer that could not be read
    // was charged for all the same.
    const usage = answered === null ? null : usageFor(call, answered);
    await settleSpend(pool, reservation, error instanceof NotChargedError ? 0 : (usage?.costUsd ?? null));
    await logFailure(pool, input, call, usage, error);
    throw new ModelFailure(error, answered !== null);
  }

  try {
    return await record(pool, input, call, outcome, live);
  } catch (error) {
    await settleSpend(pool, reservation, outcome.costUsd);
    await logFailure(pool, input, call, outcome, error);
    throw error;
  }
}

interface LiveAnswer {
  body: string;
  latencyMs: number;
  reservation: UUID;
}

/** Stores and logs an answer. `live` is null for one that came from the cache. */
async function record<T>(
  pool: Pool,
  input: CallModelInput<T>,
  call: PreparedCall<T>,
  outcome: ModelOutcome<T>,
  live: LiveAnswer | null,
): Promise<CallModelResult<T>> {
  // The provider reports what it charged, so cost is recorded rather than
  // estimated from a price table that would have to be kept current.
  // A cache hit cost nothing; its tokens stay recorded, so the saving is
  // computable from the log rather than guessed.
  const costUsd = live ? outcome.costUsd : 0;
  const latencyMs = live?.latencyMs ?? null;
  const modelRunId = await inTransaction(pool, async (client) => {
    if (live) {
      await writeCache(client, call, live.body, outcome, outcome.costUsd);
      await settleSpend(client, live.reservation, outcome.costUsd);
    }
    return logModelRun(client, {
      input,
      call,
      status: live ? 'completed' : 'cached',
      inputTokens: outcome.inputTokens,
      outputTokens: outcome.outputTokens,
      responseHash: outcome.responseHash,
      costUsd,
      latencyMs,
      error: null,
    });
  });
  return {
    modelRunId,
    provider: call.provider,
    model: call.model,
    value: outcome.value,
    cached: live === null,
    requestHash: call.requestHash,
    responseHash: outcome.responseHash,
    inputTokens: outcome.inputTokens,
    outputTokens: outcome.outputTokens,
    costUsd,
    latencyMs,
  };
}

async function logFailure<T>(
  pool: Pool,
  input: CallModelInput<T>,
  call: PreparedCall<T>,
  usage: ProviderUsage | null,
  error: unknown,
): Promise<void> {
  await logModelRun(pool, {
    input,
    call,
    status: 'failed',
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    responseHash: null,
    costUsd: usage?.costUsd ?? null,
    latencyMs: null,
    error: { message: messageOf(error) },
  });
}

/**
 * The cached answer, if there is one that still passes. One that does not was
 * stored before it was checked, or the rules have moved since; either way it
 * can only fail, so it goes and the provider is asked again. The log of the
 * call that produced it is a separate table and stays.
 */
async function replay<R>(
  pool: Pool,
  requestHash: string,
  read: (body: string) => R,
): Promise<R | null> {
  const cached = await readCache(pool, requestHash);
  if (!cached) return null;
  try {
    return read(cached.response_body);
  } catch {
    await pool.query(`delete from research.model_cache where request_hash = $1`, [requestHash]);
    return null;
  }
}

async function readCache(pool: Pool, requestHash: string): Promise<CacheRow | null> {
  const { rows } = await pool.query<CacheRow>(
    `select response_body from research.model_cache where request_hash = $1`,
    [requestHash],
  );
  return rows[0] ?? null;
}

async function writeCache<T>(
  client: PoolClient,
  call: PreparedCall<T>,
  responseBody: string,
  outcome: { responseHash: string; inputTokens: number; outputTokens: number },
  cost: number | null,
): Promise<void> {
  await client.query(
    `insert into research.model_cache
       (request_hash, provider, model, request_body, response_body, response_hash,
        input_tokens, output_tokens, cost_usd)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     on conflict (request_hash) do nothing`,
    [
      call.requestHash,
      call.provider,
      call.model,
      call.body,
      responseBody,
      outcome.responseHash,
      outcome.inputTokens,
      outcome.outputTokens,
      cost,
    ],
  );
}

interface LogInput<T> {
  input: CallModelInput<T>;
  call: PreparedCall<T>;
  status: 'completed' | 'cached' | 'failed';
  inputTokens: number | null;
  outputTokens: number | null;
  responseHash: string | null;
  costUsd: number | null;
  latencyMs: number | null;
  error: { message: string } | null;
}

/** The audit row. Bodies live in the cache, so only the hashes go here. */
async function logModelRun<T>(client: PoolClient | Pool, log: LogInput<T>): Promise<UUID> {
  const { rows } = await client.query<{ id: string }>(
    `insert into research.model_runs
       (research_run_id, module_run_id, provider, model, prompt_version_id, temperature,
        input_tokens, output_tokens, latency_ms, cost_usd, request_hash, response_hash, status, error)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb)
     returning id`,
    [
      log.input.researchRunId ?? null,
      log.input.moduleRunId ?? null,
      log.call.provider,
      log.call.model,
      log.input.promptVersionId ?? null,
      log.call.temperature,
      log.inputTokens,
      log.outputTokens,
      log.latencyMs,
      log.costUsd,
      log.call.requestHash,
      log.responseHash,
      log.status,
      log.error ? JSON.stringify(log.error) : null,
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('could not log the model run');
  return id;
}
