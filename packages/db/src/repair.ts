import type { Pool, PoolClient } from 'pg';
import {
  COMPANY_FACTS_DOCUMENT_TYPE,
  EXTRACTOR_VERSION,
  companyFactsHistory,
  proxyFigures,
  type XbrlFactCandidate,
} from '@mineral/ingest';
import type { UUID } from '@mineral/domain';
import { inTransaction } from './client.ts';
import { ingestXbrlFacts } from './ingest-repository.ts';

/**
 * What earlier versions of this code left in a database, found and where it can
 * be done without a judgement, put right.
 *
 * Only three of these write. A run, a thesis or a valuation is a record of what
 * was concluded at the time, so a wrong one is reported and answered with a new
 * one rather than edited.
 */
export interface Repair {
  code: string;
  /** What each listed line is an instance of. */
  finding: string;
  /** What to do about it. */
  remedy: string;
  find(pool: Pool): Promise<string[]>;
  /** Present where the repair is mechanical. Safe to run twice. */
  apply?(pool: Pool): Promise<string>;
}

const lines = async (pool: Pool, sql: string, params: unknown[] = []): Promise<string[]> =>
  (await pool.query<{ line: string }>(sql, params)).rows.map((row) => row.line);

/** What each ratio divides by. It means nothing where that is not positive. */
const DENOMINATORS: Readonly<Record<string, string>> = {
  gross_margin: 'revenue',
  operating_margin: 'revenue',
  net_margin: 'revenue',
  return_on_equity: 'stockholders_equity',
  net_debt_to_ebitda: 'ebitda',
  fcf_yield: 'market_cap',
};

const MEANINGLESS = `
    from evidence.facts f
    join evidence.fact_definitions fd on fd.id = f.fact_definition_id
    join evidence.fact_versions fv on fv.id = f.current_version_id
    join core.companies c on c.id = f.entity_id
    join lateral (
      select iv.numeric_value as value, idf.name
        from evidence.fact_derivations d
        join evidence.fact_versions iv on iv.id = d.input_fact_version_id
        join evidence.facts inf on inf.id = iv.fact_id
        join evidence.fact_definitions idf on idf.id = inf.fact_definition_id
       where d.derived_fact_version_id = fv.id and idf.code = $1::jsonb->>fd.code
       limit 1
    ) below on below.value <= 0
   where fv.extraction_method = 'calculated' and $1::jsonb ? fd.code`;

interface StoredFacts {
  companyId: UUID;
  legalName: string;
  versionId: UUID;
  candidates: XbrlFactCandidate[];
  proxies: XbrlFactCandidate[];
}

/** Every value each filer's stored company facts give, with its filing date. */
async function storedCompanyFacts(pool: Pool): Promise<StoredFacts[]> {
  const { rows } = await pool.query<{
    company_id: UUID;
    legal_name: string;
    version_id: UUID;
    raw_text: string;
  }>(
    `select distinct on (d.id) c.id as company_id, c.legal_name, dv.id as version_id, dv.raw_text
       from evidence.documents d
       join evidence.document_versions dv on dv.document_id = d.id
       join evidence.document_subjects ds on ds.document_id = d.id
       join core.companies c on c.id = ds.entity_id
      where d.document_type = $1
      order by d.id, dv.version_no desc`,
    [COMPANY_FACTS_DOCUMENT_TYPE],
  );
  return rows.map((row) => ({
    companyId: row.company_id,
    legalName: row.legal_name,
    versionId: row.version_id,
    // The same start `pnpm ingest` uses, so this adds no figure it would not.
    candidates: companyFactsHistory(JSON.parse(row.raw_text), { since: '2019-01-01' }),
    proxies: proxyFigures(JSON.parse(row.raw_text), { since: '2019-01-01' }),
  }));
}

