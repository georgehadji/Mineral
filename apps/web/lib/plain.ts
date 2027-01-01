import type { BalanceView, FigureCode, FiscalYearView, ValueCheckView } from '@mineral/db';

/**
 * Plain language for a reader who has never opened an annual report.
 *
 * Like lib/format.ts, nothing here makes a number. Two stored figures may be
 * compared ("up from", "more than"), and that is as far as it goes: a growth
 * rate or a ratio belongs to the analytics engine.
 */

const SHORT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });

/** "$224M". The sign is dropped where the sentence already says "lost". */
export function cash(value: number, currency: string | null): string {
  const amount = SHORT.format(Math.abs(value));
  const sign = value < 0 ? '-' : '';
  if (currency === 'USD') return `${sign}$${amount}`;
  return `${sign}${amount}${currency ? ` ${currency}` : ''}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2025", or "Jun 2025" when the financial year is not the calendar year. */
export function yearLabel(periodEnd: string): string {
  const [year, month] = periodEnd.split('-');
  return month === '12' ? year! : `${MONTHS[Number(month) - 1]} ${year}`;
}

/** The same year inside a sentence. */
export function yearPhrase(periodEnd: string): string {
  const label = yearLabel(periodEnd);
  return label.includes(' ') ? `the year to ${label}` : label;
}

export function dateLabel(date: string): string {
  const [year, month, day] = date.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

// --- the four questions -----------------------------------------------------

export type Tone = 'good' | 'bad' | 'none';
export interface Answer {
  question: string;
  tone: Tone;
  answer: string;
  detail: string;
}

const last = (years: readonly FiscalYearView[], code: FigureCode) => {
  const at = years.findLastIndex((year) => year.figures[code]);
  const year = years[at];
  if (!year) return null;
  const now = year.figures[code]!;
  // The list can skip a year nobody has on record, and then it is not "the year before".
  const earlier = years[at - 1];
  const next = earlier && Date.parse(year.periodStart) - Date.parse(earlier.periodEnd) < 31 * 86_400_000;
  const before = next ? earlier : undefined;
  return {
    ...now,
    when: yearPhrase(year.periodEnd),
    before: before?.figures[code] ? { ...before.figures[code], when: yearPhrase(before.periodEnd) } : null,
  };
};

const silent = (question: string, what: string): Answer => ({
  question,
  tone: 'none',
  answer: 'Not on record',
  detail: `We have no ${what} from its filings.`,
});

function sales(years: readonly FiscalYearView[]): Answer {
  const question = 'Does it sell anything?';
  const found = last(years, 'revenue');
  if (!found) return silent(question, 'yearly sales figure');
  const { value, currency, when, before } = found;
  if (value <= 0) {
    return { question, tone: 'bad', answer: 'Not yet', detail: `It reported no sales in ${when}.` };
  }
  const change = !before
    ? ''
    : value === before.value
      ? ', the same as the year before'
      : `, ${value > before.value ? 'up' : 'down'} from ${cash(before.value, before.currency)} the year before`;
  return {
    question,
    tone: 'good',
    answer: 'Yes',
    detail: `It sold ${cash(value, currency)} of goods and services in ${when}${change}.`,
  };
}

function profit(years: readonly FiscalYearView[]): Answer {
  const question = 'Does it make a profit?';
  const found = last(years, 'net_income');
  if (!found) return silent(question, 'yearly profit figure');
  const { value, currency, when, before } = found;
  const prior = before
    ? ` The year before it ${before.value < 0 ? 'lost' : 'made'} ${cash(Math.abs(before.value), before.currency)}.`
    : '';
  return value > 0
    ? { question, tone: 'good', answer: 'Yes', detail: `It made ${cash(value, currency)} after all costs in ${when}.${prior}` }
    : { question, tone: 'bad', answer: 'No', detail: `It lost ${cash(Math.abs(value), currency)} after all costs in ${when}.${prior}` };
}

function cashFlow(years: readonly FiscalYearView[]): Answer {
  const question = 'Does the business bring in cash?';
  const found = last(years, 'operating_cash_flow');
  if (!found) return silent(question, 'yearly cash flow figure');
  const { value, currency, when } = found;
  return value > 0
    ? { question, tone: 'good', answer: 'Yes', detail: `Day-to-day business brought in ${cash(value, currency)} of cash in ${when}.` }
    : {
        question,
        tone: 'bad',
        answer: 'No',
        detail: `Day-to-day business used up ${cash(Math.abs(value), currency)} of cash in ${when}. That money has to come from savings, loans or new shares.`,
      };
}

function debt(balance: BalanceView | null): Answer {
  const question = 'Could its savings pay off its debt?';
  const held = balance?.figures.cash_and_equivalents;
  const owed = balance?.figures.total_debt;
  if (!balance || !held) return silent(question, 'recent cash figure');
  const when = dateLabel(balance.asOfDate);
  if (!owed) {
    return {
      question,
      tone: 'none',
      answer: 'Debt not on record',
      detail: `It held ${cash(held.value, held.currency)} in cash on ${when}. We have no total debt figure for that day, which does not prove there is none.`,
    };
  }
  const invested = balance.figures.short_term_investments;
  const cashCovers = held.value >= owed.value;
  const covers = cashCovers || (invested !== undefined && held.value + invested.value >= owed.value);
  const has = invested
    ? `${cash(held.value, held.currency)} in cash and ${cash(invested.value, invested.currency)} in short-term investments`
    : `${cash(held.value, held.currency)} in cash`;
  return {
    question,
    // Cash alone falling short proves nothing while the investments are not on record.
    tone: covers ? 'good' : invested ? 'bad' : 'none',
    answer: cashCovers ? 'Yes' : covers ? 'Yes, with its investments' : invested ? 'Not in full' : 'Not from cash alone',
    detail: `On ${when} it held ${has}, against ${cash(owed.value, owed.currency)} of debt.${
      cashCovers || invested ? '' : ' It may also hold investments it could sell quickly. These charts have no figure for those.'
    }`,
  };
}

export function fourQuestions(years: readonly FiscalYearView[], balance: BalanceView | null): Answer[] {
  return [sales(years), profit(years), cashFlow(years), debt(balance)];
}

// --- chart headlines --------------------------------------------------------

/** What a chart shows, as the sentence above it. Null when there is nothing to draw. */
export function headline(chart: 'sales' | 'profit' | 'building' | 'cash', years: readonly FiscalYearView[]): string | null {
  const having = (code: FigureCode) => years.filter((year) => year.figures[code]);
  if (chart === 'sales' || chart === 'cash') {
    const code = chart === 'sales' ? 'revenue' : 'cash_and_equivalents';
    const shown = having(code);
    const [first, final] = [shown[0], shown.at(-1)];
    if (!first || !final) return null;
    const noun = chart === 'sales' ? 'Sales' : 'Cash on hand';
    const [from, to] = [first.figures[code]!, final.figures[code]!];
    // Sales happen over a year; cash is counted on its last day.
    const at = (end: string) => (chart === 'sales' ? `in ${yearPhrase(end)}` : `at the end of ${yearLabel(end)}`);
    if (first === final) return `${noun}: ${cash(to.value, to.currency)} ${at(final.periodEnd)}`;
    const verb = to.value > from.value ? 'went up' : to.value < from.value ? 'went down' : 'ended level';
    return `${noun} ${verb}: ${cash(from.value, from.currency)} ${at(first.periodEnd)}, ${cash(to.value, to.currency)} ${at(final.periodEnd)}`;
  }
  if (chart === 'profit') {
    const shown = having('net_income');
    if (shown.length === 0) return null;
    const won = shown.filter((year) => year.figures.net_income!.value > 0).length;
    if (shown.length === 1) return won ? 'It made a profit' : 'It lost money';
    const every = shown.length === 2 ? 'both years' : `all ${shown.length} years`;
    if (won === shown.length) return `It made a profit in ${every}`;
    if (won === 0) return `It lost money in ${every}`;
    return `It made a profit in ${won} of ${shown.length} years`;
  }
  const final = years.findLast((year) => year.figures.operating_cash_flow && year.figures.capital_expenditure);
  if (!final) {
    const only = having('operating_cash_flow').at(-1);
    if (!only) return null;
    const { value, currency } = only.figures.operating_cash_flow!;
    return `In ${yearPhrase(only.periodEnd)} the business ${value < 0 ? 'used up' : 'brought in'} ${cash(Math.abs(value), currency)} of cash`;
  }
  const [came, spent] = [final.figures.operating_cash_flow!.value, final.figures.capital_expenditure!.value];
  const when = yearPhrase(final.periodEnd);
  // Building too small to see beside the rest is not half of the story.
  if (came < 0 && spent < -came / 20) {
    return `In ${when} the business used up ${cash(-came, final.figures.operating_cash_flow!.currency)} of cash, with almost no building costs reported`;
  }
  if (came < 0) return `In ${when} the business and its building work both used up cash`;
  return came >= spent
    ? `In ${when} the business paid for its own building work`
    : `In ${when} building work cost more than the business brought in`;
}

// --- price against value ----------------------------------------------------

const TIMES = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 });
const percent = (share: number) => `${Math.round(share * 100)}%`;

/** How the price sits against the estimates. Null when there is nothing to compare. */
export function priceAgainstValue(
  market: NonNullable<ValueCheckView['market']>,
): { tone: Tone; answer: string; detail: string } | null {
  const { toLow, toMiddle, toHigh, marginOfSafety } = market;
  if (toLow !== null && toHigh !== null && toMiddle !== null) {
    if (toLow < 1 && marginOfSafety !== null) {
      return {
        tone: 'good',
        answer: 'Below every estimate',
        detail: `The price is ${percent(marginOfSafety)} under even the lowest estimate. That gap is the margin of safety: room for the estimate to be wrong.`,
      };
    }
    if (toHigh > 1) {
      return {
        tone: 'bad',
        answer: 'Above every estimate',
        detail: `The price is ${TIMES.format(toHigh)} times the highest estimate, so there is no margin of safety. Either buyers expect far more growth than this research does, or the estimate is too careful.`,
      };
    }
    return {
      tone: 'none',
      answer: toMiddle > 1 ? 'In the upper part of the range' : 'In the lower part of the range',
      detail: 'The price lies between the lowest and the highest estimate. If the lowest one is right, a buyer pays too much, so there is no margin of safety.',
    };
  }
  if (toMiddle === null) return null;
  return {
    tone: 'none',
    answer: toMiddle > 1 ? 'Above the estimate' : 'At or below the estimate',
    detail: `The price is ${TIMES.format(toMiddle)} times the estimate. There is no lowest case to measure a margin of safety from.`,
  };
}

/** Whether the year an estimate starts from was like the ones before it. */
export function startingYear(
  { years, start, average }: NonNullable<ValueCheckView['pastYears']>,
  currency: string | null,
): { title: string; detail: string } {
  const title =
    start > average
      ? 'The starting year was above average'
      : start < average
        ? 'The starting year was below average'
        : 'The starting year was an average one';
  const over = `Over these ${years.length} years it ${average < 0 ? 'fell short by' : 'had'} ${cash(Math.abs(average), currency)} a year${average < 0 ? '' : ' left over'} on average.`;
  const so =
    average <= 0
      ? ' Starting from that average, there would be no estimate at all.'
      : start > average
        ? ' Starting from that average, the estimate would be lower.'
        : start < average
          ? ' Starting from that average, the estimate would be higher.'
          : '';
  const few = years.length < 5 ? ` With only ${years.length} years on record, that says little about a normal year.` : '';
  return { title, detail: over + so + few };
}

/** Whether the newest year with both figures spent more on building than the business brought in. */
export function livesOnOutsideMoney(years: readonly FiscalYearView[]): string | null {
  const final = years.findLast((year) => year.figures.operating_cash_flow && year.figures.capital_expenditure);
  if (!final) return null;
  const { operating_cash_flow: came, capital_expenditure: spent } = final.figures;
  return came!.value < spent!.value ? yearPhrase(final.periodEnd) : null;
}

// --- vocabulary -------------------------------------------------------------

const wording = <T>(map: Record<string, T>, code: string, other: T): T =>
  Object.hasOwn(map, code) ? map[code]! : other;

const VERDICTS: Record<string, { title: string; says: string; meaning: string }> = {
  bullish: { title: 'Looks promising', says: 'looks promising', meaning: 'The research found more going for this company than against it. Investors call this "bullish".' },
  bearish: { title: 'Looks weak', says: 'looks weak', meaning: 'The research found more going against this company than for it. Investors call this "bearish".' },
  neutral: { title: 'Could go either way', says: 'could go either way', meaning: 'The good and the bad roughly balance out. Investors call this "neutral".' },
  insufficient_evidence: { title: 'Not enough evidence', says: 'does not show enough to judge', meaning: 'The filings on record do not say enough to reach a view.' },
};
export const verdictWords = (verdict: string) =>
  wording(VERDICTS, verdict, {
    title: verdict.replace(/_/g, ' '),
    says: `is rated ${verdict.replace(/_/g, ' ')}`,
    meaning: '',
  });

const STAGES: Record<string, string> = {
  mining: 'Dig the ore out of the ground',
  concentration: 'Crush it and throw away the plain rock',
  separation: 'Split the mix into single elements',
  refining: 'Clean each one to high purity',
  metal: 'Turn the powder into metal',
  alloy: 'Blend it with iron and boron',
  magnet: 'Press it into strong magnets',
  motor: 'Build magnets into motors',
  recycling: 'Recover magnets from old products',
};
export const stageWords = (code: string) => wording(STAGES, code, '');

const OUTPUTS: Record<string, string> = {
  dcf_enterprise_value: 'The whole business, before paying off its debt',
  dcf_equity_value: 'What is left for shareholders after its debt',
  dcf_value_per_share: 'The same, for one share',
};
export const outputWords = (code: string, name: string) => wording(OUTPUTS, code, name);

const SITE_STATUS: Record<string, string> = {
  operating: 'running now',
  planned: 'planned, not built',
  unknown: 'status not stated',
};
export const siteStatusWords = (status: string | null) =>
  status ? wording(SITE_STATUS, status, status.replace(/_/g, ' ')) : 'status not stated';

/** The order a newcomer would ask in. Modules not listed are shown elsewhere. */
export const FINDING_QUESTIONS: readonly [string, string][] = [
  ['company_profile', 'What does the company do?'],
  ['business_model', 'How does it make money?'],
  ['commodity_exposure', 'Which materials does it depend on?'],
  ['industry_position', 'Where does it stand in its industry?'],
  ['competitive_landscape', 'Who does it compete with?'],
  ['project_pipeline', 'What is it building next?'],
  ['management', 'Who runs it?'],
  ['financial_quality', 'How healthy are its finances?'],
  ['capital_structure', 'Where does its money come from?'],
];

/** The question a research module answers, or its code in words. */
export const moduleWords = (code: string) =>
  FINDING_QUESTIONS.find(([module]) => module === code)?.[1] ??
  `${code.charAt(0).toUpperCase()}${code.slice(1).replace(/_/g, ' ')}`;

/** How far to trust a statement. Groups the statuses of docs/domain. */
export const TRUST = [
  { key: 'checked', label: 'Checked against its source', statuses: ['VERIFIED', 'CALCULATED'] },
  { key: 'filing', label: 'Based on a filing', statuses: ['DERIVED'] },
  { key: 'guess', label: 'Educated guess', statuses: ['INFERRED', 'HYPOTHESIS'] },
  { key: 'unknown', label: 'Not known', statuses: ['UNKNOWN'] },
  { key: 'failed', label: 'Failed a check, do not rely on it', statuses: ['CONTRADICTED', 'UNSUPPORTED', 'STALE'] },
] as const;
export const trustOf = (status: string) =>
  TRUST.find((group) => (group.statuses as readonly string[]).includes(status)) ?? TRUST[3];

const CHECKS: Record<string, string> = {
  quote_containment: 'The quote is in the filing',
  number_vs_fact: 'The numbers match the source',
  unit_consistency: 'The units match',
  date_consistency: 'The dates match',
  source_tier: 'The source is strong enough',
  contradiction: 'Nothing else in the research contradicts it',
  model_review: 'A second AI agrees with it',
};
export const checkWords = (code: string) => wording(CHECKS, code, code.replace(/_/g, ' '));

const EXCHANGES: Record<string, string> = {
  XNYS: 'New York Stock Exchange',
  XNAS: 'Nasdaq',
  XASE: 'NYSE American',
  XASX: 'Australian Securities Exchange',
  XTSE: 'Toronto Stock Exchange',
  XTSX: 'TSX Venture Exchange',
  XSHG: 'Shanghai Stock Exchange',
  XSHE: 'Shenzhen Stock Exchange',
  XLON: 'London Stock Exchange',
};
export const exchangeName = (mic: string) => wording(EXCHANGES, mic, mic);

const REGIONS = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = (code: string | null) => (code ? (REGIONS.of(code) ?? code) : null);

export const GLOSSARY: readonly [string, string][] = [
  ['Sales (revenue)', 'All the money customers paid for its products, before any costs.'],
  ['Profit or loss (net income)', 'What is left of sales after every cost. Below zero is a loss.'],
  ['Cash from the business (operating cash flow)', 'Cash that day-to-day business actually brought in or used up. Unlike profit, it leaves out costs that exist only on paper.'],
  ['Building work (capital expenditure)', 'Money spent on mines, plants and machines meant to last for years.'],
  ['Short-term investments', 'Spare money parked in things like government bonds, which it can turn back into cash quickly.'],
  ['Debt', 'Money it borrowed and has to pay back.'],
  ["Shareholders' part (equity)", 'What would be left for the owners if everything it owns paid off everything it owes, at the values in its books.'],
  ['Preferred shares', 'A special kind of share that gets paid before ordinary ones. Some companies list them apart from both debt and equity.'],
  ['Margin of safety', 'How far the price sits below a careful estimate of what the business is worth. The investor Benjamin Graham treated it as the heart of investing, because every estimate can be wrong.'],
  ['Speculation', 'Buying in the hope of future success, without enough proven earnings to work out a value today.'],
  ['Rare earths', 'A group of metals needed for the strong magnets in electric cars, wind turbines, phones and weapons.'],
  ['NdPr', 'Neodymium and praseodymium, the two rare earths that matter most for magnets.'],
  ['10-K, 10-Q and 20-F', 'Official reports to the US stock market regulator: yearly, quarterly, and yearly for foreign companies.'],
];
