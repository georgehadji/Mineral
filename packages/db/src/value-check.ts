import type { Pool } from 'pg';
import type { UUID } from '@mineral/domain';
import { CalcResponseSchema, type CalcOutput } from '@mineral/schemas';
import type { CalcFn } from './calc-client.ts';
import { recordCalculation } from './calc-repository.ts';
import { fiscalYears, loadFigures, type FiscalYearView } from './overview-repository.ts';
import { ensureValuationRange, type ValuationCase } from './valuation-range.ts';

/**
 * A stored valuation against the price of the same business.
 *
 * The price is typed in by a person, with the share count, debt and cash that
 * turn it into a price for the whole business. They are kept in the input
 * snapshot of the calculation, with the day and the page they were read from,
 * and are not facts: no filing says them, and no research run may see them.
 *
 * It asks no model anything. A new valuation is set against the price typed
 * last, so the comparison is never with a valuation that has been replaced.
 */
export interface MarketEntry {
  currency: string;
  price_per_share: number;
  shares_outstanding: number;
  total_debt: number;
  cash_and_equivalents: number;
  minority_interest?: number;
  /** The day of the price, YYYY-MM-DD. */
  price_date: string;
  /** Where all of it was read: an https address. */
  price_source: string;
}

const MARKET_KEYS = [
  'price_per_share',
  'shares_outstanding',
  'total_debt',
  'cash_and_equivalents',
  'minority_interest',
  'price_date',
  'price_source',
] as const;

const VALUATION_KEYS = ['base_cash_flow', 'growth_rates', 'discount_rate', 'terminal_growth'] as const;

/**
 * The years up to the one a valuation starts from, for the engine to average.
 * They are the figures current now, not the run's: this is for the page, and an
 * older report added later should lengthen it. A gap ends the record, because
 * an average over years that are not in a row hides which one is missing.
 */
export function pastYears(years: readonly FiscalYearView[], lastEnd: string, currency: string) {
  const row: { end: string; came: number; spent: number }[] = [];
  let next: string | null = null;
  for (const { periodStart, periodEnd, figures } of years.filter((year) => year.periodEnd <= lastEnd).reverse()) {
    const { operating_cash_flow: came, capital_expenditure: spent } = figures;
    if (!came || !spent || came.currency !== currency || spent.currency !== currency) break;
    if (next === null ? periodEnd !== lastEnd : Date.parse(next) - Date.parse(periodEnd) > 15 * 86_400_000) break;
    row.unshift({ end: periodEnd, came: came.value, spent: spent.value });
    next = periodStart;
  }
  if (row.length < 2) return {};
  return {
    year_ends: row.map(({ end }) => end),
    yearly_operating_cash_flow: row.map(({ came }) => came),
    yearly_capital_expenditure: row.map(({ spent }) => spent),
  };
}

export class ValueCheckError extends Error {
  override readonly name = 'ValueCheckError';
}

/** Null when the calculation is not a valuation a check can be made of. */
export async function checkValue(
  pool: Pool,
  /** `cases`: its range, when the caller has just worked it out. */
  params: { calculationRunId: UUID; calc: CalcFn; market?: MarketEntry; cases?: readonly ValuationCase[] },
): Promise<CalcOutput[] | null> {
  const { rows } = await pool.query<{
    subject_id: string;
    research_run_id: string;
    scenario_id: string;
    currency: string;
    inputs: Record<string, unknown>;
    year_end: string | null;
  }>(
    `select subject_id, research_run_id, scenario_id,
            (select max(f.period_end)::text
               from valuation.calculation_run_inputs i
               join evidence.fact_versions fv on fv.id = i.fact_version_id
               join evidence.facts f on f.id = fv.fact_id
              where i.calculation_run_id = calculation_runs.id
                and i.role in ('base_cash_flow', 'operating_cash_flow')) as year_end,
            input_snapshot->>'currency' as currency, input_snapshot->'inputs' as inputs
       from valuation.calculation_runs
      where id = $1 and method = 'dcf' and research_run_id is not null and scenario_id is not null`,
    [params.calculationRunId],
  );
  const base = rows[0];
  if (!base) return null;
  if (params.market && params.market.currency !== base.currency) {
    throw new ValueCheckError(
      `the valuation is in ${base.currency} and the price in ${params.market.currency}; no conversion happens here`,
    );
  }

  const inputs: Record<string, unknown> = Object.fromEntries(VALUATION_KEYS.map((key) => [key, base.inputs[key]]));
  for (const { name, outputs } of params.cases ?? (await ensureValuationRange(pool, params))) {
    const value = outputs.find(({ code }) => code === 'dcf_enterprise_value')?.value;
    if (value !== undefined) inputs[`value_${name}`] = value;
  }
  if (base.year_end) {
    const years = fiscalYears(await loadFigures(pool, base.subject_id));
    Object.assign(inputs, pastYears(years, base.year_end, base.currency));
  }
  const market: Partial<Record<(typeof MARKET_KEYS)[number], unknown>> =
    params.market ?? (await lastMarket(pool, base.subject_id, base.currency)) ?? {};
  for (const key of MARKET_KEYS) if (market[key] !== undefined) inputs[key] = market[key];

  const response = CalcResponseSchema.parse(await params.calc('value_check', inputs, base.currency));
  const latest = await pool.query<{ same: boolean }>(
    `select input_snapshot->'inputs' = $2::jsonb and engine_version = $3 as same
       from valuation.calculation_runs
      where scenario_id = $1 and method = 'value_check'
      order by calculated_at desc limit 1`,
    [base.scenario_id, JSON.stringify(response.inputs), response.engine_version],
  );
  if (latest.rows[0]?.same) return response.outputs;

  const sources = await pool.query<{ role: string; fact: string | null; assumption: string | null }>(
    `select role, fact_version_id as fact, assumption_version_id as assumption
       from valuation.calculation_run_inputs where calculation_run_id = $1`,
    [params.calculationRunId],
  );
  const used = sources.rows.filter(({ role }) => !['net_debt', 'shares_outstanding'].includes(role));
  await recordCalculation(pool, {
    subjectEntityId: base.subject_id,
    response,
    inputFactVersions: Object.fromEntries(used.flatMap(({ role, fact }) => (fact ? [[role, fact]] : []))),
    inputAssumptionVersions: Object.fromEntries(
      used.flatMap(({ role, assumption }) => (assumption ? [[role, assumption]] : [])),
    ),
    researchRunId: base.research_run_id,
    scenarioId: base.scenario_id,
    promote: false,
  });
  return response.outputs;
}

async function lastMarket(pool: Pool, companyId: UUID, currency: string): Promise<Record<string, unknown> | null> {
  const { rows } = await pool.query<{ inputs: Record<string, unknown> }>(
    `select input_snapshot->'inputs' as inputs from valuation.calculation_runs
      where subject_id = $1 and method = 'value_check' and input_snapshot->>'currency' = $2
        and input_snapshot->'inputs' ? 'price_per_share'
      order by calculated_at desc limit 1`,
    [companyId, currency],
  );
  return rows[0]?.inputs ?? null;
}
