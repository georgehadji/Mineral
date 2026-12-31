import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMPANY_FACTS_DOCUMENT_TYPE } from '@mineral/ingest';
import { createPool, type Pool } from './client.ts';
import { ingestDocument } from './ingest-repository.ts';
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

  it('runs every report', async () => {
    for (const entry of REPAIRS) expect(await entry.find(pool), entry.code).toBeInstanceOf(Array);
  });
});
