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
 * OpenRouter, which reaches every model in the routing table with one key.
 *
 * OpenRouter reports what each call actually cost, so cost is a recorded fact
 * rather than a number computed from a price table that has to be kept current.
 */

export const OPENROUTER_PROVIDER = 'openrouter';
export const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

/**
 * The exact bytes sent, and the exact bytes the request hash covers. Key order
 * is fixed by this literal, so the same call always hashes the same way.
 *
 * require_parameters keeps the request away from any upstream endpoint that
 * would silently drop the tool definition and answer in prose instead.
 */
export function buildRequestBody(call: ProviderCall): string {
  return JSON.stringify({
    model: call.model,
    max_tokens: call.maxTokens,
    ...(call.temperature === null ? {} : { temperature: call.temperature }),
    messages: [
      { role: 'system', content: systemFor(call) },
      { role: 'user', content: call.user },
    ],
    tools: [
      {
        type: 'function',
        function: { name: call.toolName, description: TOOL_DESCRIPTION, parameters: call.schema },
      },
    ],
    tool_choice: call.forceTool ? { type: 'function', function: { name: call.toolName } } : 'auto',
    provider: { require_parameters: true },
  });
}

export function requestHeaders(apiKey: string, siteUrl = process.env.OPENROUTER_SITE_URL): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${apiKey}`,
    'x-title': 'Mineral',
  };
  // Optional attribution, and only what the operator chose to publish.
  if (siteUrl) headers['http-referer'] = siteUrl;
  return headers;
}

interface ToolCall {
  type?: string;
  function?: { name?: string; arguments?: string };
}

interface OpenRouterResponse {
  error?: { code?: number | string; message?: string };
  choices?: { finish_reason?: string | null; message?: { tool_calls?: ToolCall[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}

/**
 * What a response says it used, whether or not its answer can be read. An
 * unusable answer was still paid for, and the log has to say so.
 */
export function usageOf(body: string): ProviderUsage {
  const none = { inputTokens: null, outputTokens: null, costUsd: null };
  try {
    const usage = (JSON.parse(body) as OpenRouterResponse).usage;
    if (!usage) return none;
    return {
      inputTokens: usage.prompt_tokens ?? null,
      outputTokens: usage.completion_tokens ?? null,
      costUsd: typeof usage.cost === 'number' ? usage.cost : null,
    };
  } catch {
    return none;
  }
}

export function parseResponseBody(body: string, toolName: string): ProviderResult {
  const response = JSON.parse(body) as OpenRouterResponse;
  if (response.error) {
    const { code, message } = response.error;
    throw new Error(`openrouter returned an error: ${code ?? 'unknown'} ${message ?? ''}`.trim());
  }
  const choice = response.choices?.[0];
  const finishReason = choice?.finish_reason ?? null;
  const call = choice?.message?.tool_calls?.find((c) => c.function?.name === toolName);
  if (!call?.function?.arguments) {
    throw notCalled(toolName, finishReason === 'length');
  }

  let value: unknown;
  try {
    value = JSON.parse(call.function.arguments);
  } catch {
    throw new Error(`${toolName} was called with arguments that are not valid JSON`);
  }

  return {
    value,
    inputTokens: response.usage?.prompt_tokens ?? 0,
    outputTokens: response.usage?.completion_tokens ?? 0,
    costUsd: typeof response.usage?.cost === 'number' ? response.usage.cost : null,
    finishReason,
  };
}

/** The key is refused, or the account has no credit. */
const ACCOUNT_REFUSED = new Set([401, 402]);

export const openrouter: Provider = {
  name: OPENROUTER_PROVIDER,
  endpoint: OPENROUTER_ENDPOINT,
  keyName: 'OPENROUTER_API_KEY',
  headers: (apiKey) => requestHeaders(apiKey),
  body: buildRequestBody,
  parse: (body, { toolName }) => parseResponseBody(body, toolName),
  usage: usageOf,
  refusesAccount: (status) => ACCOUNT_REFUSED.has(status),
};
