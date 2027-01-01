import { createHash } from 'node:crypto';
import type { ZodType, ZodTypeDef } from 'zod';
import {
  OPENROUTER_ENDPOINT,
  OPENROUTER_PROVIDER,
  buildRequestBody,
  parseResponseBody,
  requestHeaders,
} from './openrouter.ts';
import { zodToJsonSchema } from './json-schema.ts';

/**
 * The gateway. It prepares a call, sends it, and parses what comes back; it
 * never decides whether to send. That split is what makes the cache possible:
 * a hit and a miss go through the same parse, so a replayed answer is the same
 * answer, not a similar one.
 */

export type ModelTier = 'cheap' | 'strong';

/**
 * OpenRouter slugs, checked against its published model list. The first model
 * of a tier answers; the rest are asked in order when it cannot. The second is
 * the model the tier used before, the third comes from another maker, so that
 * neither a bad release nor an outage at one company stops a run.
 */
export const ROUTING: Record<ModelTier, readonly [string, ...string[]]> = {
  cheap: ['anthropic/claude-haiku-5.5', 'anthropic/claude-haiku-4.5', 'google/gemini-helium'],
  strong: ['anthropic/claude-opus-5.6', 'anthropic/claude-opus-5', 'openai/gpt-6.2-sol'],
};

interface ModelTraits {
  /**
   * The most the model charges, in dollars per million tokens, taken from
   * OpenRouter's dearest regional endpoint (January 2027). Used only to reserve
   * budget before a call; what is recorded is always what the provider reports.
   */
  input: number;
  output: number;
  /** False for a model that answers a forced tool call with a 400. */
  forcedTool: boolean;
}

const MODELS: Record<string, ModelTraits> = {
  // Anthropic charges prompts over 100K tokens five times as much; this is that price.
  'anthropic/claude-haiku-5.5': { input: 0.55, output: 2.75, forcedTool: true },
  'anthropic/claude-haiku-4.5': { input: 1.1, output: 5.5, forcedTool: true },
  'google/gemini-helium': { input: 1.65, output: 8.25, forcedTool: true },
  'anthropic/claude-opus-5.6': { input: 4.4, output: 22, forcedTool: false },
  'anthropic/claude-opus-5': { input: 5.5, output: 27.5, forcedTool: true },
  'openai/gpt-6.2-sol': { input: 2.4, output: 12, forcedTool: true },
};

/** A model that is not listed is assumed to cost as much as the dearest one here. */
const UNLISTED: ModelTraits = {
  input: Math.max(...Object.values(MODELS).map((m) => m.input)),
  output: Math.max(...Object.values(MODELS).map((m) => m.output)),
  forcedTool: true,
};

const traitsOf = (model: string): ModelTraits => MODELS[model] ?? UNLISTED;

/** An upper estimate of one call: a token is never taken to exceed 3 bytes. */
export function maxCostUsd(call: PreparedRequest): number {
  const price = traitsOf(call.model);
  const inputTokens = Buffer.byteLength(call.body) / 3;
  return (inputTokens * price.input + call.maxTokens * price.output) / 1e6;
}

export type ModelTask = 'extraction' | 'classification' | 'synthesis' | 'verification';

/**
 * Reading a number out of a filing is mechanical and goes to the cheap tier.
 * Synthesis and verification go to the strong one: they are where a wrong
 * answer is both most expensive and hardest to notice.
 */
export const TASK_TIERS: Record<ModelTask, ModelTier> = {
  extraction: 'cheap',
  classification: 'cheap',
  synthesis: 'strong',
  verification: 'strong',
};

/** The models for a task, in the order they are asked. */
export function modelsFor(task: ModelTask): readonly [string, ...string[]] {
  const tier = TASK_TIERS[task];
  if (!tier) throw new Error(`no tier configured for task ${task}`);
  return ROUTING[tier];
}

/**
 * A thesis that changes because a sampler rolled differently is not a thesis,
 * which is why this was 0. It is now null, meaning the parameter is not sent
 * at all: the models in ROUTING deprecated it and answer a request carrying it
 * with "`temperature` is deprecated for this model", a 400 rather than a
 * warning. The intent is unchanged and the knob is simply gone; determinism
 * now rests on the provider default plus the model_cache, which replays a
 * stored answer for an identical request rather than asking twice.
 */
export const TEMPERATURE: number | null = null;
/**
 * 4096 was not enough for the deep recipe against a real filing. bear_case ran
 * out mid-object and came back as "arguments that are not valid JSON", which
 * reads like a model fault and is a budget one. supply_chain_position finished
 * on exactly 4096, meaning the module that proposes facilities was being
 * trimmed at the ceiling without anything saying so.
 */
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_TOOL_NAME = 'record_result';

export interface ModelRequest<T> {
  task: ModelTask;
  system: string;
  user: string;
  /**
   * Only the parsed type matters here. A schema with defaults has an input
   * type that differs from its output; the gateway cares about what comes
   * back, so the input side stays open.
   */
  schema: ZodType<T, ZodTypeDef, unknown>;
  toolName?: string;
  maxTokens?: number;
  /** Pins one model, with no fallback, so a re-run can use the original. */
  model?: string;
}

