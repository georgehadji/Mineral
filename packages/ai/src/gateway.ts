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

/** OpenRouter slugs, checked against its published model list. */
export const ROUTING: Record<ModelTier, string> = {
  cheap: 'anthropic/claude-haiku-5.5',
  strong: 'anthropic/claude-opus-5.6',
};

/**
 * Who answers when a tier's model is down, rate limited or declines, in order.
 * OpenRouter does the switching inside the one request. Each is from another
 * maker, so one provider's outage does not take the whole tier with it.
 */
export const FALLBACKS: Record<ModelTier, readonly string[]> = {
  cheap: ['openai/gpt-6-luna-pro', 'mistralai/mistral-5-flash'],
  strong: ['openai/gpt-6.2-sol', 'google/gemini-4-neon'],
};

/**
 * The most a tier can charge, in dollars per million tokens: the dearest of its
 * model and FALLBACKS at any prompt length (Haiku 5.5 costs five times more past
 * 100K tokens), plus 10% for regional endpoints (OpenRouter, January 2027).
 * Used only to reserve budget before a call; what is recorded is always what
 * the provider reports. A model that is not listed is assumed to be the strong one.
 */
const PRICE_CEILING: Record<string, { input: number; output: number }> = {
  [ROUTING.cheap]: { input: 0.55, output: 2.75 },
  [ROUTING.strong]: { input: 4.4, output: 22 },
};

/** An upper estimate of one call: a token is never taken to exceed 3 bytes. */
export function maxCostUsd(call: PreparedRequest): number {
  const price = PRICE_CEILING[call.model] ?? PRICE_CEILING[ROUTING.strong]!;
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

export function modelFor(task: ModelTask): string {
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
  /** Pins the model instead of routing, so a re-run can use the original. No fallbacks. */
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

export function prepareCall<T>(request: ModelRequest<T>): PreparedCall<T> {
  const model = request.model ?? modelFor(request.task);
  const toolName = request.toolName ?? DEFAULT_TOOL_NAME;
  const maxTokens = request.maxTokens ?? DEFAULT_MAX_TOKENS;
  const body = buildRequestBody({
    model,
    fallbacks: request.model ? [] : FALLBACKS[TASK_TIERS[request.task]],
    system: request.system,
    user: request.user,
    toolName,
    schema: zodToJsonSchema(request.schema),
    maxTokens,
    temperature: TEMPERATURE,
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
    if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'EAI_AGAIN') throw new NotChargedError(message);
    throw new Error(message, { cause: error });
  }
  return { status: response.status, body: await response.text() };
};

/** A call that failed before the model ran, so it cost nothing. */
export class NotChargedError extends Error {
  override readonly name = 'NotChargedError';
}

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
    throw new NotChargedError('OPENROUTER_API_KEY is not set; a live call needs one, a cached call does not');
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
    throw MAY_HAVE_RUN.has(response.status) ? new Error(message) : new NotChargedError(message);
  }
  return { body: response.body, latencyMs };
}

export interface ModelOutcome<T> {
  value: T;
  /** The model that answered, which a fallback makes differ from the one asked. */
  model: string | null;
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
    model: result.model,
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
