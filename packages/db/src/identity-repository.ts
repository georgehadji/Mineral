import type { Pool } from 'pg';
import { parseQuery, planResolution, type ResolutionStrategy } from '@mineral/identity';
import type { UUID } from '@mineral/domain';

export interface ResolvedCompany {
  companyId: UUID;
  legalName: string;
  commonName: string | null;
  /** How the match was reached. Stored with anything derived from it. */
  method: ResolutionStrategy['method'];
  /** The value that actually matched, for display and for audit. */
  matchedValue: string;
}

export type ResolutionOutcome =
  | { status: 'resolved'; company: ResolvedCompany }
  /** Several companies match equally well. Resolution never picks one. */
  | { status: 'ambiguous'; method: ResolutionStrategy['method']; candidates: ResolvedCompany[] }
  /** The query names an exchange, and it is not one we know. */
  | { status: 'unknown_exchange'; label: string }
  | { status: 'not_found' };

interface Row {
  company_id: string;
  legal_name: string;
  common_name: string | null;
  matched_value: string;
}

const SELECT = `
  select c.id as company_id, c.legal_name, c.common_name`;

async function runStrategy(pool: Pool, strategy: ResolutionStrategy): Promise<Row[]> {
  switch (strategy.method) {
    case 'cik':
      return (
        await pool.query<Row>(
          `${SELECT}, ci.value as matched_value
           from core.companies c
           join core.company_identifiers ci on ci.company_id = c.id
           where ci.id_type = 'cik' and ci.value = $1`,
          [strategy.cik],
        )
      ).rows;

    case 'isin':
      return (
        await pool.query<Row>(
          `${SELECT}, s.isin as matched_value
           from core.companies c
           join core.securities s on s.company_id = c.id
           where s.isin = $1`,
          [strategy.isin],
        )
      ).rows;

    case 'ticker':
      return (
        await pool.query<Row>(
          `${SELECT}, l.ticker as matched_value
           from core.companies c
           join core.securities s on s.company_id = c.id
           join core.listings l on l.security_id = s.id
           left join core.exchanges e on e.id = l.exchange_id
           where upper(l.ticker) = $1
             and ($2::text is null or e.mic = $2)
             and (l.valid_to is null or l.valid_to > current_date)`,
          [strategy.ticker, strategy.mic ?? null],
        )
      ).rows;

    case 'alias':
      return (
        await pool.query<Row>(
          `${SELECT}, coalesce(a.alias, c.common_name, c.legal_name) as matched_value
           from core.companies c
           left join core.company_aliases a
             on a.company_id = c.id and lower(a.alias) = $1
           where lower(c.legal_name) = $1
              or lower(c.common_name) = $1
              or a.id is not null`,
          [strategy.name],
        )
      ).rows;

    case 'name_prefix':
      return (
        await pool.query<Row>(
          `${SELECT}, c.legal_name as matched_value
           from core.companies c
           where lower(c.legal_name) like $1 || '%'
              or lower(c.common_name) like $1 || '%'
           order by c.legal_name
           limit 5`,
          // The name is text to find, not a pattern: "100%" is not a wildcard.
          [strategy.name.replace(/[\\%_]/g, '\\$&')],
        )
      ).rows;
  }
}

const toResolved = (row: Row, method: ResolutionStrategy['method']): ResolvedCompany => ({
  companyId: row.company_id,
  legalName: row.legal_name,
  commonName: row.common_name,
  method,
  matchedValue: row.matched_value,
});

/**
 * Deterministic entity resolution (report phase 2). Climbs down the ladder from
 * exact registry identifier to name prefix and stops at the first rung that
 * matches anything. A rung matching several distinct companies is ambiguous:
 * the caller must disambiguate, because a wrong identity poisons every fact
 * attached to it afterwards.
 */
export async function resolveCompany(pool: Pool, query: string): Promise<ResolutionOutcome> {
  const parsed = parseQuery(query);
  if (parsed.kind === 'unknown_exchange') return { status: 'unknown_exchange', label: parsed.label };

  for (const rung of planResolution(parsed)) {
    const distinct = new Map<string, ResolvedCompany>();
    for (const strategy of rung) {
      for (const row of await runStrategy(pool, strategy)) {
        if (!distinct.has(row.company_id)) distinct.set(row.company_id, toResolved(row, strategy.method));
      }
    }
    const candidates = [...distinct.values()];
    if (candidates.length === 1) return { status: 'resolved', company: candidates[0]! };
    if (candidates.length > 1) return { status: 'ambiguous', method: rung[0]!.method, candidates };
  }
  return { status: 'not_found' };
}

/** Why a query did not lead to one company, for the person who typed it. */
export function describeUnresolved(
  query: string,
  outcome: Exclude<ResolutionOutcome, { status: 'resolved' }>,
): string {
  switch (outcome.status) {
    case 'ambiguous': {
      const names = outcome.candidates.map((c) => `${c.legalName} (${c.method} ${c.matchedValue})`);
      return `"${query}" matches ${names.length} companies: ${names.join('; ')}. Name one exactly.`;
    }
    case 'unknown_exchange':
      return `"${outcome.label}" is not an exchange this project knows`;
    case 'not_found':
      return `no company matches "${query}"`;
  }
}