export interface PreparedRequest {
  provider: string;
  model: string;
  toolName: string;
  /** Null when the parameter is not sent at all; see TEMPERATURE. */
  temperature: number | null;
  maxTokens: number;
  /** Exact bytes to send. */
  body: string;
  /** Cache key. Covers everything that can change the answer. */
  requestHash: string;
}

export interface PreparedCall<T> extends PreparedRequest {
  schema: ZodType<T, ZodTypeDef, unknown>;
}

/** The same question put to each model that may answer it, in order. */
export function prepareCalls<T>(request: ModelRequest<T>): [PreparedCall<T>, ...PreparedCall<T>[]] {
  const [first, ...rest] = request.model ? ([request.model] as const) : modelsFor(request.task);
  return [prepareFor(request, first), ...rest.map((model) => prepareFor(request, model))];
}

/** The call for the model that is asked first. */
export function prepareCall<T>(request: ModelRequest<T>): PreparedCall<T> {
  return prepareCalls(request)[0];
}

function prepareFor<T>(request: ModelRequest<T>, model: string): PreparedCall<T> {
  const toolName = request.toolName ?? DEFAULT_TOOL_NAME;
  const maxTokens = request.maxTokens ?? DEFAULT_MAX_TOKENS;
  const body = buildRequestBody({
    model,
    system: request.system,
    user: request.user,
    toolName,
    schema: zodToJsonSchema(request.schema),
    maxTokens,
    temperature: TEMPERATURE,
    forceTool: traitsOf(model).forcedTool,
  });
  return {
    provider: OPENROUTER_PROVIDER,
    model,
    toolName,
    temperature: TEMPERATURE,
    maxTokens,
    body,
    requestHash: sha256(`${OPENROUTER_PROVIDER}\n${body}`),
    schema: request.schema,
  };
}

export interface TransportResponse {
  status: number;
  body: string;
}

export type Transport = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<TransportResponse>;

/** A long answer at the token limit takes minutes, not this many. */
const CALL_TIMEOUT_MS = 5 * 60_000;

const fetchTransport: Transport = async (url, init) => {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  } catch (error) {
    // No connection means no request, so nothing was charged. Any other
    // failure, a timeout above all, may have come after the model ran.
    const code = ((error as Error).cause as { code?: string } | undefined)?.code;
    const message = `openrouter could not be reached: ${code ?? (error as Error).message}`;
    if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'EAI_AGAIN') {
      throw new NoModelError(message);
    }
    throw new Error(message, { cause: error });
  }
  return { status: response.status, body: await response.text() };
};

/** A call that failed before the model ran, so it cost nothing. */
export class NotChargedError extends Error {
  override readonly name: string = 'NotChargedError';
}

/** A failure no other model would escape: no key, no credit, no connection. */
export class NoModelError extends NotChargedError {
  override readonly name = 'NoModelError';
}

/** The key is refused, or the account has no credit. */
const ACCOUNT_REFUSED = new Set([401, 402]);

/** Statuses a gateway gives when it stopped waiting for a model that may have run. */
const MAY_HAVE_RUN = new Set([408, 504, 524]);

export interface SendOptions {
  transport?: Transport;
  apiKey?: string;
}

export async function sendCall(
  call: PreparedRequest,
  options: SendOptions = {},
): Promise<{ body: string; latencyMs: number }> {
  const apiKey = options.apiKey ?? process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new NoModelError('OPENROUTER_API_KEY is not set; a live call needs one, a cached call does not');
  }
  const transport = options.transport ?? fetchTransport;
  const started = Date.now();
  const response = await transport(OPENROUTER_ENDPOINT, {
    method: 'POST',
    headers: requestHeaders(apiKey),
    body: call.body,
  });
  const latencyMs = Date.now() - started;
  if (response.status !== 200) {
    const message = `openrouter returned ${response.status}: ${response.body.slice(0, 300)}`;
    if (ACCOUNT_REFUSED.has(response.status)) throw new NoModelError(message);
    throw MAY_HAVE_RUN.has(response.status) ? new Error(message) : new NotChargedError(message);
  }
  return { body: response.body, latencyMs };
}

export interface ModelOutcome<T> {
  value: T;
  responseHash: string;
  inputTokens: number;
  outputTokens: number;
  /** What the provider says the call cost. Null when it did not say. */
  costUsd: number | null;
  finishReason: string | null;
}

/** Zod parse of every gateway response, cached or live, without exception. */
export function parseCall<T>(call: PreparedCall<T>, responseBody: string): ModelOutcome<T> {
  const result = parseResponseBody(responseBody, call.toolName);
  return {
    value: call.schema.parse(result.value),
    responseHash: sha256(responseBody),
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    costUsd: result.costUsd,
    finishReason: result.finishReason,
  };
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
