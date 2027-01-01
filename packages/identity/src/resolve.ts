import { normalizeCik, normalizeIsin, normalizeName, normalizeTicker, toMic } from './identifiers.ts';

/**
 * What a query is, before anything is looked up. Deciding this first keeps each
 * reading honest: `LSE:MP` is a ticker on London and nothing else, so when
 * London has no such ticker the answer is that, and not MP on New York.
 */
export type ParsedQuery =
  | { kind: 'empty' }
  | { kind: 'cik'; cik: string }
  | { kind: 'isin'; isin: string }
  /**
   * Digits alone. The SEC numbers its filers and Shanghai and Shenzhen number
   * their listings, and nothing in `600111` says which this is.
   */
  | { kind: 'number'; cik: string; ticker: string | null }
  | { kind: 'qualified_ticker'; ticker: string; mic: string }
  | { kind: 'unknown_exchange'; label: string }
  | { kind: 'text'; ticker: string | null; name: string };

export function parseQuery(query: string): ParsedQuery {
  const raw = query.trim();
  if (raw.length === 0) return { kind: 'empty' };

  const cik = normalizeCik(raw);
  const ticker = normalizeTicker(raw);
  if (cik && /^\d+$/.test(raw)) return { kind: 'number', cik, ticker: ticker?.ticker ?? null };
  if (cik) return { kind: 'cik', cik };

  const isin = normalizeIsin(raw);
  if (isin) return { kind: 'isin', isin };

  if (ticker?.exchange) {
    const mic = toMic(ticker.exchange);
    return mic
      ? { kind: 'qualified_ticker', ticker: ticker.ticker, mic }
      : { kind: 'unknown_exchange', label: ticker.exchange };
  }
  return { kind: 'text', ticker: ticker?.ticker ?? null, name: normalizeName(raw) };
}

/** One lookup, and how a match by it is reported (report H.3). */
export type ResolutionStrategy =
  | { method: 'cik'; cik: string }
  | { method: 'isin'; isin: string }
  | { method: 'ticker'; ticker: string; mic?: string }
  | { method: 'alias'; name: string }
  | { method: 'name_prefix'; name: string };

/**
 * The ladder for a query, from exact registry match to fuzzy name match. The
 * first rung that finds anything wins. Strategies on one rung are equally good
 * readings of the query, so all of them are tried, and two companies found by
 * two of them are an ambiguity to report rather than an order to settle it by.
 */
export function planResolution(query: ParsedQuery): ResolutionStrategy[][] {
  switch (query.kind) {
    case 'empty':
    case 'unknown_exchange':
      return [];
    case 'cik':
      return [[{ method: 'cik', cik: query.cik }]];
    case 'isin':
      return [[{ method: 'isin', isin: query.isin }]];
    case 'number':
      return [
        [
          { method: 'cik', cik: query.cik },
          ...(query.ticker ? [{ method: 'ticker' as const, ticker: query.ticker }] : []),
        ],
      ];
    case 'qualified_ticker':
      return [[{ method: 'ticker', ticker: query.ticker, mic: query.mic }]];
    case 'text': {
      const rungs: ResolutionStrategy[][] = [];
      if (query.ticker) rungs.push([{ method: 'ticker', ticker: query.ticker }]);
      rungs.push([{ method: 'alias', name: query.name }]);
      // Two letters begin too many names to narrow anything.
      if (query.name.length >= 3) rungs.push([{ method: 'name_prefix', name: query.name }]);
      return rungs;
    }
  }
}
