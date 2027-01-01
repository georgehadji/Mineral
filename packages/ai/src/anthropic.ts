import {
  TOOL_DESCRIPTION,
  notCalled,
  systemFor,
  type Provider,
  type ProviderCall,
  type ProviderResult,
  type ProviderUsage,
} from './provider.ts';

/**
 * Anthropic's own API, for its own models. It is asked before OpenRouter when
 * ANTHROPIC_API_KEY is set.
 */

interface DirectModel {
  id: string;
  /** Dollars per million tokens, from Anthropic's price list (January 2027). */
  input: number;
  output: number;
  /** The dearer price of a prompt longer than `over` tokens. */
  long?: { over: number; input: number; output: number };
}

const MODELS: Record<string, DirectModel> = {
  'anthropic/claude-opus-5.6': { id: 'claude-opus-5-6', input: 4, output: 20 },
  'anthropic/claude-opus-5': { id: 'claude-opus-5', input: 5, output: 25 },
  'anthropic/claude-sonnet-5.6': { id: 'claude-sonnet-5-6', input: 2, output: 10 },
  'anthropic/claude-haiku-5.5': {
    id: 'claude-haiku-5-5',
    input: 0.1,
    output: 0.5,
    long: { over: 100_000, input: 0.5, output: 2.5 },
  },
  'anthropic/claude-haiku-4.5': { id: 'claude-haiku-4-5', input: 1, output: 5 },
};

/** What a workspace pinned to the United States pays on top. */
const US_ONLY = 1.1;

export const servedByAnthropic = (model: string): boolean => Object.hasOwn(MODELS, model);

interface AnthropicResponse {
  content?: { type: string; name?: string; input?: unknown }[];
  stop_reason?: string | null;
  usage?: {
    input_tokens?: number;
    cache_creation_input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    output_tokens?: number;
    inference_geo?: string | null;
  };
}

/** Key order is fixed by this literal, so the same call always hashes the same way. */
function body(call: ProviderCall): string {
  const model = MODELS[call.model];
  if (!model) throw new Error(`anthropic does not serve ${call.model}`);
  return JSON.stringify({
    model: model.id,
    max_tokens: call.maxTokens,
    ...(call.temperature === null ? {} : { temperature: call.temperature }),
    system: systemFor(call),
    messages: [{ role: 'user', content: call.user }],
    tools: [{ name: call.toolName, description: TOOL_DESCRIPTION, input_schema: call.schema }],
    tool_choice: call.forceTool ? { type: 'tool', name: call.toolName } : { type: 'auto' },
  });
}

/**
 * Anthropic reports tokens and not dollars, so this is the one place a cost is
 * worked out from a price list. Without it the daily cap would have to count
 * every call at its reservation.
 */
function usageIn(response: AnthropicResponse, slug: string): ProviderUsage {
  const usage = response.usage;
  const model = MODELS[slug];
  if (!usage || !model || usage.input_tokens === undefined || usage.output_tokens === undefined) {
    return { inputTokens: null, outputTokens: null, costUsd: null };
  }
  const inputTokens =
    usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  const price = model.long && inputTokens > model.long.over ? model.long : model;
  const dollars = (inputTokens * price.input + usage.output_tokens * price.output) / 1e6;
  return {
    inputTokens,
    outputTokens: usage.output_tokens,
    costUsd: usage.inference_geo === 'us' ? dollars * US_ONLY : dollars,
  };
}

function usage(responseBody: string, model: string): ProviderUsage {
  try {
    return usageIn(JSON.parse(responseBody) as AnthropicResponse, model);
  } catch {
    return { inputTokens: null, outputTokens: null, costUsd: null };
  }
}

function parse(responseBody: string, call: { model: string; toolName: string }): ProviderResult {
  const response = JSON.parse(responseBody) as AnthropicResponse;
  const stop = response.stop_reason ?? null;
  const tool = response.content?.find((block) => block.type === 'tool_use' && block.name === call.toolName);
  // A call cut off at the token limit can still hold part of its arguments, so
  // the arguments count only when the model stopped in order to make the call.
  if (!tool || stop !== 'tool_use') {
    if (stop === 'max_tokens' || stop === 'end_turn') throw notCalled(call.toolName, stop === 'max_tokens');
    throw new Error(`the model did not call ${call.toolName}, it stopped with ${stop ?? 'no reason given'}`);
  }
  const used = usageIn(response, call.model);
  return {
    value: tool.input,
    inputTokens: used.inputTokens ?? 0,
    outputTokens: used.outputTokens ?? 0,
    costUsd: used.costUsd,
    finishReason: stop,
  };
}

export const anthropic: Provider = {
  name: 'anthropic',
  endpoint: 'https://api.anthropic.com/v1/messages',
  keyName: 'ANTHROPIC_API_KEY',
  headers: (apiKey) => ({
    'content-type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
  }),
  body,
  parse,
  usage,
  // An account without credit is answered with a 400 that says so.
  refusesAccount: (status, text) =>
    status === 401 || status === 402 || status === 403 || (status === 400 && /credit balance/i.test(text)),
};
