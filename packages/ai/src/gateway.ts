import { createHash } from 'node:crypto';
import type { ZodType, ZodTypeDef } from 'zod';
import { anthropic, servedByAnthropic } from './anthropic.ts';
import { openrouter } from './openrouter.ts';
import type { Provider, ProviderUsage } from './provider.ts';
import { zodToJsonSchema } from './json-schema.ts';

/**
 * The gateway. It prepares a call, sends it, and parses what comes back; it
 * never decides whether to send. That split is what makes the cache possible:
 * a hit and a miss go through the same parse, so a replayed answer is the same
 * answer, not a similar one.
 */

export type ModelTier = 'cheap' | 'strong' | 'reviewer' | 'translator';

/**
 * OpenRouter slugs, checked against its published model list. The first model
 * of a tier answers; the rest are asked in order when it cannot. The second is
 * the model the tier used before, the third comes from another maker, so that
 * neither a bad release nor an outage at one company stops a run. A model
 * Anthropic serves is asked there first and on OpenRouter second.
 *
 * The reviewer has no second model on purpose: the operator asked for every
 * finding to be checked by this one, and a check by another has to be a
 * decision rather than an outage. The translator has none either: a page can
 * show the English until this one answers.
 */
export const ROUTING: Record<ModelTier, readonly [string, ...string[]]> = {
  cheap: ['anthropic/claude-haiku-5.5', 'anthropic/claude-haiku-4.5', 'google/gemini-helium'],
  strong: ['anthropic/claude-opus-5.6', 'anthropic/claude-opus-5', 'openai/gpt-6.2-sol'],
  reviewer: ['anthropic/claude-sonnet-5.6'],
  translator: ['anthropic/claude-sonnet-5.6'],
};

interface ModelTraits {
  /**
   * The most the model charges, in dollars per million tokens, taken from
   * OpenRouter's dearest regional endpoint (January 2027), which is no less than
   * Anthropic's own price. Used only to reserve budget before a call.
   */
  input: number;
  output: number;
  /** False for a model that answers a forced tool call with a 400. */
  forcedTool: boolean;
}

const PROVIDERS: Record<string, Provider> = { anthropic, openrouter };

const providersFor = (model: string): Provider[] =>
  servedByAnthropic(model) ? [anthropic, openrouter] : [openrouter];

