import { parseArgs } from 'node:util';
import { httpCalc } from './calc-client.ts';
import { createPool } from './client.ts';
import { describeUnresolved, resolveCompany } from './identity-repository.ts';
import { checkValue } from './value-check.ts';

/**
 * Set a company's valuation against its share price.
 *
 *   pnpm price "Lynas" --currency AUD --price 16.11 --date 2026-12-24 \\
 *     --shares 1.01B --debt 338.34M --cash 1.21B --source https://...
 *
 * All of it is on the statistics page of any quote site. Prices are typed
 * rather than fetched because the exchanges' terms do not allow fetching.
 * A share quoted in pence is entered in pounds. --minority adds the part of
 * subsidiaries that others own, where there is one. Needs pnpm analytics.
 */
function usage(problem: string): never {
  console.error(problem);
  console.error(
    'usage: pnpm price "<company>" --currency <AUD> --price <n> --date <YYYY-MM-DD> ' +
      '--shares <1.01B> --debt <338M> --cash <1.2B> --source <https://...> [--minority <n>]',
  );
  process.exit(2);
}

function read() {
  const text = { type: 'string' } as const;
  try {
    return parseArgs({
      allowPositionals: true,
      options: { currency: text, price: text, date: text, shares: text, debt: text, cash: text, minority: text, source: text },
    });
  } catch (error) {
    return usage(error instanceof Error ? error.message : String(error));
  }
}

const { values, positionals } = read();
const need = (name: keyof typeof values): string => values[name]?.trim() || usage(`--${name} is required`);
const SCALE: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 };
const amount = (name: keyof typeof values): number => {
  const [, digits, scale] = /^(\d+(?:\.\d+)?)([KMB]?)$/i.exec(need(name).replaceAll(',', '')) ?? [];
  if (!digits) usage(`--${name} ${values[name]} is not an amount such as 338340000 or 338.34M`);
  return Number((Number(digits) * (SCALE[scale!.toUpperCase()] ?? 1)).toPrecision(15));
};

const query = positionals.join(' ') || usage('which company?');
const date = need('date');
if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) usage(`${date} is not a date`);
// A day's leeway: in Sydney it is already tomorrow.
if (Date.parse(date) > Date.now() + 86_400_000) usage(`${date} has not happened yet`);
const source = need('source');
if (!URL.canParse(source) || new URL(source).protocol !== 'https:') usage(`--source ${source} is not an https address`);
const currency = need('currency').toUpperCase();
if (!/^[A-Z]{3}$/.test(currency)) usage(`--currency ${currency} is not a code such as AUD`);
const market = {
  currency,
  price_per_share: amount('price'),
  shares_outstanding: amount('shares'),
  total_debt: amount('debt'),
  cash_and_equivalents: amount('cash'),
  ...(values.minority ? { minority_interest: amount('minority') } : {}),
  price_date: date,
  price_source: source,
};

const pool = createPool();
try {
  const outcome = await resolveCompany(pool, query);
  if (outcome.status !== 'resolved') throw new Error(describeUnresolved(query, outcome));
  const { companyId, legalName } = outcome.company;
  const { rows } = await pool.query<{ calculation_run_id: string | null }>(
    `select calculation_run_id from research.thesis_versions where subject_id = $1 order by version_no desc limit 1`,
    [companyId],
  );
  const calculationRunId = rows[0]?.calculation_run_id;
  const outputs = calculationRunId ? await checkValue(pool, { calculationRunId, calc: httpCalc(), market }) : null;
  if (!outputs) throw new Error(`${legalName} has no valuation to set a price against; nothing was stored`);
  console.log(`${legalName} at ${market.price_per_share} ${currency} on ${date}`);
  for (const output of outputs) console.log(`  ${output.code.padEnd(24)} ${output.value}  ${output.unit}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
