/**
 * Integration test. Needs a migrated, seeded PostgreSQL database addressed by
 * DATABASE_URL; skipped without one.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createPool, type Pool } from './client.ts';
import { resolveCompany } from './identity-repository.ts';
import { COMPANY_REPORTS, ingestDocument } from './ingest-repository.ts';
import { recordReportFigures } from './statement-repository.ts';
import { visibleAsOf } from './visible.ts';

const url = process.env.DATABASE_URL;

/** Years no real report covers, so that nothing here meets an ingested figure. */
const report = (year: number, flow: [number, number]) => `Annual report for the year ended 30 June ${year}
In A$’000 Note ${year} ${year - 1}
Net cash from operating activities ${flow[0]} ${flow[1]}
Payments for property, plant and equipment (100) (100)
Net cash used in investing activities (100) (100)
Net cash from financing activities ${100 - flow[0]} ${100 - flow[1]}
Cash and cash equivalents at the beginning of the year 500 500
Cash and cash equivalents at the end of the year 500 500`;

describe.skipIf(!url)('figures from annual reports', () => {
  let pool: Pool;
  let companyId: string;
  const run = randomUUID();
  const documentIds: string[] = [];

  const store = async (year: number, flow: [number, number]) => {
    const text = report(year, flow);
    const { documentId } = await ingestDocument(pool, {
      source: COMPANY_REPORTS,
      externalId: `${run}-${year}`,
      documentType: 'annual-report',
      title: `statement test ${year}`,
      publishedAt: `${year}-08-26`,
      content: text,
      mimeType: 'text/plain',
      subjectEntityId: companyId,
    });
    documentIds.push(documentId);
  };
  const ours = async () =>
    (await recordReportFigures(pool, companyId)).filter((reading) => reading.title.startsWith('statement test'));
  const flowSeen = async (asOf: string, periodEnd: string) =>
    (await visibleAsOf(pool, companyId, asOf)).facts.find(
      (fact) => fact.code === 'operating_cash_flow' && fact.periodEnd === periodEnd,
    );

  beforeAll(async () => {
    pool = createPool(url);
    const outcome = await resolveCompany(pool, 'Lynas');
    if (outcome.status !== 'resolved') throw new Error('seed 001 is not applied');
    companyId = outcome.company.companyId;
  });

  afterAll(async () => {
    if (!pool) return;
    const { rows } = await pool.query<{ id: string }>(
      `select id from evidence.facts where entity_id = $1 and coalesce(period_end, as_of_date) >= '2090-01-01'`,
      [companyId],
    );
    const factIds = rows.map((row) => row.id);
    await pool.query(`update evidence.facts set current_version_id = null where id = any($1::uuid[])`, [factIds]);
    await pool.query(`delete from evidence.fact_versions where fact_id = any($1::uuid[])`, [factIds]);
    await pool.query(`delete from evidence.facts where id = any($1::uuid[])`, [factIds]);
    await pool.query(
      `delete from evidence.document_chunks where document_version_id in
         (select id from evidence.document_versions where document_id = any($1::uuid[]))`,
      [documentIds],
    );
    await pool.query(`delete from evidence.document_versions where document_id = any($1::uuid[])`, [documentIds]);
    await pool.query(`delete from evidence.document_subjects where document_id = any($1::uuid[])`, [documentIds]);
    await pool.query(`delete from evidence.documents where id = any($1::uuid[])`, [documentIds]);
    await pool.end();
  });

  it('stores each figure with the passage and the line it was read from', async () => {
    await store(2092, [300, 200]);
    const [reading] = await ours();
    expect(reading).toMatchObject({ promoted: 6, unchanged: 0, outranked: 0 });
    const { rows } = await pool.query(
      `select fv.numeric_value::float8 as value, trim(fv.currency) as currency, fv.status, fv.quote_excerpt as quote,
              position(fv.quote_excerpt in dc.text_content) > 0 as quoted
         from evidence.facts f
         join evidence.fact_versions fv on fv.id = f.current_version_id
         join evidence.document_chunks dc on dc.id = fv.source_chunk_id
         join evidence.fact_definitions fd on fd.id = f.fact_definition_id
        where f.entity_id = $1 and fd.code = 'operating_cash_flow' and f.period_end = '2092-06-30'`,
      [companyId],
    );
    expect(rows).toEqual([
      {
        value: 300_000,
        currency: 'AUD',
        status: 'promoted',
        quote: 'Net cash from operating activities 300 200',
        quoted: true,
      },
    ]);
  });

  it('writes nothing the second time', async () => {
    expect((await ours())[0]).toMatchObject({ promoted: 0, unchanged: 6 });
  });

  it('lets a later report restate a year, and a run dated before it see the old figure', async () => {
    await store(2093, [400, 350]);
    const [earlier, later] = await ours();
    // 2092 operating cash flow changed; its capital expenditure and cash did not.
    expect(later).toMatchObject({ promoted: 4, unchanged: 2 });
    expect(earlier).toMatchObject({ promoted: 0, unchanged: 6 });

    expect(Number((await flowSeen('2092-12-31', '2092-06-30'))?.value)).toBe(300_000);
    expect(Number((await flowSeen('2093-12-31', '2092-06-30'))?.value)).toBe(350_000);

    // Read again, the older report does not undo the restatement.
    const again = await ours();
    expect(again[0]).toMatchObject({ promoted: 0, unchanged: 5, outranked: 1 });
    expect(again[1]).toMatchObject({ promoted: 0, unchanged: 6 });
  });
});
