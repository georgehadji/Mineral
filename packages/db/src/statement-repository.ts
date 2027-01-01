import type { Pool, PoolClient } from 'pg';
import type { UUID } from '@mineral/domain';
import { FACT_DEFINITIONS, readStatements, type StatementFigure } from '@mineral/ingest';
import { inTransaction } from './client.ts';
import { currentFactVersion, ensureFactDefinitions, upsertFact } from './facts.ts';
import { utcDay } from './visible.ts';

/**
 * The yearly figures in the annual reports a person saved as PDFs, stored as
 * facts. Like XBRL they are read by fixed rules and go straight to promoted,
 * because `readStatements` returns only what its statement confirms. Each
 * revision points at the passage it was read from and quotes the line.
 *
 * Running it twice writes nothing the second time.
 */

export const ANNUAL_REPORT = 'annual-report';

export interface ReportReading {
  title: string;
  publishedOn: string;
  /** What the report says, whether or not it was news. */
  figures: StatementFigure[];
  problems: string[];
  promoted: number;
  /** Already on record with this value. */
  unchanged: number;
  /** On record from the filer's own tagged data or from a later report, which stands. */
  outranked: number;
}

interface ReportRow {
  title: string;
  published_on: string | null;
  version_id: string;
  chunk_ids: string[];
  texts: string[];
}

export async function recordReportFigures(pool: Pool, companyId: UUID): Promise<ReportReading[]> {
  // Oldest first, so that a later report's restated comparative comes last.
  const { rows } = await pool.query<ReportRow>(
    `select d.title, ${utcDay('d.published_at')}::text as published_on, latest.id as version_id,
            array_agg(dc.id order by dc.chunk_index) as chunk_ids,
            array_agg(dc.text_content order by dc.chunk_index) as texts
       from evidence.document_subjects ds
       join evidence.documents d on d.id = ds.document_id
       join lateral (
         select dv.id from evidence.document_versions dv
          where dv.document_id = d.id order by dv.version_no desc limit 1
       ) latest on true
       join evidence.document_chunks dc on dc.document_version_id = latest.id
      where ds.entity_id = $1 and ds.role in ('issuer', 'subject') and d.document_type = $2
      group by d.id, latest.id
      order by d.published_at, d.id`,
    [companyId, ANNUAL_REPORT],
  );

  const readings: ReportReading[] = [];
  for (const report of rows) {
    const publishedOn = report.published_on;
    // A run must not see a figure before it was published, so the day is needed.
    if (!publishedOn) continue;
    const lines: string[] = [];
    const chunkOf: number[] = [];
    report.texts.forEach((text, chunk) => {
      for (const line of text.split('\n')) {
        lines.push(line);
        chunkOf.push(chunk);
      }
    });
    const { figures, problems } = readStatements(lines);
    const counts = { promoted: 0, unchanged: 0, outranked: 0 };
    await inTransaction(pool, async (client) => {
      const definitionIds = await ensureFactDefinitions(client, FACT_DEFINITIONS);
      for (const figure of figures) {
        const definitionId = definitionIds.get(figure.code);
        if (!definitionId) throw new Error(`no fact definition for code ${figure.code}`);
        counts[
          await recordFigure(client, {
            companyId,
            definitionId,
            figure,
            publishedOn,
            documentVersionId: report.version_id,
            chunkId: report.chunk_ids[chunkOf[figure.line]!]!,
          })
        ] += 1;
      }
    });
    readings.push({ title: report.title, publishedOn, figures, problems, ...counts });
  }
  return readings;
}

interface RecordFigureInput {
  companyId: UUID;
  definitionId: UUID;
  figure: StatementFigure;
  publishedOn: string;
  documentVersionId: UUID;
  chunkId: UUID;
}

async function recordFigure(
  client: PoolClient,
  input: RecordFigureInput,
): Promise<'promoted' | 'unchanged' | 'outranked'> {
  const { figure } = input;
  const factId = await upsertFact(client, input.companyId, input.definitionId, figure);
  const current = await currentFactVersion(client, factId, {
    value: figure.value,
    unit: figure.currency,
    currency: figure.currency,
  });
  if (current?.same) return 'unchanged';
  if (current) {
    const { rows } = await client.query<{ stands: boolean }>(
      `select extraction_method <> 'statement' or known_at > $2::date as stands
         from evidence.fact_versions where id = $1`,
      [current.id, input.publishedOn],
    );
    if (rows[0]?.stands) return 'outranked';
  }
  const { rows } = await client.query<{ id: string }>(
    `insert into evidence.fact_versions
       (fact_id, numeric_value, unit, currency, observed_at, source_document_version_id,
        source_chunk_id, quote_excerpt, extraction_method, known_at)
     values ($1, $2::numeric, $3::text, $3::text, now(), $4, $5, $6, 'statement', $7::date)
     returning id`,
    [
      factId,
      String(figure.value),
      figure.currency,
      input.documentVersionId,
      input.chunkId,
      figure.quote,
      input.publishedOn,
    ],
  );
  await client.query(`select evidence.promote_fact_version($1, 'system')`, [rows[0]!.id]);
  return 'promoted';
}

/** One line per figure and per problem, for the commands that read reports. */
export function describeReadings(readings: readonly ReportReading[]): string[] {
  return readings.flatMap((reading) => [
    `  ${reading.title}: ${reading.figures.length} figures, ${reading.promoted} new, ` +
      `${reading.unchanged} unchanged, ${reading.outranked} already known from a better source`,
    ...reading.figures.map(
      (figure) =>
        `    ${figure.code.padEnd(22)} ${(figure.periodEnd ?? figure.asOfDate)!}  ` +
        `${figure.value.toLocaleString('en-US')} ${figure.currency}`,
    ),
    ...reading.problems.map((problem) => `    left out: ${problem}`),
  ]);
}
