import type { Pool } from 'pg';
import type { UUID } from '@mineral/domain';
import { facilitiesOf, stages, type FacilityView, type StageView } from './ontology-repository.ts';

/**
 * The read model behind the charts on a company page.
 *
 * It follows the rule of read-repository.ts: every number handed out is a
 * stored one, with the filing it was read from. This file only decides which
 * stored figures belong side by side. A ratio or a growth rate would be
 * analysis, so there is none here; a chart lets the reader compare instead.
 */

export const FIGURE_CODES = [
  'revenue',
  'net_income',
  'operating_cash_flow',
  'capital_expenditure',
  'cash_and_equivalents',
  'short_term_investments',
  'total_debt',
  'total_assets',
  'total_liabilities',
  'stockholders_equity',
  'total_equity',
  'preferred_equity',
] as const;
export type FigureCode = (typeof FIGURE_CODES)[number];

export interface FigureView {
  value: number;
  currency: string | null;
  sourceDocumentVersionId: UUID | null;
}
/** Free cash flow is never read off a filing here; the engine works it out. */
export type Figures = Partial<Record<FigureCode | 'free_cash_flow', FigureView>>;

export interface FiscalYearView {
  periodStart: string;
  periodEnd: string;
  /** Flows over the year, and balances on its last day. */
  figures: Figures;
}

export interface BalanceView {
  asOfDate: string;
  figures: Figures;
}

export interface FindingView {
  claimId: UUID;
  moduleCode: string;
  statement: string;
  status: string;
  confidence: number | null;
}

export interface CompanyOverview {
  /** Oldest first, never overlapping, at most five. */
  years: FiscalYearView[];
  /** The newest balance sheet on record, which may be later than the last year. */
  balance: BalanceView | null;
  stages: StageView[];
  facilities: FacilityView[];
  /** What the thesis's own run found, surest first within each module. */
  findings: FindingView[];
}

export interface FigureRow extends FigureView {
  code: FigureCode;
  periodStart: string | null;
  periodEnd: string | null;
  asOfDate: string | null;
}

const DAY = 86_400_000;
const YEARS_SHOWN = 5;
/** A company with a year on record has reported one of these for it. */
const YEAR_MARKERS = new Set<FigureCode>(['revenue', 'net_income', 'operating_cash_flow']);

/** 52 and 53 week years included. Quarters and year-to-date figures are not. */
function isYear(row: FigureRow): row is FigureRow & { periodStart: string; periodEnd: string } {
  if (!row.periodStart || !row.periodEnd) return false;
  const days = (Date.parse(row.periodEnd) - Date.parse(row.periodStart)) / DAY;
  return days >= 350 && days <= 380;
}

const figure = ({ value, currency, sourceDocumentVersionId }: FigureRow): FigureView => ({
  value,
  currency,
  sourceDocumentVersionId,
});

function balanceOn(rows: readonly FigureRow[], date: string): Figures {
  const figures: Figures = {};
  for (const row of rows) if (row.asOfDate === date && !row.periodEnd) figures[row.code] = figure(row);
  return figures;
}

/**
 * Whole fiscal years, newest kept first when two overlap: a trailing twelve
 * months beside the year it half repeats would draw the same sales twice.
 */
export function fiscalYears(rows: readonly FigureRow[]): FiscalYearView[] {
  const annual = rows.filter(isYear);
  const ends = annual
    .filter((row) => YEAR_MARKERS.has(row.code))
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.periodStart.localeCompare(a.periodStart));

  const years: FiscalYearView[] = [];
  for (const { periodStart, periodEnd } of ends) {
    const later = years.at(-1);
    if (later && periodEnd >= later.periodStart) continue;
    const figures = balanceOn(rows, periodEnd);
    for (const row of annual) if (row.periodEnd === periodEnd) figures[row.code] = figure(row);
    years.push({ periodStart, periodEnd, figures });
    if (years.length === YEARS_SHOWN) break;
  }
  return years.reverse();
}

/** The newest day with total assets on record: the one figure every balance sheet has. */
export function latestBalance(rows: readonly FigureRow[]): BalanceView | null {
  const asOfDate = rows
    .filter((row) => row.code === 'total_assets' && row.asOfDate && !row.periodEnd)
    .map((row) => row.asOfDate!)
    .sort()
    .at(-1);
  return asOfDate ? { asOfDate, figures: balanceOn(rows, asOfDate) } : null;
}

export async function loadFigures(pool: Pool, companyId: UUID): Promise<FigureRow[]> {
  const { rows } = await pool.query<FigureRow>(
    `select fd.code, fv.numeric_value::float8 as value, trim(fv.currency) as currency,
            fv.source_document_version_id as "sourceDocumentVersionId",
            f.period_start::text as "periodStart", f.period_end::text as "periodEnd",
            f.as_of_date::text as "asOfDate"
       from evidence.facts f
       join evidence.fact_versions fv on fv.id = f.current_version_id
       join evidence.fact_definitions fd on fd.id = f.fact_definition_id
      where f.entity_id = $1 and fv.status = 'promoted' and fv.numeric_value is not null
        and f.qualifiers = '{}'::jsonb and fd.code = any($2::text[])`,
    [companyId, FIGURE_CODES],
  );
  return rows;
}

async function loadFindings(pool: Pool, runId: UUID): Promise<FindingView[]> {
  const { rows } = await pool.query<FindingView>(
    `select c.id as "claimId", md.code as "moduleCode", c.statement,
            c.epistemic_status as status, c.confidence::float8 as confidence
       from research.claims c
       join research.module_runs mr on mr.id = c.module_run_id
       join research.module_definitions md on md.id = mr.module_definition_id
      where c.run_id = $1
      order by md.code, c.confidence desc nulls last, c.statement`,
    [runId],
  );
  return rows;
}

/** `runId` is the thesis's run, so the findings are the ones it was written over. */
export async function companyOverview(
  pool: Pool,
  companyId: UUID,
  runId: UUID | null,
): Promise<CompanyOverview> {
  const [rows, chain, facilities, findings] = await Promise.all([
    loadFigures(pool, companyId),
    stages(pool),
    facilitiesOf(pool, companyId),
    runId ? loadFindings(pool, runId) : [],
  ]);
  return { years: fiscalYears(rows), balance: latestBalance(rows), stages: chain, facilities, findings };
}
