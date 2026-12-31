import { parseArgs } from 'node:util';
import { createPool } from './client.ts';
import { describeUnresolved, resolveCompany } from './identity-repository.ts';
import {
  PRODUCTION_BASES,
  PRODUCTION_FACT_CODES,
  recordProduction,
  type ProductionBasis,
  type ProductionFactCode,
} from './ontology-repository.ts';

/**
 * Enter a tonnage read out of a filing by a person.
 *
 *   pnpm production:record "MP" --material ndpr_oxide --quantity 1294 --unit t \\
 *     --from 2024-01-01 --to 2024-12-31 --basis actual \\
 *     --source <document version id> --quote "produced 1,294 metric tons of NdPr oxide"
 *
 * Everything is required, because nothing downstream can work any of it out.
 * The source is the id in the address of the document's page. --capacity
 * records nameplate capacity instead of production.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function usage(problem: string): never {
  console.error(problem);
  console.error(
    'usage: pnpm production:record "<company>" --material <code> --quantity <n> --unit <t|kg|lb|...> ' +
      '--from <YYYY-MM-DD> --to <YYYY-MM-DD> --basis <basis> --source <document version id> ' +
      '--quote "<words from it>" [--capacity]',
  );
  process.exit(2);
}

function read() {
  const text = { type: 'string' } as const;
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        material: text,
        quantity: text,
        unit: text,
        from: text,
        to: text,
        basis: text,
        source: text,
        quote: text,
        capacity: { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    return usage(error instanceof Error ? error.message : String(error));
  }
}

const { values, positionals } = read();
const need = (name: Exclude<keyof typeof values, 'capacity'>): string =>
  values[name]?.trim() || usage(`--${name} is required`);

const company = positionals.join(' ') || usage('which company?');
const quantity = Number(need('quantity').replaceAll(',', ''));
if (!Number.isFinite(quantity)) usage(`--quantity ${values.quantity} is not a number`);
const [periodStart, periodEnd] = [need('from'), need('to')];
for (const day of [periodStart, periodEnd]) {
  if (!DAY.test(day) || Number.isNaN(Date.parse(day))) usage(`${day} is not a date`);
}
const basis = need('basis') as ProductionBasis;
if (!PRODUCTION_BASES.includes(basis)) usage(`--basis is one of ${PRODUCTION_BASES.join(', ')}`);
const factCode: ProductionFactCode = PRODUCTION_FACT_CODES[values.capacity ? 1 : 0];
const entry = {
  materialCode: need('material'),
  unit: need('unit'),
  sourceDocumentVersionId: need('source'),
  quoteExcerpt: need('quote'),
};

const pool = createPool();
try {
  const outcome = await resolveCompany(pool, company);
  if (outcome.status !== 'resolved') throw new Error(describeUnresolved(company, outcome));
  const id = await recordProduction(pool, {
    ...entry,
    companyId: outcome.company.companyId,
    factCode,
    quantity,
    basis,
    periodStart,
    periodEnd,
  });
  console.log(
    `${outcome.company.legalName}: ${quantity} ${entry.unit} ${entry.materialCode} ` +
      `(${basis}, ${periodStart} to ${periodEnd})\n  revision ${id}`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