/** Standing revisions that came from a proxy statement and from no filing of accounts. */
async function fromProxies(db: Pool | PoolClient, facts: StoredFacts) {
  const key = (c: XbrlFactCandidate) =>
    [c.code, c.periodStart ?? '', c.periodEnd ?? '', c.asOfDate ?? '', c.value, c.filedAt].join('|');
  const filed = new Set(facts.candidates.map(key));
  const suspects = facts.proxies.filter((candidate) => !filed.has(key(candidate)));
  if (suspects.length === 0) return [];
  const { rows } = await db.query<{ version_id: UUID; fact_id: UUID; line: string }>(
    `select distinct fv.id as version_id, f.id as fact_id,
            format('%s: %s %s, %s (%s)', $2::text, s.code, coalesce(s.period_end, s.as_of_date),
                   trim_scale(fv.numeric_value), fv.status) as line
       from jsonb_to_recordset($3::jsonb) as s(code text, period_start date, period_end date,
                                               as_of_date date, value numeric, filed date)
       join evidence.fact_definitions fd on fd.code = s.code
       join evidence.facts f on f.fact_definition_id = fd.id and f.entity_id = $1
        and f.period_start is not distinct from s.period_start
        and f.period_end is not distinct from s.period_end
        and f.as_of_date is not distinct from s.as_of_date
       join evidence.fact_versions fv on fv.fact_id = f.id and fv.extraction_method = 'xbrl'
        and fv.status in ('promoted', 'superseded') and fv.known_at = s.filed
        and fv.numeric_value = s.value
      order by line`,
    [
      facts.companyId,
      facts.legalName,
      JSON.stringify(
        suspects.map((c) => ({
          code: c.code, period_start: c.periodStart, period_end: c.periodEnd,
          as_of_date: c.asOfDate, value: c.value, filed: c.filedAt,
        })),
      ),
    ],
  );
  return rows;
}

/** How many of those values are not on record under the day they were filed. */
async function unrecorded(pool: Pool, facts: StoredFacts): Promise<number> {
  const { rows } = await pool.query<{ key: string }>(
    `select concat_ws('|', fd.code, coalesce(f.period_start::text, ''), coalesce(f.period_end::text, ''),
                      coalesce(f.as_of_date::text, ''), fv.numeric_value::float8::text, fv.known_at::text) as key
       from evidence.facts f
       join evidence.fact_definitions fd on fd.id = f.fact_definition_id
       join evidence.fact_versions fv on fv.fact_id = f.id
      where f.entity_id = $1 and fv.extraction_method = 'xbrl' and fv.known_at is not null`,
    [facts.companyId],
  );
  const key = (value: string) => {
    const parts = value.split('|');
    parts[4] = String(Number(parts[4]));
    return parts.join('|');
  };
  const recorded = new Set(rows.map((row) => key(row.key)));
  return facts.candidates.filter(
    (c) =>
      !recorded.has(
        key([c.code, c.periodStart ?? '', c.periodEnd ?? '', c.asOfDate ?? '', c.value, c.filedAt].join('|')),
      ),
  ).length;
}

