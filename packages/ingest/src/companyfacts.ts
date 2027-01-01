/**
 * XBRL companyfacts -> fact candidates. Wholly deterministic: an explicit
 * concept map, no language model anywhere in this path. A number the SEC
 * received from the filer is read, never interpreted.
 */

export interface XbrlConcept {
  taxonomy: string;
  concept: string;
  /** evidence.fact_definitions.code this concept feeds. */
  code: string;
  name: string;
  /** duration concepts carry a period; instant concepts carry an as-of date. */
  period: 'duration' | 'instant';
  canonicalUnit: string;
}

/**
 * Order matters: when two concepts feed the same code for the same period,
 * the one listed first wins. Filers migrated from Revenues to the
 * ASC 606 concept, and many tag both.
 */
export const XBRL_CONCEPTS: readonly XbrlConcept[] = [
  c('RevenueFromContractWithCustomerExcludingAssessedTax', 'revenue', 'Revenue', 'duration'),
  c('Revenues', 'revenue', 'Revenue', 'duration'),
  // Ramaco's revenue since its 2026 10-Qs. pnpm coverage finds these moves.
  c('RevenueFromContractWithCustomerIncludingAssessedTax', 'revenue', 'Revenue', 'duration'),
  c('CostOfRevenue', 'cost_of_revenue', 'Cost of revenue', 'duration'),
  c('GrossProfit', 'gross_profit', 'Gross profit', 'duration'),
  c('OperatingIncomeLoss', 'operating_income', 'Operating income', 'duration'),
  c('NetIncomeLoss', 'net_income', 'Net income', 'duration'),
  c('ResearchAndDevelopmentExpense', 'research_and_development', 'Research and development', 'duration'),
  c('NetCashProvidedByUsedInOperatingActivities', 'operating_cash_flow', 'Operating cash flow', 'duration'),
  c('PaymentsToAcquirePropertyPlantAndEquipment', 'capital_expenditure', 'Capital expenditure', 'duration'),
  // Filers move capex between these: Ramaco and NioCorp to capital improvements,
  // USA Rare Earth to productive assets, Energy Fuels to "other" PP&E in 2026.
  // None of the universe tags two of them for one period in one filing; a filer
  // that did would have them as components, and the first listed would win.
  c('PaymentsToAcquireProductiveAssets', 'capital_expenditure', 'Capital expenditure', 'duration'),
  c('PaymentsForCapitalImprovements', 'capital_expenditure', 'Capital expenditure', 'duration'),
  c('PaymentsToAcquireOtherPropertyPlantAndEquipment', 'capital_expenditure', 'Capital expenditure', 'duration'),
  c('Assets', 'total_assets', 'Total assets', 'instant'),
  c('Liabilities', 'total_liabilities', 'Total liabilities', 'instant'),
  c('StockholdersEquity', 'stockholders_equity', 'Stockholders equity', 'instant'),
  // Total equity, noncontrolling interest included, as a figure of its own.
  // Mapped as a fallback for the parent's equity it mixed two measures: Energy
  // Fuels tags the parent's on its balance sheets and the total in its later
  // equity statements, and the later filing replaced 27 parent figures with
  // totals. USA Rare Earth reports only this since its 2025 merger.
  c('StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'total_equity', 'Total equity', 'instant'),
  c('CashAndCashEquivalentsAtCarryingValue', 'cash_and_equivalents', 'Cash and equivalents', 'instant'),
  // What could be turned into cash within the year, cash itself excluded. MP
  // tags only the available-for-sale line. Energy Fuels' 2026 line is under a
  // concept of its own, which company facts leave out.
  c('ShortTermInvestments', 'short_term_investments', 'Short-term investments', 'instant'),
  c('MarketableSecuritiesCurrent', 'short_term_investments', 'Short-term investments', 'instant'),
  c('AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'short_term_investments', 'Short-term investments', 'instant'),
  // Between liabilities and equity on the balance sheet, and in neither: MP's.
  c('TemporaryEquityCarryingAmountAttributableToParent', 'preferred_equity', "Preferred stock outside shareholders' equity", 'instant'),
  c('InventoryNet', 'inventory', 'Inventory, net', 'instant'),
  c('LongTermDebtNoncurrent', 'long_term_debt', 'Long-term debt, noncurrent', 'instant'),
  // Debt, current portion included: what net debt subtracts cash from. MP and
  // Energy Fuels tag LongTermDebt; Ramaco carries its notes only as the
  // instruments' carrying amount, which the others also tag and which loses to
  // LongTermDebt in the same filing. Leases are not debt here.
  c('LongTermDebt', 'total_debt', 'Total debt', 'instant'),
  c('DebtInstrumentCarryingAmount', 'total_debt', 'Total debt', 'instant'),

  // Foreign private issuers filing 20-F under IFRS (Critical Metals). A filer
  // reports in one taxonomy, so these never compete with the us-gaap rows.
  ifrs('Revenue', 'revenue', 'Revenue', 'duration'),
  ifrs('CostOfSales', 'cost_of_revenue', 'Cost of revenue', 'duration'),
  ifrs('GrossProfit', 'gross_profit', 'Gross profit', 'duration'),
  ifrs('ProfitLossFromOperatingActivities', 'operating_income', 'Operating income', 'duration'),
  // Attributable to the parent first, as NetIncomeLoss is; the consolidated
  // total only where that is not tagged.
  ifrs('ProfitLossAttributableToOwnersOfParent', 'net_income', 'Net income', 'duration'),
  ifrs('ProfitLoss', 'net_income', 'Net income', 'duration'),
  ifrs('ResearchAndDevelopmentExpense', 'research_and_development', 'Research and development', 'duration'),
  ifrs('CashFlowsFromUsedInOperatingActivities', 'operating_cash_flow', 'Operating cash flow', 'duration'),
  // PP&E only. Exploration and evaluation spend is a second component tagged
  // alongside it in the same filings, and the first-listed rule would keep one
  // of the two; summing components is a derivation, not a mapping.
  ifrs('PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities', 'capital_expenditure', 'Capital expenditure', 'duration'),
  ifrs('Assets', 'total_assets', 'Total assets', 'instant'),
  ifrs('Liabilities', 'total_liabilities', 'Total liabilities', 'instant'),
  ifrs('EquityAttributableToOwnersOfParent', 'stockholders_equity', 'Stockholders equity', 'instant'),
  ifrs('Equity', 'total_equity', 'Total equity', 'instant'),
  ifrs('CashAndCashEquivalents', 'cash_and_equivalents', 'Cash and equivalents', 'instant'),
  ifrs('Inventories', 'inventory', 'Inventory, net', 'instant'),
  ifrs('Borrowings', 'total_debt', 'Total debt', 'instant'),
];

function c(concept: string, code: string, name: string, period: 'duration' | 'instant'): XbrlConcept {
  return { taxonomy: 'us-gaap', concept, code, name, period, canonicalUnit: 'USD' };
}

function ifrs(concept: string, code: string, name: string, period: 'duration' | 'instant'): XbrlConcept {
  return { ...c(concept, code, name, period), taxonomy: 'ifrs-full' };
}

export interface FactDefinition {
  code: string;
  name: string;
  valueType: 'numeric';
  canonicalUnit: string;
  description: string;
}

/** One definition per code, in first-listed order. */
export const FACT_DEFINITIONS: readonly FactDefinition[] = XBRL_CONCEPTS.reduce<FactDefinition[]>(
  (acc, concept) => {
    if (acc.some((d) => d.code === concept.code)) return acc;
    acc.push({
      code: concept.code,
      name: concept.name,
      valueType: 'numeric',
      canonicalUnit: concept.canonicalUnit,
      description: `US-GAAP XBRL concept ${concept.concept} as filed with the SEC`,
    });
    return acc;
  },
  [],
);

export interface XbrlFactCandidate {
  code: string;
  concept: string;
  value: number;
  unit: string;
  currency?: string;
  periodStart?: string;
  periodEnd?: string;
  asOfDate?: string;
  /** Accession of the filing that reported this value. */
  accession: string;
  form: string;
  filedAt: string;
  fiscalYear?: number;
  fiscalPeriod?: string;
}

/**
 * A proxy or information statement. Its pay-versus-performance table repeats
 * net income beside what the executives were paid, and is not a financial
 * statement: Energy Fuels tagged five years of it in thousands as if in
 * dollars, and as the latest filing it replaced the 10-K's figures.
 */
const PROXY_FORM = /14[AC]/;

export interface ParseCompanyFactsOptions {
  /** Drop observations whose period ends before this date. */
  since?: string;
  /** XBRL units to accept. Default USD only. */
  units?: readonly string[];
}

interface UnitEntry {
  start?: string;
  end?: string;
  val?: number;
  accn?: string;
  form?: string;
  filed?: string;
  fy?: number;
  fp?: string;
}

type Held = { candidate: XbrlFactCandidate; precedence: number };

/** Every usable entry, grouped by the observable it reports. */
function observations(json: unknown, options: ParseCompanyFactsOptions, proxies = false): Held[][] {
  const facts = (json as { facts?: Record<string, Record<string, { units?: Record<string, UnitEntry[]> }>> }).facts;
  if (!facts || typeof facts !== 'object') {
    throw new Error('companyfacts JSON has no facts block');
  }
  const accepted = new Set(options.units ?? ['USD']);
  const groups = new Map<string, Held[]>();

  XBRL_CONCEPTS.forEach((concept, precedence) => {
    const units = facts[concept.taxonomy]?.[concept.concept]?.units;
    if (!units) return;
    for (const [unit, entries] of Object.entries(units)) {
      if (!accepted.has(unit) || !Array.isArray(entries)) continue;
      for (const entry of entries) {
        const candidate = toCandidate(concept, unit, entry, options.since, proxies);
        if (!candidate) continue;
        const key = `${candidate.code}|${candidate.periodStart ?? ''}|${candidate.periodEnd ?? ''}|${candidate.asOfDate ?? ''}`;
        const group = groups.get(key);
        if (group) group.push({ candidate, precedence });
        else groups.set(key, [{ candidate, precedence }]);
      }
    }
  });

  const end = ([{ candidate }]: [Held]) => candidate.periodEnd ?? candidate.asOfDate ?? '';
  return [...groups.values()].sort((a, b) => {
    const [first, second] = [a as [Held], b as [Held]];
    const byCode = first[0].candidate.code.localeCompare(second[0].candidate.code);
    return byCode !== 0 ? byCode : end(first).localeCompare(end(second));
  });
}

const best = (held: readonly Held[]): Held =>
  held.reduce((winner, next) => (wins(next.candidate, next.precedence, winner) ? next : winner));

/**
 * One candidate per observable: what the filings say now. The same period is
 * re-reported across filings and restated afterwards, so the latest wins.
 */
export function parseCompanyFacts(
  json: unknown,
  options: ParseCompanyFactsOptions = {},
): XbrlFactCandidate[] {
  return observations(json, options).map((held) => best(held).candidate);
}

/**
 * Every value each observable has had, oldest first within the observable, each
 * with the filing that introduced it. A later filing that repeats a value is
 * not news, so it adds nothing: `filedAt` is the day the value became known.
 *
 * Each step is what `parseCompanyFacts` would have returned on that day, so the
 * last one always has the value it returns now.
 */
export function companyFactsHistory(
  json: unknown,
  options: ParseCompanyFactsOptions = {},
): XbrlFactCandidate[] {
  return observations(json, options).flatMap((held) => {
    const history: XbrlFactCandidate[] = [];
    let standing: Held | undefined;
    for (const day of [...new Set(held.map(({ candidate }) => candidate.filedAt))].sort()) {
      const filed = held.filter(({ candidate }) => candidate.filedAt === day);
      standing = best(standing ? [standing, ...filed] : filed);
      if (standing.candidate.value !== history.at(-1)?.value) history.push(standing.candidate);
    }
    return history;
  });
}

/** What only proxy statements say, so that what was once read from them can be withdrawn. */
export function proxyFigures(json: unknown, options: ParseCompanyFactsOptions = {}): XbrlFactCandidate[] {
  return observations(json, options, true).flatMap((held) => held.map(({ candidate }) => candidate));
}

/**
 * The preferred concept; then, within it, the later filing; then the higher
 * accession. Filing date first let a later filing's fallback concept replace
 * the preferred one for a period both covered, which mixes two measures in one
 * series: Energy Fuels' later equity statements would have swapped 27 of its
 * balance-sheet equity figures for totals including noncontrolling interest.
 */
function wins(
  candidate: XbrlFactCandidate,
  precedence: number,
  held: Held,
): boolean {
  if (precedence !== held.precedence) return precedence < held.precedence;
  if (candidate.filedAt !== held.candidate.filedAt) return candidate.filedAt > held.candidate.filedAt;
  return candidate.accession > held.candidate.accession;
}

function toCandidate(
  concept: XbrlConcept,
  unit: string,
  entry: UnitEntry,
  since: string | undefined,
  proxies: boolean,
): XbrlFactCandidate | null {
  const { val, end, start, accn, form, filed } = entry;
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  if (!end || !accn || !form || !filed) return null;
  if (PROXY_FORM.test(form) !== proxies) return null;
  // A duration concept without a start, or an instant with one, is a tagging
  // error we cannot repair; dropping it beats guessing the period.
  if (concept.period === 'duration' && !start) return null;
  if (concept.period === 'instant' && start) return null;
  if (since && end < since) return null;

  return {
    code: concept.code,
    concept: concept.concept,
    value: val,
    unit,
    ...(unit === concept.canonicalUnit ? { currency: unit } : {}),
    ...(concept.period === 'duration' ? { periodStart: start, periodEnd: end } : { asOfDate: end }),
    accession: accn,
    form,
    filedAt: filed,
    ...(typeof entry.fy === 'number' ? { fiscalYear: entry.fy } : {}),
    ...(typeof entry.fp === 'string' ? { fiscalPeriod: entry.fp } : {}),
  };
}
