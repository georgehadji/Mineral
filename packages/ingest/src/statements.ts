/**
 * Annual financial statements -> fact candidates, for companies that file no
 * XBRL. Wholly deterministic: the lines of a report's text, a label pattern per
 * figure, and no language model anywhere in this path.
 *
 * Reading a printed table can go wrong in ways structured data cannot: a
 * column taken for another, a bracket lost, thousands read as units. So nothing
 * is returned on the strength of its label alone. The cash flow statement has
 * to add up to the change in cash, the balance sheet has to balance, and an
 * income figure has to add up with its neighbours or stand a second time beside
 * the same prior year. A statement that fails is left out and the reason is given.
 */

export interface StatementFigure {
  code: string;
  /** In whole currency units, whatever the statement was rounded to. */
  value: number;
  currency: string;
  periodStart?: string;
  periodEnd?: string;
  asOfDate?: string;
  /** Index of the line that holds the number, and the words around it. */
  line: number;
  quote: string;
}

export interface StatementReading {
  figures: StatementFigure[];
  /** Why a statement or a figure was left out. */
  problems: string[];
}

interface Row {
  line: number;
  /** The words on the figures' own line. */
  own: string;
  /** With the rest of a wrapped label, from the lines around it. */
  label: string;
  /** As printed, this year's column first or last as the header has it. */
  values: [number, number];
  decimals: number;
}

interface Header {
  scale: number;
  currency: string;
  /** Fiscal years of the two columns, in the order they are printed. */
  years: [number, number];
}