export const REPAIRS: readonly Repair[] = [
  {
    code: 'proxies',
    finding: 'figures read from a proxy statement, which is no financial statement',
    remedy:
      'pnpm repair --apply withdraws them and what was computed from them, and puts back what the accounts said',
    async find(pool) {
      const found: string[] = [];
      for (const facts of await storedCompanyFacts(pool)) {
        found.push(...(await fromProxies(pool, facts)).map((row) => row.line));
      }
      return found;
    },
    async apply(pool) {
      const filers = await storedCompanyFacts(pool);
      return inTransaction(pool, async (client) => {
        const wrong: UUID[] = [];
        for (const facts of filers) {
          wrong.push(...(await fromProxies(client, facts)).map((row) => row.version_id));
        }
        const { rows } = await client.query<{ id: UUID; fact_id: UUID; reported: boolean }>(
          `with recursive tainted(id) as (
             select unnest($1::uuid[])
             union
             select d.derived_fact_version_id
               from tainted t join evidence.fact_derivations d on d.input_fact_version_id = t.id
           )
           select fv.id, fv.fact_id, fv.extraction_method = 'xbrl' as reported
             from tainted t join evidence.fact_versions fv on fv.id = t.id
            where fv.status in ('promoted', 'superseded')`,
          [wrong],
        );
        const ids = rows.map((row) => row.id);
        await client.query(
          `update evidence.facts set current_version_id = null where current_version_id = any($1::uuid[])`,
          [ids],
        );
        await client.query(
          `update evidence.fact_versions
              set status = 'rejected', effective_to = coalesce(effective_to, now())
            where id = any($1::uuid[])`,
          [ids],
        );
        // What the accounts said last stands again. A ratio is computed again instead.
        const standing = await client.query<{ id: UUID }>(
          `select distinct on (fv.fact_id) fv.id
             from evidence.fact_versions fv join evidence.facts f on f.id = fv.fact_id
            where f.id = any($1::uuid[]) and f.current_version_id is null and fv.status = 'superseded'
            order by fv.fact_id, fv.known_at desc nulls last, fv.version_no desc`,
          [rows.filter((row) => row.reported).map((row) => row.fact_id)],
        );
        for (const { id } of standing.rows) {
          await client.query(`update evidence.fact_versions set effective_to = null where id = $1`, [id]);
          await client.query(`select evidence.promote_fact_version($1, 'system')`, [id]);
        }
        const computed = rows.filter((row) => !row.reported).length;
        return `${ids.length - computed} figures and ${computed} computed from them withdrawn, ${standing.rows.length} put back`;
      });
    },
  },
  {
    code: 'facts',
    finding: 'filers with values missing, or not dated by the filing that first carried them',
    remedy: 'pnpm repair --apply reads them out of the SEC company facts already stored',
    async find(pool) {
      const found: string[] = [];
      for (const facts of await storedCompanyFacts(pool)) {
        const count = await unrecorded(pool, facts);
        if (count > 0) found.push(`${facts.legalName}: ${count} of ${facts.candidates.length} values`);
      }
      return found.sort();
    },
    async apply(pool) {
      const totals = { dated: 0, historical: 0 };
      for (const facts of await storedCompanyFacts(pool)) {
        const result = await ingestXbrlFacts(pool, {
          companyEntityId: facts.companyId,
          candidates: facts.candidates,
          fallbackDocumentVersionId: facts.versionId,
        });
        totals.dated += result.unchanged + result.promoted;
        totals.historical += result.historical;
      }
      return `${totals.dated} values dated by the filing that first carried them, ${totals.historical} earlier values added`;
    },
  },
  {
    code: 'ratios',
    finding: 'current ratios over a zero or negative denominator',
    remedy: 'pnpm repair --apply withdraws them; the revision is kept, marked rejected',
    find: (pool) =>
      lines(
        pool,
        `select format('%s: %s %s to %s, over %s of %s', c.legal_name, fd.code,
                       coalesce(f.period_end, f.as_of_date), round(fv.numeric_value, 4),
                       lower(below.name), round(below.value)) as line
           ${MEANINGLESS}
          order by 1`,
        [JSON.stringify(DENOMINATORS)],
      ),
    apply: (pool) =>
      inTransaction(pool, async (client) => {
        const { rows } = await client.query<{ fact_id: string; version_id: string }>(
          `select f.id as fact_id, fv.id as version_id ${MEANINGLESS} for update of f`,
          [JSON.stringify(DENOMINATORS)],
        );
        await client.query(
          `update evidence.facts set current_version_id = null where id = any($1::uuid[])`,
          [rows.map((row) => row.fact_id)],
        );
        await client.query(
          `update evidence.fact_versions
              set status = 'rejected', effective_to = coalesce(effective_to, now())
            where id = any($1::uuid[])`,
          [rows.map((row) => row.version_id)],
        );
        return `${rows.length} ratios withdrawn`;
      }),
  },
  {
    code: 'filings',
    finding: 'filings whose text was read by an older extractor',
    remedy: 'pnpm ingest "<company>" --limit <at least that many> fetches and reads them again',
    find: (pool) =>
      lines(
        pool,
        `select format('%s: %s filings', legal_name, count(*)) as line
           from (
             select distinct on (d.id) c.legal_name, dv.extractor_version, d.document_type
               from evidence.documents d
               join evidence.sources s on s.id = d.source_id and s.source_name = 'SEC EDGAR'
               join evidence.document_versions dv on dv.document_id = d.id
               join evidence.document_subjects ds on ds.document_id = d.id
               join core.companies c on c.id = ds.entity_id
              where d.document_type <> $1
              order by d.id, dv.version_no desc
           ) latest
          where extractor_version is distinct from $2
          group by legal_name order by legal_name`,
        [COMPANY_FACTS_DOCUMENT_TYPE, EXTRACTOR_VERSION],
      ),
  },
  {
    code: 'valuations',
    finding: 'latest valuations computed from a figure that has since been replaced',
    remedy: 'pnpm decide "<company>" values them again',
    find: (pool) =>
      lines(
        pool,
        `select format('%s: %s', c.legal_name, string_agg(distinct fd.code, ', ')) as line
           from (
             select distinct on (subject_id) id, subject_id from valuation.calculation_runs
              where method = 'dcf' and status = 'completed'
              order by subject_id, calculated_at desc
           ) latest
           join core.companies c on c.id = latest.subject_id
           join valuation.calculation_run_inputs i on i.calculation_run_id = latest.id
           join evidence.fact_versions fv on fv.id = i.fact_version_id
           join evidence.facts f on f.id = fv.fact_id
           join evidence.fact_definitions fd on fd.id = f.fact_definition_id
          where f.current_version_id is distinct from fv.id
          group by c.legal_name order by 1`,
      ),
  },
  {
    code: 'theses',
    finding: 'current theses from a run made before these fixes',
    remedy:
      'pnpm verify "<company>" checks the run against the current rules; pnpm pipeline "<company>" replaces it',
    // A run since then has a stage on record. Older ones never had any.
    find: (pool) =>
      lines(
        pool,
        `select format('%s: %s, run of %s', c.legal_name, latest.verdict, r.as_of_date) as line
           from (
             select distinct on (subject_id) subject_id, verdict, research_run_id
               from research.thesis_versions order by subject_id, version_no desc
           ) latest
           join core.companies c on c.id = latest.subject_id
           join research.runs r on r.id = latest.research_run_id
          where not exists (select 1 from research.run_stages rs where rs.run_id = r.id)
          order by 1`,
      ),
  },
  {
    code: 'duplicates',
    finding: 'runs in which one module made the same claim twice',
    remedy: 'left as history; start a new run where one of them is the latest',
    find: (pool) =>
      lines(
        pool,
        `select format('%s: run %s of %s, %s claims repeated', c.legal_name, r.id, r.as_of_date, count(*)) as line
           from (
             select cl.run_id, mr.module_definition_id, cl.claim_key
               from research.claims cl join research.module_runs mr on mr.id = cl.module_run_id
              group by 1, 2, 3 having count(*) > 1
           ) twice
           join research.runs r on r.id = twice.run_id
           join core.companies c on c.id = r.subject_id
          group by c.legal_name, r.id, r.as_of_date order by 1`,
      ),
  },
  {
    code: 'production',
    finding: 'production figures with no basis, which no index will use',
    remedy: 'pnpm production:record enters them again with one, once the filing says which it is',
    find: (pool) =>
      lines(
        pool,
        `select format('%s: %s %s %s to %s', c.legal_name, f.qualifiers->>'material',
                       trim_scale(fv.numeric_value), fv.unit, f.period_end) as line
           from evidence.facts f
           join evidence.fact_definitions fd on fd.id = f.fact_definition_id
           join evidence.fact_versions fv on fv.id = f.current_version_id
           join core.companies c on c.id = f.entity_id
          where fd.code in ('production_volume', 'nameplate_capacity') and not f.qualifiers ? 'basis'
          order by 1`,
      ),
  },
  {
    code: 'concentration',
    finding: 'latest concentration indices that do not say what they compared',
    remedy: 'pnpm chain <material> --measure computes them again',
    find: (pool) =>
      lines(
        pool,
        `select m.code as line
           from (
             select distinct on (subject_id) subject_id, input_snapshot
               from valuation.calculation_runs
              where method = 'concentration' and status = 'completed'
              order by subject_id, calculated_at desc
           ) latest
           join ontology.materials m on m.id = latest.subject_id
          where not latest.input_snapshot ? 'comparison'
          order by 1`,
      ),
  },
];
