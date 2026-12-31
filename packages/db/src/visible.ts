import type { Pool } from 'pg';
import type { UUID } from '@mineral/domain';
import type { ContextChunk, ContextFact } from '@mineral/research';

/**
 * What was knowable about a company on a date.
 *
 * `research.runs.as_of_date` is the run's today, and nothing published after it
 * may reach a module (docs/domain/time.md). This is the one place that decides
 * what that means: documents by the day they were published, figures by the day
 * the world could first know them -- which for a restated figure means the
 * value as it stood then, not the one that replaced it.
 */
export interface VisibleAsOf {
  chunks: ContextChunk[];
  facts: ContextFact[];
  /** Left out of a backdated run because nothing says when they became known. */
  undated: { documents: number; facts: number };
}

/** An undated row is known now, whenever that began, so only the past hides it. */
const KNOWN = (date: string, asOf: string) =>
  `(${date} <= ${asOf}::date or (${date} is null and ${asOf}::date >= (now() at time zone 'UTC')::date))`;

/** Days are UTC. Converting in JavaScript moved them by the server's offset. */
export const utcDay = (column: string) => `(${column} at time zone 'UTC')::date`;

export async function visibleAsOf(pool: Pool, companyId: UUID, asOfDate: string): Promise<VisibleAsOf> {
  const [chunks, facts, undatedDocuments] = await Promise.all([
    loadChunks(pool, companyId, asOfDate),
    loadFacts(pool, companyId, asOfDate),
    pool.query<{ documents: number }>(
      `select count(distinct d.id)::int as documents
         from evidence.document_subjects ds
         join evidence.documents d on d.id = ds.document_id
         join evidence.document_versions dv on dv.document_id = d.id
         join evidence.document_chunks dc on dc.document_version_id = dv.id
        where ds.entity_id = $1 and d.published_at is null
          and not ${KNOWN(utcDay('d.published_at'), '$2')}`,
      [companyId, asOfDate],
    ),
  ]);
  return {
    chunks,
    facts: facts.visible,
    undated: { documents: undatedDocuments.rows[0]!.documents, facts: facts.undated },
  };
}

async function loadChunks(pool: Pool, companyId: UUID, asOfDate: string): Promise<ContextChunk[]> {
  const { rows } = await pool.query<{
    chunk_id: string;
    document_version_id: string;
    title: string;
    published_on: string | null;
    source_tier: number;
    text_content: string;
  }>(
    `select dc.id as chunk_id, dc.document_version_id, d.title,
            ${utcDay('d.published_at')}::text as published_on,
            s.source_tier, dc.text_content
       from evidence.document_subjects ds
       join evidence.documents d on d.id = ds.document_id
       join evidence.sources s on s.id = d.source_id
       join lateral (
         select dv.id from evidence.document_versions dv
          where dv.document_id = d.id
          order by dv.version_no desc
          limit 1
       ) latest on true
       join evidence.document_chunks dc on dc.document_version_id = latest.id
      where ds.entity_id = $1 and ${KNOWN(utcDay('d.published_at'), '$2')}
      order by d.published_at desc nulls last, d.id, dc.chunk_index`,
    [companyId, asOfDate],
  );
  return rows.map((row) => ({
    chunkId: row.chunk_id,
    documentVersionId: row.document_version_id,
    documentTitle: row.title,
    publishedAt: row.published_on,
    sourceTier: row.source_tier,
    text: row.text_content,
  }));
}

interface RevisionRow {
  id: string;
  fact_id: string;
  code: string;
  label: string;
  value: string;
  unit: string | null;
  period_start: string | null;
  period_end: string | null;
  as_of_date: string | null;
  qualifiers: Record<string, string>;
  calculated: boolean;
}

async function loadFacts(
  pool: Pool,
  companyId: UUID,
  asOfDate: string,
): Promise<{ visible: ContextFact[]; undated: number }> {
  // Newest knowledge first. Between two revisions from one day the accepted
  // one is the answer, and then the later one.
  const { rows } = await pool.query<RevisionRow>(
    `select fv.id, fv.fact_id, fd.code, fd.name as label,
            coalesce(fv.numeric_value::text, fv.text_value, fv.boolean_value::text,
                     fv.date_value::text, fv.json_value::text) as value,
            fv.unit, f.period_start::text, f.period_end::text, f.as_of_date::text, f.qualifiers,
            fv.extraction_method = 'calculated' as calculated
       from evidence.facts f
       join evidence.fact_versions fv on fv.fact_id = f.id
       join evidence.fact_definitions fd on fd.id = f.fact_definition_id
      where f.entity_id = $1 and fv.status in ('promoted', 'superseded')
        and ${KNOWN('fv.known_at', '$2')}
      order by fd.code, f.period_end desc nulls last, f.as_of_date desc nulls last, f.id,
               fv.known_at desc nulls last, (fv.id = f.current_version_id) desc, fv.version_no desc`,
    [companyId, asOfDate],
  );
  const { rows: undated } = await pool.query<{ facts: number }>(
    `select count(distinct fv.fact_id)::int as facts
       from evidence.facts f join evidence.fact_versions fv on fv.fact_id = f.id
      where f.entity_id = $1 and fv.status = 'promoted' and fv.known_at is null
        and not ${KNOWN('fv.known_at', '$2')}`,
    [companyId, asOfDate],
  );

  const chosen = await choose(pool, rows);
  return {
    visible: chosen.map((row) => ({
      factVersionId: row.id,
      code: row.code,
      label: row.label,
      value: row.value,
      unit: row.unit,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      asOfDate: row.as_of_date,
      qualifiers: row.qualifiers,
    })),
    undated: undated[0]!.facts,
  };
}

/**
 * One revision per fact. For a reported fact that is the newest. A calculated
 * one also has to follow from the figures chosen: free cash flow worked out
 * before a restatement is not free cash flow any more, whatever its status
 * says, and offering it beside the restated inputs offers two answers.
 */
async function choose(pool: Pool, rows: readonly RevisionRow[]): Promise<RevisionRow[]> {
  const chosen = new Map<string, RevisionRow>();
  for (const row of rows) {
    if (!row.calculated && !chosen.has(row.fact_id)) chosen.set(row.fact_id, row);
  }
  const visible = new Set([...chosen.values()].map((row) => row.id));

  const pending = rows.filter((row) => row.calculated && !chosen.has(row.fact_id));
  const { rows: edges } = await pool.query<{ derived: string; run: string; inputs: string[] }>(
    `select derived_fact_version_id as derived, calculation_run_id as run,
            array_agg(input_fact_version_id::text) as inputs
       from evidence.fact_derivations
      where derived_fact_version_id = any($1::uuid[])
      group by 1, 2`,
    [pending.map((row) => row.id)],
  );
  const derivations = new Map<string, string[][]>();
  for (const { derived, inputs } of edges) {
    derivations.set(derived, [...(derivations.get(derived) ?? []), inputs]);
  }
  // One calculation may feed another, so keep going until nothing is added.
  // Any one run whose inputs all stand is enough to stand on; no recorded
  // inputs means it was computed from assumptions alone.
  for (let added = true; added; ) {
    added = false;
    for (const row of pending) {
      if (chosen.has(row.fact_id)) continue;
      const ways = derivations.get(row.id) ?? [[]];
      if (!ways.some((inputs) => inputs.every((id) => visible.has(id)))) continue;
      chosen.set(row.fact_id, row);
      visible.add(row.id);
      added = true;
    }
  }

  // In the order the query gave, one row per fact.
  return rows.filter((row) => chosen.get(row.fact_id) === row);
}
