import type { JsonSchema } from './json-schema.ts';

/**
 * What the gateway needs from a provider. Everything provider-shaped lives in
 * one file per provider: the URL, the headers, the tool-call convention used to
 * get structured output, and how a response says what it used.
 */
export interface Provider {
  name: string;
  endpoint: string;
  /** The environment variable its key is read from. */
  keyName: string;
  headers(apiKey: string): Record<string, string>;
  /** The exact bytes to send, and the exact bytes the request hash covers. */
  body(call: ProviderCall): string;
  parse(body: string, call: { model: string; toolName: string }): ProviderResult;
  /** What a response says it used, whether or not its answer can be read. */
  usage(body: string, model: string): ProviderUsage;
  /** A refusal of the key or the account, which every model there would meet. */
  refusesAccount(status: number, body: string): boolean;
}

export interface ProviderCall {
  /** Always the OpenRouter slug, whichever provider is asked. */
  model: string;
  system: string;
  user: string;
  toolName: string;
  schema: JsonSchema;
  maxTokens: number;
  /**
   * Omitted from the body entirely when null. The newer Anthropic models reject
   * the parameter outright -- "`temperature` is deprecated for this model" --
   * so sending it to them fails the call.
   */
  temperature: number | null;
  /**
   * False for the models that reject a forced tool call with a 400. They are
   * told to call the tool instead. That is an instruction and not a guarantee,
   * so an answer in prose is still refused when it is parsed.
   */
  forceTool: boolean;
}

export interface ProviderUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  /** What the call cost, or null when that is not known. */
  costUsd: number | null;
}

export interface ProviderResult {
  /** The tool arguments, still unvalidated: the schema parse happens above. */
  value: unknown;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  finishReason: string | null;
}

export const TOOL_DESCRIPTION = 'Record the answer in exactly this structure.';

/** The system prompt, with the instruction that stands in for a forced tool call. */
export const systemFor = (call: ProviderCall): string =>
  call.forceTool
    ? call.system
    : `${call.system}\n\nAnswer by calling the ${call.toolName} tool exactly once. Do not answer in prose.`;

export const notCalled = (toolName: string, truncated: boolean): Error =>
  new Error(
    `the model did not call ${toolName}` +
      (truncated ? ', stopped at the token limit so the answer was cut off' : ''),
  );