const MODELS: Record<string, ModelTraits> = {
  // Anthropic charges prompts over 100K tokens five times as much; this is that price.
  'anthropic/claude-haiku-5.5': { input: 0.55, output: 2.75, forcedTool: true },
  'anthropic/claude-haiku-4.5': { input: 1.1, output: 5.5, forcedTool: true },
  'google/gemini-helium': { input: 1.65, output: 8.25, forcedTool: true },
  'anthropic/claude-opus-5.6': { input: 4.4, output: 22, forcedTool: false },
  'anthropic/claude-opus-5': { input: 5.5, output: 27.5, forcedTool: true },
  'anthropic/claude-sonnet-5.6': { input: 2.2, output: 11, forcedTool: false },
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

export type ModelTask = 'extraction' | 'classification' | 'synthesis' | 'verification' | 'translation';

/**
 * Reading a number out of a filing is mechanical and goes to the cheap tier.
 * Synthesis goes to the strong one: it is where a wrong answer is both most
 * expensive and hardest to notice. Verification goes to a model that writes
 * none of the findings, so that nothing marks its own work.
 */
export const TASK_TIERS: Record<ModelTask, ModelTier> = {
  extraction: 'cheap',
  classification: 'cheap',
  synthesis: 'strong',
  verification: 'reviewer',
  translation: 'translator',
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

/**
 * The same question for every model and provider that may answer it, in order.
 * It lists them all whether or not a key is set, because a stored answer can
 * be replayed without one; `canSend` says which can be asked live.
 */
export function prepareCalls<T>(request: ModelRequest<T>): [PreparedCall<T>, ...PreparedCall<T>[]] {
  const models = request.model ? [request.model] : modelsFor(request.task);
  const [first, ...rest] = models.flatMap((model) =>
    providersFor(model).map((provider) => prepareFor(request, model, provider)),
  );
  return [first!, ...rest];
}

function prepareFor<T>(request: ModelRequest<T>, model: string, provider: Provider): PreparedCall<T> {
  const toolName = request.toolName ?? DEFAULT_TOOL_NAME;
  const maxTokens = request.maxTokens ?? DEFAULT_MAX_TOKENS;
  const body = provider.body({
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
    provider: provider.name,
    model,
    toolName,
    temperature: TEMPERATURE,
    maxTokens,
    body,
    requestHash: sha256(`${provider.name}\n${body}`),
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
    const message = `${new URL(url).hostname} could not be reached: ${code ?? (error as Error).message}`;
    if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'EAI_AGAIN') {
      throw new NoProviderError(message);
    }
    throw new Error(message, { cause: error });
  }
  return { status: response.status, body: await response.text() };
};

/** A call that failed before the model ran, so it cost nothing. */
export class NotChargedError extends Error {
  override readonly name: string = 'NotChargedError';
}

/** A failure no other model there would escape: no key, no credit, no connection. */
export class NoProviderError extends NotChargedError {
  override readonly name = 'NoProviderError';
}

/** Statuses a gateway gives when it stopped waiting for a model that may have run. */
const MAY_HAVE_RUN = new Set([408, 504, 524]);

export interface SendOptions {
  transport?: Transport;
  /** The OpenRouter key; read from the environment when absent. */
  apiKey?: string;
  /** The Anthropic key; read from the environment when absent. */
  anthropicApiKey?: string;
}

const providerOf = (call: PreparedRequest): Provider => {
  const provider = PROVIDERS[call.provider];
  if (!provider) throw new Error(`unknown provider ${call.provider}`);
  return provider;
};

function keyFor(provider: Provider, options: SendOptions): string | undefined {
  const given = provider === anthropic ? options.anthropicApiKey : options.apiKey;
  return given ?? process.env[provider.keyName];
}

/** Whether there is a key to send this call with. */
export const canSend = (call: PreparedRequest, options: SendOptions = {}): boolean =>
  Boolean(keyFor(providerOf(call), options));

export async function sendCall(
  call: PreparedRequest,
  options: SendOptions = {},
): Promise<{ body: string; latencyMs: number }> {
  const provider = providerOf(call);
  const apiKey = keyFor(provider, options);
  if (!apiKey) {
    throw new NoProviderError(`${provider.keyName} is not set; a live call needs one, a cached call does not`);
  }
  const transport = options.transport ?? fetchTransport;
  const started = Date.now();
  const response = await transport(provider.endpoint, {
    method: 'POST',
    headers: provider.headers(apiKey),
    body: call.body,
  });
  const latencyMs = Date.now() - started;
  if (response.status !== 200) {
    const message = `${provider.name} returned ${response.status}: ${response.body.slice(0, 300)}`;
    if (provider.refusesAccount(response.status, response.body)) throw new NoProviderError(message);
    throw MAY_HAVE_RUN.has(response.status) ? new Error(message) : new NotChargedError(message);
  }
  return { body: response.body, latencyMs };
}

export interface ModelOutcome<T> {
  value: T;
  responseHash: string;
  inputTokens: number;
  outputTokens: number;
  /** What the call cost. Null when the provider did not say. */
  costUsd: number | null;
  finishReason: string | null;
}

/** Zod parse of every gateway response, cached or live, without exception. */
export function parseCall<T>(call: PreparedCall<T>, responseBody: string): ModelOutcome<T> {
  const result = providerOf(call).parse(responseBody, call);
  return {
    value: call.schema.parse(result.value),
    responseHash: sha256(responseBody),
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    costUsd: result.costUsd,
    finishReason: result.finishReason,
  };
}

/** What a response used. An unusable answer was still paid for, and the log has to say so. */
export const usageFor = (call: PreparedRequest, responseBody: string): ProviderUsage =>
  providerOf(call).usage(responseBody, call.model);

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