const DASH = /^[-\u2013\u2014]$/;
const VALUE = /^\(?[-\u2212]?\(?(?:[A-Z]{1,3})?[$\u00a3\u20ac]?\(?[-\u2212]?\d[\d,]*(?:\.\d+)?\)?$/;

function numberIn(token: string): number {
  if (DASH.test(token)) return 0;
  const size = Number(token.replace(/[^\d.]/g, ''));
  return /[(\u2212-]/.test(token) ? -size : size;
}

const decimalsOf = (token: string): number => token.match(/\.(\d+)\)?$/)?.[1]?.length ?? 0;
/** The number of a note, which stands between a label and its figures. */
const isNoteMark = (token: string): boolean => /^\d{1,2}$/.test(token);

/** The two figures a line ends in, or null where it has any other number of them. */
function figuresOf(line: string): { label: string; tokens: [string, string] } | null {
  // "$ (1,234)" and "( 1,234 )" are one figure each.
  const tokens = line
    .replace(/\((?:see )?notes? [^)]*\)/gi, '')
    .replace(/([$\u00a3\u20ac])\s+(?=[\d(-])/g, '$1')
    .trim()
    .split(/\s+/);
  let from = tokens.length;
  while (from > 0 && (VALUE.test(tokens[from - 1]!) || DASH.test(tokens[from - 1]!))) from -= 1;
  const run = tokens.slice(from);
  if (run.length === 3 && isNoteMark(run[0]!)) run.shift();
  if (run.length !== 2) return null;
  // A note mark and one figure: which year the figure is for, nothing says.
  if (isNoteMark(run[0]!) && /[,.]/.test(run[1]!)) return null;
  return { label: tokens.slice(0, from).join(' '), tokens: run as [string, string] };
}

/** "C.1" or "七、61" after a label: where the note is, and no part of the words. */
const NOTE_REFERENCE = /(?:^|\s)(?:[一二三四五六七八九十]+[.、]\s?\d+|[A-Z]\.?\d+(?:\.\d+)?(?:\([a-z]\))?|\d{1,2}(?:\([a-z]\))?)$/u;

/** The rest of a wrapped label, rather than the heading of the next section. */
const CONTINUES = /^(?:[a-z(（]|(?:AND|END|OF|THE|FOR)\b|(?![一二三四五六七八九十]+、|[加减]：|其中)\p{Script=Han})/u;

/** Single spaces, and none between two Chinese characters, which wrap without one. */
const squeeze = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/(?<=[\p{Script=Han}（）]) | (?=[\p{Script=Han}（）])/gu, '')
    .trim();

function toRows(lines: readonly string[]): Row[] {
  const parsed = lines.map(figuresOf);
  const words = (at: number): string => (parsed[at] === null ? (lines[at] ?? '') : '');
  const rest = (at: number): string => (CONTINUES.test(words(at)) ? words(at) : '');
  return parsed.flatMap((found, line) => {
    if (!found) return [];
    const { tokens } = found;
    const label = found.label.replace(NOTE_REFERENCE, '').trim();
    return {
      line,
      own: squeeze(label),
      label: squeeze(`${label === '' ? words(line - 1) : label} ${rest(line + 1)}`),
      values: [numberIn(tokens[0]), numberIn(tokens[1])],
      decimals: Math.max(...tokens.map(decimalsOf)),
    };
  });
}

const LABELS = {
  operating: /^(?:total )?(?:net )?cash[^.]{0,60}operating activities|^经营活动产生的现金流量净额/i,
  investing: /^(?:total )?(?:net )?cash[^.]{0,60}investing activities|^投资活动产生的现金流量净额/i,
  financing: /^(?:total )?(?:net )?cash[^.]{0,60}financing activities|^筹资活动产生的现金流量净额/i,
  exchange: /^(?:net )?(?:effects?|impact) of (?:foreign )?(?:currency |exchange|movement|change)|^(?:net )?(?:foreign )?exchange[^.]{0,20}(?:difference|gain|loss|movement|effect|impact)|^(?:四、)?汇率变动对现金/i,
  reclassified: /^(?:less: |add: )?cash[^.]{0,40}(?:reclassified|held for sale)/i,
  opening: /^(?:opening )?cash[^.]{0,80}(?:beginning|start|opening|1 (?:january|july))|^opening cash|^(?:加：)?(?:期初|年初)现金及现金等价物/i,
  closing: /^cash[^.]{0,80}(?:at|,) ?(?:the )?(?:end|close|3[01] )|^closing cash|^(?:六、)?(?:期末|年末)现金及现金等价物/i,
  // Land, buildings and machines. Exploration spending is a line of its own in
  // the same statements and is not added in, as it is not for an XBRL filer.
  capital:
    /^(?:payments?|purchases?|acquisitions?|additions?|expenditures?|cash (?:paid|spent))[^.]{0,40}(?:property|plant and equipment|plant & equipment|fixed assets)|^购建固定资产/i,
  assets: /^total assets(?! less)|^资产(?:总计|合计)/i,
  currentAssets: /^total current assets|^流动资产合计/i,
  otherAssets: /^total non-?\s?current assets|^非流动资产合计/i,
  liabilities: /^total liabilities(?! and)|^负债合计/i,
  equity:
    /^total (?:shareholders[’'] |stockholders[’'] )?equity(?! and| attributable)|^net assets|^(?:所有者权益|股东权益)(?:（或股东权益）)?合计/i,
  revenue: /^(?:total )?(?:sales )?revenues?(?: from (?:contracts with customers|operations|the sale of goods))?$|^(?:一、)?营业总收入/i,
  attributed:
    /^(?:owners|(?:equity )?(?:share)?holders|(?:common|ordinary|equity) shareholders)(?: of .*)?$|^(?:1\.|（一）)?归属于母公司(?:所有者|股东)的净利润/i,
  profit:
    /^(?:total |net )?\(?(?:profit|loss|income)\)?(?: ?\/ ?\(?(?:profit|loss|income)\)?)? (?:(?:after (?:income )?tax )?(?:for|of) the (?:financial )?(?:year|period)\b(?!.*before)|after (?:income )?tax$)|^net \(?(?:profit|loss|income)\)?(?: ?\/? ?\(?(?:profit|loss|income)\)?)?$|^(?:四、|五、)?净利润/i,
} as const;
type Label = keyof typeof LABELS;

const matches = (row: Row, label: Label): boolean => LABELS[label].test(row.own) || LABELS[label].test(row.label);

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** The day the company's year ends, as MM-DD: what its report says most often. */
function yearEnd(text: string): string | null {
  if (/合并现金流量表/.test(text)) return '12-31';
  const counts = new Map<string, number>();
  const ended = /years?\s+ended\s+(?:(\d{1,2})\s+([a-z]+)|([a-z]+)\s+(\d{1,2}))\b/gi;
  for (const [, dayFirst, monthAfter, monthFirst, dayAfter] of text.matchAll(ended)) {
    const month = MONTHS.indexOf((monthAfter ?? monthFirst)!.toLowerCase()) + 1;
    const day = Number(dayFirst ?? dayAfter);
    if (month === 0 || day < 28 || day > 31) continue;
    const key = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

const CURRENCIES: readonly [RegExp, string][] = [
  [/\bA\$|\bAU\$|\bAUD\b|Australian dollar/i, 'AUD'],
  [/\bUS\$|\bUSD\b|U\.?S\.? dollar|United States dollar/i, 'USD'],
  [/\bC\$|\bCA\$|\bCAD\b|\bCDN\b|Canadian dollar/i, 'CAD'],
  [/\bRMB\b|\bCNY\b|人民币|Renminbi/i, 'CNY'],
  [/\u00a3|\bGBP\b/i, 'GBP'],
  [/\u20ac|\bEUR\b/i, 'EUR'],
];
const currenciesIn = (text: string): string[] => CURRENCIES.filter(([pattern]) => pattern.test(text)).map(([, code]) => code);

/** What the report as a whole says it is presented in, where it says one thing. */
function reportCurrency(text: string): string | null {
  if (/合并现金流量表/.test(text) && /人民币/.test(text)) return 'CNY';
  const said = text.match(
    /(?:presented|presentation currency|expressed|reported|stated)\b[^.;]{0,100}?(?:Australian|Canadian|United States|U\.?S\.?) dollars?|(?:Australian|Canadian|United States|U\.?S\.?) dollars?[^.;]{0,60}presentation currency/gi,
  );
  const found = new Set((said ?? []).flatMap(currenciesIn));
  return found.size === 1 ? [...found][0]! : null;
}

const UNIT = /['\u2018\u2019`]\s?000|\$\s?0{3}\b|\$\s?(?:m|million)\b|\bthousands?\b|\bmillions?\b|单位[:：]\s*(?:千|百万|万|亿)?元|^(?:notes?\s+)?(?:[A-Z]{1,3})?\$\s+(?:[A-Z]{1,3})?\$$|(?:expressed|presented|amounts) in [^.]{0,40}dollars/i;

function scaleOf(text: string): number {
  if (/单位[:：]\s*亿元/.test(text)) return 1e8;
  if (/单位[:：]\s*百万元/.test(text)) return 1e6;
  if (/单位[:：]\s*万元/.test(text)) return 1e4;
  if (/单位[:：]\s*千元/.test(text)) return 1e3;
  if (/['\u2018\u2019`]\s?000|\$\s?0{3}\b|\bthousands?\b/i.test(text)) return 1e3;
  if (/\$\s?(?:m|million)\b|\bmillions?\b/i.test(text)) return 1e6;
  return 1;
}

const STATEMENT_TITLE = /(?:合并|母公司)(?:资产负债表|利润表|现金流量表)|(?:consolidated|parent (?:entity|company)) (?:statement|balance|income|financial)/i;

/** How far up a page its heading can be from a row. */
const HEADER_REACH = 130;

/** What the nearest heading above a row says its columns hold. */
function headerAbove(lines: readonly string[], at: number, documentCurrency: string | null): Header | string {
  let unitLine = at - 1;
  while (unitLine >= 0 && at - unitLine <= HEADER_REACH && !(lines[unitLine]!.length < 160 && UNIT.test(lines[unitLine]!))) unitLine -= 1;
  if (unitLine < 0 || at - unitLine > HEADER_REACH) return 'no unit is given above it';

  const around = lines.slice(Math.max(0, unitLine - 9), Math.min(at, unitLine + 5)).filter((line) => line.length < 160);
  const title = around.filter((line) => STATEMENT_TITLE.test(line)).at(-1);
  if (title && /母公司|parent/i.test(title)) {
    return 'it is the parent company alone';
  }
  const unit = lines[unitLine]!;
  const own = currenciesIn(unit);
  const currency = own.length === 1 ? own[0]! : own.length === 0 ? documentCurrency : null;
  if (!currency) return 'its currency is not clear';

  const pairs = around.flatMap((line) => {
    const years = [...line.matchAll(/(?<!\d)(20\d{2})(?!\d)/g)].map(([, year]) => Number(year));
    const [first, second] = years.slice(-2);
    return first && second && Math.abs(first - second) === 1 ? [[first, second] as [number, number]] : [];
  });
  let years = pairs.at(-1);
  if (!years && around.some((line) => /期末余额\s*期初余额/.test(line))) {
    const year = Number(around.join('\n').match(/(20\d{2})\s*年\s*12\s*月\s*31\s*日/)?.[1]);
    if (year) years = [year, year - 1];
  }
  if (!years) {
    // One year to a line, where the heading of each column is stacked.
    const stacked = around.flatMap((line) => line.match(/^(?:30 June |31 December )?(20\d{2})$/)?.[1] ?? []).map(Number).slice(-2);
    if (stacked.length === 2 && Math.abs(stacked[0]! - stacked[1]!) === 1) years = stacked as [number, number];
  }
  if (!years) return 'the years of its columns are not clear';
  return { scale: scaleOf(unit), currency, years };
}

/** Rounded figures may miss their total by a little. */
const near = (a: number, b: number, rows: readonly Row[]): boolean =>
  Math.abs(a - b) <= 3.01 * 10 ** -Math.max(...rows.map((row) => row.decimals));

const COLUMNS = [0, 1] as const;
const both = (rows: readonly Row[], test: (column: 0 | 1) => [number, number]): boolean =>
  COLUMNS.every((column) => near(...test(column), rows));

/** The longest a statement runs, page headings and all. */
const STATEMENT = 200;

interface CashFlow {
  operating: Row;
  closing: Row;
  capital: Row | null;
  header: Header;
}

function readCashFlow(
  rows: readonly Row[],
  lines: readonly string[],
  currency: string | null,
  problems: string[],
): CashFlow | null {
  const refused = new Set<string>();
  for (const operating of rows.filter((row) => matches(row, 'operating'))) {
    const after = rows.filter((row) => row.line > operating.line && row.line <= operating.line + STATEMENT);
    const next = (label: Label) => after.find((row) => matches(row, label));
    const [investing, financing, opening, closing] = [next('investing'), next('financing'), next('opening'), next('closing')];
    if (!investing || !financing || !opening || !closing) continue;
    // What else moves the balance: exchange rates, and cash that went with a
    // business about to be sold.
    const beneath = after.filter((row) => row.line < closing.line && row.line > financing.line);
    const others = (['exchange', 'reclassified'] as const).flatMap((label) => beneath.find((row) => matches(row, label)) ?? []);

    const used = [operating, investing, financing, opening, closing];
    const moved = (c: 0 | 1) => operating.values[c] + investing.values[c] + financing.values[c];
    const change = (c: 0 | 1) => closing.values[c] - opening.values[c];
    const adds =
      both(used, (c) => [moved(c), change(c)]) ||
      both(used, (c) => [others.reduce((sum, row) => sum + row.values[c], moved(c)), change(c)]);
    if (!adds) {
      refused.add('a cash flow statement does not add up to its change in cash');
      continue;
    }
    const header = headerAbove(lines, operating.line, currency);
    if (typeof header === 'string') {
      refused.add(`a cash flow statement was left out: ${header}`);
      continue;
    }
    // Between the two totals, so that the supplementary notes are not read.
    const spending = after.filter((row) => row.line < investing.line && matches(row, 'capital'));
    if (spending.length > 1) problems.push('capital expenditure is on more than one line, and adding them up is not reading');
    if (spending.length === 0) problems.push('the cash flow statement has no line for property, plant and equipment');
    return { operating, closing, capital: spending.length === 1 ? spending[0]! : null, header };
  }
  problems.push(...(refused.size > 0 ? refused : ['no cash flow statement was found']));
  return null;
}

/**
 * The cash flow statement is the last of them, after the changes in equity, which
 * can run to pages. A five-year summary or the parent company's stands elsewhere.
 */
const BEFORE = 1200;
const AFTER = 250;

const dayBefore = (date: string): string => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const nextDay = (date: string): string => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Reads one annual report. `lines` is its text, line by line. */
export function readStatements(lines: readonly string[]): StatementReading {
  const text = lines.join('\n');
  const problems: string[] = [];
  const figures: StatementFigure[] = [];

  const end = yearEnd(text);
  if (!end) return { figures, problems: ['the day its financial year ends is not given'] };
  const closes = (year: number): string =>
    // The last day of February is the day before the first of March.
    end.startsWith('02') ? dayBefore(`${year}-03-01`) : `${year}-${end}`;

  const rows = toRows(lines);
  const currency = reportCurrency(text);
  const cash = readCashFlow(rows, lines, currency, problems);
  if (!cash) return { figures, problems };

  const quoteOf = ({ line }: Row): string => {
    const own = lines[line]!.trim();
    const label = figuresOf(own)!.label.replace(NOTE_REFERENCE, '');
    return label === '' && line > 0 ? `${lines[line - 1]!.trim()}\n${own}` : own;
  };
  const add = (code: string, row: Row, header: Header, kind: 'flow' | 'balance', sign: (value: number) => number = (v) => v) => {
    for (const column of COLUMNS) {
      const year = header.years[column];
      const periodEnd = closes(year);
      figures.push({
        code,
        // The product of a decimal and a power of ten, without the float's tail.
        value: Number((sign(row.values[column]) * header.scale).toFixed(2)),
        currency: header.currency,
        ...(kind === 'flow' ? { periodStart: nextDay(closes(year - 1)), periodEnd } : { asOfDate: periodEnd }),
        line: row.line,
        quote: quoteOf(row),
      });
    }
  };

  add('operating_cash_flow', cash.operating, cash.header, 'flow');
  add('cash_and_equivalents', cash.closing, cash.header, 'balance');
  if (cash.capital) {
    // Chinese statements list outflows as positive amounts under their own
    // heading. Elsewhere an outflow is in brackets, and one that is not is a
    // receipt or a misreading.
    const listed = /\p{Script=Han}/u.test(cash.capital.label) && cash.capital.values.every((value) => value >= 0);
    if (listed || cash.capital.values.every((value) => value <= 0)) {
      add('capital_expenditure', cash.capital, cash.header, 'flow', (value) => Math.abs(value));
    } else problems.push('capital expenditure is not shown as money going out');
  }

  const beside = rows.filter(({ line }) => line >= cash.operating.line - BEFORE && line <= cash.operating.line + AFTER);
  /** The same columns as the cash flow statement, or the figure is from another table. */
  const headerOf = (row: Row): Header | null => {
    const header = headerAbove(lines, row.line, currency);
    return typeof header !== 'string' &&
      header.currency === cash.header.currency &&
      header.scale === cash.header.scale &&
      Math.max(...header.years) === Math.max(...cash.header.years)
      ? header
      : null;
  };

  readBalance(beside, headerOf, add, problems);
  readIncome(beside, rows, headerOf, add, problems);
  return { figures, problems };
}

type Add = (code: string, row: Row, header: Header, kind: 'flow' | 'balance') => void;

function readBalance(rows: readonly Row[], headerOf: (row: Row) => Header | null, add: Add, problems: string[]): void {
  for (const assets of rows.filter((row) => matches(row, 'assets'))) {
    const header = headerOf(assets);
    if (!header) continue;
    const near130 = rows.filter((row) => Math.abs(row.line - assets.line) <= 130);
    const after = near130.filter((row) => row.line > assets.line);
    const liabilities = after.find((row) => matches(row, 'liabilities'));
    const equity = after.find((row) => matches(row, 'equity'));
    if (liabilities && equity) {
      const used = [assets, liabilities, equity];
      if (!both(used, (c) => [liabilities.values[c] + equity.values[c], assets.values[c]])) continue;
      add('total_assets', assets, header, 'balance');
      add('total_liabilities', liabilities, header, 'balance');
      add('total_equity', equity, header, 'balance');
      return;
    }
    // Some list no total for liabilities. The two halves of the assets still add up.
    const before = near130.filter((row) => row.line < assets.line);
    const [current, other] = [before.find((row) => matches(row, 'currentAssets')), before.find((row) => matches(row, 'otherAssets'))];
    if (current && other && both([assets, current, other], (c) => [current.values[c] + other.values[c], assets.values[c]])) {
      add('total_assets', assets, header, 'balance');
      const again = equity && after.some((row) => row.line !== equity.line && matches(row, 'equity') && samePair(row, equity));
      if (equity && again) add('total_equity', equity, header, 'balance');
      problems.push('the balance sheet prints no total for liabilities');
      return;
    }
  }
  problems.push('no balance sheet that balances was found');
}

const samePair = (a: Row, b: Row): boolean => COLUMNS.every((column) => a.values[column] === b.values[column]);

function readIncome(
  beside: readonly Row[],
  all: readonly Row[],
  headerOf: (row: Row) => Header | null,
  add: Add,
  problems: string[],
): void {
  /** Two rows within the few below it that it adds up with, as a statement's own total does. */
  const addsUp = (row: Row, total?: Row) => {
    const below = beside.filter((other) => other.line > row.line && other.line <= row.line + 12).slice(0, 4);
    return below.some((part, at) =>
      (total ? [total] : below.slice(at + 1)).some((sum) => both([row, part, sum], (c) => [row.values[c] + part.values[c], sum.values[c]])),
    );
  };
  const repeated = (row: Row) => all.some((other) => other.line !== row.line && samePair(other, row));
  const confirmed = (row: Row) => row.values.some((value) => value !== 0) && (repeated(row) || addsUp(row));
  const find = (label: Label, from = 0, to = Infinity) =>
    beside.find((row) => row.line >= from && row.line <= to && matches(row, label) && headerOf(row) !== null);

  const profit = find('profit');
  // Attributable to the parent where the statement splits it, as for XBRL. The
  // split of the year's profit comes before that of its comprehensive income.
  const split = profit && find('attributed', profit.line, profit.line + 15);
  const earned = split ?? profit;
  // "Loss for the year 5,123": lost, or a bracket dropped on the way here.
  const unsigned =
    earned !== undefined && profit !== undefined && /^(?:total |net )?loss\b/i.test(profit.label) && earned.values.some((value) => value > 0);
  if (!earned) problems.push('no profit or loss for the year was found');
  else if (unsigned) problems.push('a loss is printed without a minus sign or brackets');
  else if (!confirmed(earned) && !(split && addsUp(split, profit))) problems.push('nothing else in the report confirms the profit or loss');
  else add('net_income', earned, headerOf(earned)!, 'flow');

  const revenue = profit && find('revenue', profit.line - 90, profit.line);
  if (!revenue) problems.push('no revenue line was found');
  else if (!confirmed(revenue)) problems.push('nothing else in the report confirms the revenue');
  else add('revenue', revenue, headerOf(revenue)!, 'flow');
}
