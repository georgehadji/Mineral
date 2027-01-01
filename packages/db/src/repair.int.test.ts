import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMPANY_FACTS_DOCUMENT_TYPE, companyFactsHistory } from '@mineral/ingest';
import { createPool, type Pool } from './client.ts';
import { ingestDocument, ingestXbrlFacts } from './ingest-repository.ts';
import { REPAIRS } from './repair.ts';

const url = process.env.DATABASE_URL;
const repair = (code: string) => REPAIRS.find((entry) => entry.code === code)!;

describe.skipIf(!url)('repairing stored data', () => {
  let pool: Pool;
  let companyId: string;
  let documentId: string;
  const name = `Repair Test ${randomUUID().slice(0, 8)}`;

  // Reported once, then restated a year later.
  const entry = (val: number, accn: string, filed: string) => ({
    start: '2023-01-01', end: '2023-12-31', val, accn, form: '10-K', filed, fy: 2023, fp: 'FY',
  });
  const facts = JSON.stringify({
    facts: {
      'us-gaap': {
        Revenues: {
          units: { USD: [entry(100, `${name}-1`, '2024-02-20'), entry(90, `${name}-2`, '2025-02-20')] },
        },
      },
    },
  });

  beforeAll(async () => {
    pool = createPool(url);
    const { rows } = await pool.query<{ id: string }>(
      `with entity as (select core.new_entity('company') as id)
       insert into core.companies (id, legal_name) select id, $1 from entity returning id`,
      [name],
    );
    companyId = rows[0]!.id;
    const stored = await ingestDocument(pool, {
      externalId: `companyfacts-${name}`,
      canonicalUrl: 'https://data.sec.gov/test',
      documentType: COMPANY_FACTS_DOCUMENT_TYPE,
      title: name,
      content: facts,
      mimeType: 'application/json',
      chunk: false,
      subjectEntityId: companyId,
    });
    documentId = stored.documentId;
  });

  afterAll(async () => {
    if (!pool) return;
    const owned = `(select id from evidence.facts where entity_id = $1)`;
    await pool.query(`update evidence.facts set current_version_id = null where entity_id = $1`, [companyId]);
    await pool.query(`delete from evidence.fact_versions where fact_id in ${owned}`, [companyId]);
    await pool.query(`delete from evidence.facts where entity_id = $1`, [companyId]);
    await pool.query(`delete from evidence.document_versions where document_id = $1`, [documentId]);
    await pool.query(`delete from evidence.document_subjects where document_id = $1`, [documentId]);
    await pool.query(`delete from evidence.documents where id = $1`, [documentId]);
    await pool.query(`delete from core.companies where id = $1`, [companyId]);
    await pool.query(`delete from core.entities where id = $1`, [companyId]);
    await pool.end();
  });

  it('fills dates and earlier values from what is stored, and then finds nothing', async () => {
    expect(await repair('facts').find(pool)).toContain(`${name}: 2 of 2 values`);
    await repair('facts').apply!(pool);
    expect((await repair('facts').find(pool)).filter((line) => line.startsWith(name))).toEqual([]);

    const { rows } = await pool.query(
      `select fv.numeric_value::float8 as value, fv.known_at::text, fv.status
         from evidence.facts f join evidence.fact_versions fv on fv.fact_id = f.id
        where f.entity_id = $1 order by fv.known_at`,
      [companyId],
    );
    expect(rows).toEqual([
      { value: 100, known_at: '2024-02-20', status: 'superseded' },
      { value: 90, known_at: '2025-02-20', status: 'promoted' },
    ]);
  });

  it('withdraws what a proxy statement replaced, and puts the accounts back', async () => {
    // As it was stored before proxies were told apart: in thousands, and last.
    const period = { start: '2024-01-01', end: '2024-12-31', fy: 2024, fp: 'FY' };
    const filed = { ...period, val: -85_634_000, accn: `${name}-3`, form: '10-K', filed: '2025-02-26' };
    const proxy = { ...period, val: -86_111, accn: `${name}-4`, form: 'DEF 14A', filed: '2025-04-17' };
    const payload = (entries: object[]) =>
      JSON.stringify({ facts: { 'us-gaap': { NetIncomeLoss: { units: { USD: entries } } } } });
    const stored = await ingestDocument(pool, {
      externalId: `companyfacts-${name}`,
      documentType: COMPANY_FACTS_DOCUMENT_TYPE,
      title: name,
      content: payload([filed, proxy]),
      mimeType: 'application/json',
      chunk: false,
      subjectEntityId: companyId,
    });
    await ingestXbrlFacts(pool, {
      companyEntityId: companyId,
      candidates: companyFactsHistory(JSON.parse(payload([filed, { ...proxy, form: '10-K' }]))),
      fallbackDocumentVersionId: stored.documentVersionId,
    });

    const mine = async () => (await repair('proxies').find(pool)).filter((line) => line.startsWith(name));
    expect(await mine()).toEqual([`${name}: net_income 2024-12-31, -86111 (promoted)`]);
    await repair('proxies').apply!(pool);
    expect(await mine()).toEqual([]);

    const { rows } = await pool.query(
      `select fv.numeric_value::float8 as value, fv.status, fv.id = f.current_version_id as current
         from evidence.facts f join evidence.fact_versions fv on fv.fact_id = f.id
        where f.entity_id = $1 and f.period_end = '2024-12-31' order by fv.known_at`,
      [companyId],
    );
    expect(rows).toEqual([
      { value: -85_634_000, status: 'promoted', current: true },
      { value: -86_111, status: 'rejected', current: false },
    ]);

    // Reading the same company facts again changes nothing.
    const again = await ingestXbrlFacts(pool, {
      companyEntityId: companyId,
      candidates: companyFactsHistory(JSON.parse(payload([filed, proxy]))),
      fallbackDocumentVersionId: stored.documentVersionId,
    });
    expect(again).toMatchObject({ promoted: 0, unchanged: 1, historical: 0 });
  });

  it('runs every report', async () => {
    for (const entry of REPAIRS) expect(await entry.find(pool), entry.code).toBeInstanceOf(Array);
  });
});
