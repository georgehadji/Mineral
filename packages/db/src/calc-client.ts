/**
 * The analytics service, as a seam. It is the only thing outside the workspace
 * this package calls for a number, and keeping it one function is what keeps
 * the tests off the network.
 */
export type CalcFn = (
  method: string,
  inputs: Record<string, unknown>,
  currency: string,
) => Promise<unknown>;

export class CalcError extends Error {
  override readonly name = 'CalcError';
}

/** Arithmetic on a handful of numbers. Longer than this and it is not coming. */
const TIMEOUT_MS = 30_000;

export const analyticsUrl = (): string => process.env.ANALYTICS_URL ?? 'http://127.0.0.1:8000';

export function httpCalc(baseUrl = analyticsUrl()): CalcFn {
  return async (method, inputs, currency) => {
    const response = await fetch(`${baseUrl}/calc/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ inputs, currency }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((error: Error) => {
      throw new CalcError(
        `the analytics service at ${baseUrl} is not answering (${error.message}); start it with pnpm analytics`,
      );
    });
    // Read as text first: a proxy or a crash answers in something that is not
    // JSON, and "unexpected token <" says nothing about which service failed.
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new CalcError(`${method} failed: ${baseUrl} answered ${response.status} with ${text.slice(0, 200) || 'nothing'}`);
    }
    if (!response.ok) {
      const detail = (body as { detail?: unknown } | null)?.detail ?? body;
      throw new CalcError(`${method} failed: ${JSON.stringify(detail)}`);
    }
    return body;
  };
}
