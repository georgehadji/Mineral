/**
 * A quantity as written: what it is worth, how precisely it was said, and what
 * it is a quantity of.
 *
 * Statements, quotes and stored facts are all read into this one shape, so the
 * number check compares meanings rather than strings. Comparing strings let
 * "4 tons" rest on "45,455 metric tons", because one begins with the other.
 */

export type QuantityKind = 'money' | 'percent' | 'mass' | 'multiple' | 'count' | 'unknown';

export interface Quantity {
  /** At full scale and never negative: 55,960,000 for "$55.96 million". */
  value: number;
  /** Half a unit in the last digit written: how far off it may be and be right. */
  tolerance: number;
  kind: QuantityKind;
  /** Currency code or mass unit. A bare "$" stays "$": it does not say whose. */
  unit: string | null;
  direction: 'positive' | 'negative' | 'unstated';
  /** Written with no scale word and no unit, as a cell of a table is. */
  bare: boolean;
  /** Its scale is known: a word such as "million" says it, or it is stored in full. */
  scaled: boolean;
  /** Four digits that read as a year. Statements date themselves this way. */
  year: boolean;
  raw: string;
}

// --- text -------------------------------------------------------------------

/**
 * Typography, folded to its plain form.
 *
 * A filing is typeset: it writes curly quotes, en dashes and non-breaking
 * spaces. A model copying a sentence out of one faithfully returns the plain
 * glyphs, because that is what its tokeniser produced. Comparing character for
 * character then calls a correct quote a fabrication, which is the worst
 * direction for this check to fail in: it teaches whoever reads the error that
 * the gate cries wolf.
 *
 * This is not a licence to paraphrase. Every letter, digit, word and word
 * boundary still has to match. What is folded is only the glyph a typesetter
 * chose for a quote, a dash or a space.
 */
const TYPOGRAPHY: readonly (readonly [RegExp, string])[] = [
  [/[\u2018\u2019\u201a\u201b\u2032]/g, "'"],
  [/[\u201c\u201d\u201e\u201f\u2033]/g, '"'],
  [/[\u2010-\u2015\u2212]/g, '-'],
  [/\u2026/g, '...'],
  [/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' '],
  [/\u3002/g, '.'],
  // Zero-width joiners, soft hyphens and byte-order marks survive HTML
  // extraction and are invisible in an error message, which makes them the
  // worst possible reason for a citation to be rejected.
  [/[\u00ad\u200b-\u200d\u2060\ufeff]/g, ''],
];

export const fold = (text: string): string =>
  TYPOGRAPHY.reduce((out, [pattern, plain]) => out.replace(pattern, plain), text)
    // The full-width letters, digits and marks of Chinese typesetting.
    .replace(/[\uff01-\uff5e]/g, (wide) => String.fromCharCode(wide.charCodeAt(0) - 0xfee0));

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|' +
  'sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';

/**
 * Digits that name something rather than count it: the day in "June 30", an
 * ISO date, the 3 in "Q3", the 10 in "10-K", the 25 in "2024-25". A statement
 * dates itself and names its source this way all the time and the quote it
 * cites almost never repeats either, so counting them as metrics failed the
 * Ramaco run on "the six months to June 30" and "the 10-K states".
 */
// ponytail: a number glued to a month ("in May 5 million tons") is read as a
// day and skipped rather than checked; tighten if that ever hides a figure.
const NOT_QUANTITIES: readonly RegExp[] = [
  new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi'),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\b`, 'gi'),
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /(?<=\b(?:19|20)\d{2})[-/]\d{2}\b/g,
  /\b[QH][1-4]\b/g,
  /\b(?:10-[KQ]|8-K|6-K|20-F|40-F|[SF]-[134])\b/gi,
  // "Kiln 2", "Phase 3", "Customer 1": a name, unless a scale or a unit follows.
  /\b(?:kiln|phase|stage|unit|train|line|plant|mine|pit|block|zone|area|shaft|furnace|reactor|module|tier|level|step|note|item|customer)\s+\d{1,2}\b(?![.,]\d|\s*(?:-|to\b)?\s*\d|\s*(?:%|per\s?cent|thousand|million|billion|mn|bn|[mkt]\b|kg|tonnes?|(?:metric|short)?\s*tons?))/gi,
];

const UNIT_WORDS = (
  'zero one two three four five six seven eight nine ten eleven twelve thirteen ' +
  'fourteen fifteen sixteen seventeen eighteen nineteen twenty'
).split(' ');
const TENS_WORDS = ['thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const NUMBER_WORDS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(UNIT_WORDS.map((word, n) => [word, String(n)])),
  ...Object.fromEntries(TENS_WORDS.map((word, i) => [word, String(30 + 10 * i)])),
};

/**
 * A filing spells small numbers out -- "approximately four million clean
 * tons" -- and a statement copying the fact writes the digit. Read on the
 * evidence side only, so it can let a spelled-out number through and never
 * invent one in a statement.
 */
const withDigits = (text: string): string =>
  text
    .replace(/\b[a-z]+\b/gi, (word) => NUMBER_WORDS[word.toLowerCase()] ?? word)
    // "前五名客户", "三家子公司": spelled out before the word that counts them.
    .replace(/([一二两三四五六七八九]?)(十?)([一二三四五六七八九]?)(?=[大家名个座条项人位倍年])/g, (word, tens, ten, ones) => {
      if (word === '') return word;
      const digit = (character: string) => (character === '两' ? 2 : '一二三四五六七八九'.indexOf(character) + 1);
      if (ten) return String((tens ? digit(tens) : 1) * 10 + digit(ones));
      // Two digits with no ten between them are no number written this way.
      return tens && ones ? word : String(digit(tens || ones));
    });

/** A full-width comma parts two figures, and a plain one sits inside them. */
const plainly = (text: string): string =>
  fold(text.replace(/\uff0c/g, ', '))
    .replace(/億/g, '亿')
    .replace(/萬/g, '万')
    // "23. 06%": a PDF leaves a gap after the point of some figures.
    .replace(/(?<=\d)\. (?=\d+\s?%)/g, '.');

// --- the grammar ------------------------------------------------------------

const SCALES: Readonly<Record<string, number>> = {
  thousand: 1e3,
  k: 1e3,
  million: 1e6,
  mn: 1e6,
  m: 1e6,
  billion: 1e9,
  bn: 1e9,
  trillion: 1e12,
  千: 1e3,
  万: 1e4,
  百万: 1e6,
  千万: 1e7,
  亿: 1e8,
  万亿: 1e12,
};

const CURRENCIES: Readonly<Record<string, string>> = {
  us$: 'USD', usd: 'USD', 'u.s. dollars': 'USD',
  c$: 'CAD', ca$: 'CAD', cad: 'CAD',
  a$: 'AUD', au$: 'AUD', aud: 'AUD',
  '\u20ac': 'EUR', eur: 'EUR', euros: 'EUR',
  '\u00a3': 'GBP', gbp: 'GBP',
  '\u00a5': 'CNY', rmb: 'CNY', cny: 'CNY', yuan: 'CNY',
  jpy: 'JPY', yen: 'JPY',
  hk$: 'HKD', hkd: 'HKD', 港元: 'HKD', 港币: 'HKD',
  美元: 'USD', 澳元: 'AUD', 欧元: 'EUR', 日元: 'JPY', 人民币: 'CNY', 元: 'CNY',
  $: '$', dollars: '$',
};
const DOLLARS = new Set(['USD', 'CAD', 'AUD', 'HKD']);

/** Kilograms in one of each. "ton" alone does not say which ton it is. */
const MASS_KG: Readonly<Record<string, number>> = { t: 1000, kg: 1, lb: 0.45359237, st: 907.18474 };

const UNITS: readonly (readonly [RegExp, QuantityKind, string | null])[] = [
  [/^(?:%|percent(?:age points?)?|per cent|pp|个百分点)$/, 'percent', null],
  [/^(?:bps?|basis points?|个?基点)$/, 'percent', 'bp'],
  [/^(?:x|times|倍)$/, 'multiple', null],
  [/(?:metric tons?|metric tonnes?|tonnes?|mt|^t|吨)$/, 'mass', 't'],
  [/short tons?$/, 'mass', 'st'],
  [/tons?$/, 'mass', 'ton'],
  [/(?:kg|kilograms?|公斤|千克)$/, 'mass', 'kg'],
  [/(?:lbs?|pounds?)$/, 'mass', 'lb'],
];

const NUMBER = '\\d[\\d,]*(?:\\.\\d+)?';
const CURRENCY = 'US\\$|HK\\$|CA\\$|AU\\$|C\\$|A\\$|\\$|\u20ac|\u00a3|\u00a5|USD|CAD|AUD|EUR|GBP|RMB|CNY|JPY|HKD|人民币';
const MASS = '(?:(?:clean|dry|wet|gross|net|long)\\s+)*(?:metric\\s+tons?|metric\\s+tonnes?|short\\s+tons?|tonnes?|tons?|mt|t|kg|kilograms?|lbs?|pounds?)\\b';
// Nouns that can only be counted. Anything else after a number is unknown.
const COUNTED =
  '(?:(?:full-time|active|new|major|largest|key|other)\\s+)*(?:people|persons?|employees|workers|customers|suppliers|shareholders|shares|mines|facilities|plants|sites|projects|countries|wells|drill\\s+holes)\\b';
const UNIT =
  `%|percent(?:age\\s+points?)?\\b|per\\s+cent\\b|pp\\b|bps?\\b|basis\\s+points?\\b|times\\b|` +
  `(?:U\\.S\\.\\s+dollars|dollars|euros|yuan|yen|USD|CAD|AUD|EUR|GBP|RMB|CNY|JPY|HKD)\\b|${MASS}|${COUNTED}|` +
  '个百分点|个?基点|倍|美元|港元|港币|澳元|欧元|日元|元|公吨|吨|公斤|千克|[大家名个座条项人位股户]';

const QUANTITY = new RegExp(
  `(?<sign>(?<![\\w.)%])-\\s?)?(?<open>\\()?` +
    `(?<currency>(?<![A-Za-z])(?:${CURRENCY}))?\\s?(?<inner>[-(])?` +
    `(?<![A-Za-z\\d.,])(?<low>${NUMBER})` +
    // "$648.6-$657.0 million": the lower end has no scale or unit of its own.
    `(?:\\s*(?:-|~|to|and|至)\\s*(?:${CURRENCY})?\\s?(?<high>${NUMBER}))?` +
    `(?:\\s*(?<scale>(?:thousand|million|billion|trillion|mn|bn|m|k)\\b|万亿|千万|百万|亿|万|千(?!克)))?` +
    `(?:(?<x>x)\\b|\\s*-?(?<unit>${UNIT}))?(?<close>\\))?`,
  'gi',
);

const LOSS = /\b(?:loss(?:es)?|deficit|outflows?|negative)\b|亏损|流出/gi;
const PROFIT = /\b(?:profits?|net income|operating income|surplus|inflows?|gains?)\b|利润|盈利|流入/gi;
const FALL = /\b(?:fell|falls?|fallen|decreas\w+|declin\w+|dropp?(?:ed|s)?|down|lower|reduc\w+|shrank|contract(?:ed|ion))\b|下降|减少|下跌|下滑|降低/gi;
const RISE = /\b(?:rose|rises?|risen|increas\w+|grew|grow(?:s|n|th)|gain(?:ed|s)?|up|higher|climb\w+|expand\w+|expansion)\b|增长|增加|上升|上涨|提高/gi;

const lastMatch = (text: string, pattern: RegExp): number =>
  [...text.matchAll(pattern)].at(-1)?.index ?? -1;

/** "(Loss)/profit before tax": the row can go either way, and its brackets say which. */
const EITHER_WAY =
  /\(?\b(?:loss(?:es)?|deficit|outflows?)\)?\s*\/\s*\(?(?:profits?|income|surplus|inflows?|gains?)\b\)?|\(?\b(?:profits?|income|surplus|inflows?|gains?)\)?\s*\/\s*\(?(?:loss(?:es)?|deficit|outflows?)\b\)?|\(\s*(?:净?亏损|损失|减少)[^)]{0,6}以[^)]{0,6}填列\s*\)/gi;

/** "$1,583 thousand loss": the amount's own word, which outranks any before it. */
const OWN_WORD = /^\s+(?:(?:net|gross|operating)\s+)?(?:(loss|deficit|outflow)|(profit|surplus|inflow|gain))\b/i;

/**
 * Which way a number points, when the words say so. An amount is a loss or a
 * profit; a percentage is a fall or a rise. Only the words since the previous
 * number count, and the nearest wins.
 */
function direction(kind: QuantityKind, before: string, after: string): Quantity['direction'] {
  const [down, up] = kind === 'percent' ? [FALL, RISE] : [LOSS, PROFIT];
  let minus = lastMatch(before, down);
  let plus = lastMatch(before, up);
  if (minus === -1 && plus === -1 && kind === 'percent') {
    // "a 34% decrease": only the word straight after it.
    const next = /^\s+(?:\w+\s+)?/.exec(after) ? after.trimStart().split(/[\s,.;]+/, 1)[0]! : '';
    minus = lastMatch(next, down);
    plus = lastMatch(next, up);
  }
  if (minus === plus) return 'unstated';
  return minus > plus ? 'negative' : 'positive';
}

const looksLikeAYear = (raw: string): boolean => /^(?:19\d\d|20\d\d|2100)$/.test(raw);

function read(text: string): Quantity[] {
  const found: Quantity[] = [];
  let end = 0;
  for (const match of text.matchAll(QUANTITY)) {
    const g = match.groups!;
    const scale = g.scale ? SCALES[g.scale.toLowerCase()]! : 1;
    const word = g.unit?.toLowerCase().replace(/\s+/g, ' ');
    const code = CURRENCIES[g.currency?.toLowerCase() ?? ''] ?? CURRENCIES[word ?? ''];
    const known = word === undefined ? undefined : UNITS.find(([pattern]) => pattern.test(word));

    let kind: QuantityKind = 'unknown';
    let unit: string | null = null;
    if (code) [kind, unit] = ['money', code];
    else if (g.x) kind = 'multiple';
    else if (known) [, kind, unit] = known;
    else if (word) kind = 'count';

    const start = match.index;
    const stop = start + match[0].length;
    const before = text.slice(Math.max(end, start - 80), start).replace(EITHER_WAY, ' ');
    const after = text.slice(stop, stop + 30);
    // Only an amount says which way it points straight after itself. "from a $106
    // thousand profit to a $1,583 thousand loss": the profit is the first one's.
    const own = kind === 'money' ? OWN_WORD.exec(after) : null;
    // Brackets straight round the digits are an accountant's minus sign. Round
    // the whole amount, or a percentage, they are only brackets.
    const bracketed =
      (g.open || g.inner === '(') && g.close && !g.scale && !g.unit && !g.high && /,/.test(g.low!);
    const signed = Boolean(g.sign) || g.inner === '-' || Boolean(bracketed);
    const factor = unit === 'bp' ? scale / 100 : scale;

    for (const raw of [g.low, g.high]) {
      if (raw === undefined) continue;
      const digits = raw.replace(/,+$/, '');
      const year =
        looksLikeAYear(digits) && !g.scale && !g.currency && (kind === 'unknown' || kind === 'count');
      // "from 2024 to 5 million": the year is no part of the range.
      const apart = raw === g.low && g.high !== undefined && looksLikeAYear(digits) && !g.currency;
      found.push({
        value: Number(digits.replace(/,/g, '')) * (apart ? 1 : factor),
        tolerance: ((apart ? 1 : factor) * 0.5) / 10 ** (digits.split('.')[1]?.length ?? 0),
        kind: apart ? 'unknown' : kind,
        unit: apart || unit === 'bp' ? null : unit,
        direction: signed || own?.[1] ? 'negative' : own ? 'positive' : direction(kind, before, after),
        bare: !g.scale && kind === 'unknown',
        scaled: g.scale !== undefined,
        year: year || apart,
        raw: digits,
      });
    }
    end = stop + (own?.[0].length ?? 0);
  }
  return found;
}

/** What a statement asserts, less its years and the digits that name things. */
export function statedQuantities(statement: string): Quantity[] {
  const plain = NOT_QUANTITIES.reduce((out, pattern) => out.replace(pattern, ' '), plainly(statement));
  return read(plain).filter((quantity) => !quantity.year);
}

/**
 * "(In thousands)", "in millions, except per share data", and the headings of a
 * report from outside the US: "$'000", "A$ million", "US$m", "'000", "(000's)", "单位：万元".
 */
const TABLE_SCALE = /\bin\s+(thousands|millions|billions)\b|\$\s?(?:('000)s?|(million|m))\b|(?<![\w$])(?:'(?=000)|(?=000'))(000)'?s?\b|(?:单位\s*:\s*|\(\s*)(?:人民币)?(千|万|百万|亿)元/gi;

/**
 * "增加 6.57 个百分", the row's other cells, then "点": a narrow column of a
 * report breaks the unit over two lines. Only percentage points start "个百", so
 * that much says it. "个" alone counts anything, so there the rest must follow.
 */
const BROKEN_POINTS = /(?<=\d\s*)个(?:百分?(?=\s|$)|(?=\s[^个]{1,80}?\s百分点(?:\s|$)))/g;

/** Everything a quote could be cited for, spelled-out numbers included. */
export function quotedQuantities(quote: string): Quantity[] {
  // A figure that ends a line is not counted in the word that opens the next:
  // "70,383", then "Shares on issue".
  const text = withDigits(
    plainly(quote)
      .replace(BROKEN_POINTS, '个百分点')
      .replace(/(?<=\d)[ \t]*\n(?=[A-Z])/g, ' ; '),
  );
  const headers = [...text.matchAll(TABLE_SCALE)];
  // What follows a header, up to the next one, is a cell of its table, or may
  // be: a per-share row is not in thousands. So each figure is offered both ways.
  const cells = headers.flatMap((header, at) => cellsUnder(header, text.slice(0, headers[at + 1]?.index)));
  return [...read(text), ...cells];
}

function cellsUnder(header: RegExpMatchArray, text: string): Quantity[] {
  const factor = (header[2] ?? header[4]) ? SCALES.thousand! : SCALES[(header[1] ?? header[3] ?? header[5]!).toLowerCase().replace(/s$/, '')]!;
  return read(text.slice(header.index! + header[0].length))
    .filter((cell) => !cell.scaled && !cell.year && (cell.bare || cell.kind === 'money'))
    .map((cell) => ({
      ...cell,
      value: cell.value * factor,
      tolerance: cell.tolerance * factor,
      bare: false,
      scaled: true,
    }));
}

/** A stored value, whose unit is a column rather than a word beside it. */
export function factQuantities(value: string, unit: string | null, currency: string | null): Quantity[] {
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return quotedQuantities(value);
  const number = Number(value);
  const name = unit?.toLowerCase() ?? null;
  const known: readonly [QuantityKind, string | null, number] =
    name === 'ratio' || name === 'pure' || name === '%'
      ? ['percent', null, name === '%' ? 1 : 100]
      : name === 'x'
        ? ['multiple', null, 1]
        : name !== null && name in MASS_KG
          ? ['mass', name, 1]
          : currency || (name !== null && CURRENCIES[name])
            ? ['money', currency ?? CURRENCIES[name!]!, 1]
            : name === 'shares'
              ? ['count', null, 1]
              : ['unknown', null, 1];
  return [
    {
      value: Math.abs(number) * known[2],
      tolerance: 0,
      kind: known[0],
      unit: known[1],
      direction: number < 0 ? 'negative' : 'unstated',
      bare: false,
      // A stored value is written out in full, so its scale is never in doubt.
      scaled: true,
      year: false,
      raw: value,
    },
  ];
}

// --- the comparison ---------------------------------------------------------

const near = (a: number, b: number, tolerance: number): boolean =>
  Math.abs(a - b) <= tolerance + 1e-9 * Math.max(Math.abs(a), Math.abs(b));

const sameKind = (a: Quantity, b: Quantity): boolean =>
  a.kind === 'unknown' || b.kind === 'unknown' || a.kind === b.kind;

function sameCurrency(a: string | null, b: string | null): boolean {
  if (a === b || a === null || b === null) return true;
  return (a === '$' && DOLLARS.has(b)) || (b === '$' && DOLLARS.has(a));
}

/** The evidence's value in the unit the statement used, as it might be read. */
function readings(stated: Quantity, evidence: Quantity): number[] {
  const { value } = evidence;
  if (stated.kind === 'mass' && evidence.kind === 'mass' && stated.unit !== evidence.unit) {
    const kg = (unit: string | null) => (unit === 'ton' ? [MASS_KG.t!, MASS_KG.st!] : [MASS_KG[unit!]!]);
    // "tons" against metric or short tons is the same number, not a conversion.
    if ([stated.unit, evidence.unit].includes('ton') && ![stated.unit, evidence.unit].some((u) => u === 'kg' || u === 'lb')) {
      return [value];
    }
    return kg(evidence.unit).flatMap((from) => kg(stated.unit).map((to) => (value * from) / to));
  }
  // A ratio and its percentage are one number: 0.541 is 54.1%.
  if (stated.kind === 'percent' && evidence.kind === 'unknown') return [value, value * 100];
  if (stated.kind === 'unknown' && evidence.kind === 'percent') return [value, value / 100];
  return [value];
}

/**
 * Four significant digits. "34" turns up in most passages by accident;
 * 1,012,793 does not, so finding it says where the figure came from.
 */
export const isDistinctive = (quantity: Quantity): boolean =>
  quantity.raw.replace(/[,.]/g, '').replace(/^0+|0+$/g, '').length >= 4;

export type Support = 'supported' | 'unit_unshown' | 'no';

/**
 * Whether evidence bears a stated quantity out. `unit_unshown` is a match the
 * evidence cannot fully vouch for: the digits are there, in a table cell or a
 * clipped quote that does not show their scale or unit.
 */
export function supports(stated: Quantity, evidence: Quantity): Support {
  if (!sameKind(stated, evidence)) return 'no';
  if (stated.kind === 'money' && evidence.kind === 'money' && !sameCurrency(stated.unit, evidence.unit)) return 'no';
  // Only opposite words conflict. A positive figure under "a loss of" may be a
  // loss recorded as one, so an unstated direction settles nothing.
  if (
    stated.direction !== evidence.direction &&
    stated.direction !== 'unstated' &&
    evidence.direction !== 'unstated'
  ) {
    return 'no';
  }
  const matches = readings(stated, evidence).some((value) => near(value, stated.value, stated.tolerance));
  const unshown = evidence.bare && stated.kind !== 'unknown';
  if (matches) return unshown ? 'unit_unshown' : 'supported';
  // "161.0" in a table headed "in millions", stated as "$161 million". The first
  // row of such a table carries a "$" as well, "$ 150,090", and says no more
  // about its scale; but "$150" is also just a fee, so there the digits have to
  // be ones that do not turn up twice by accident.
  const unscaled = evidence.bare || (stated.scaled && !evidence.scaled && evidence.kind === 'money' && isDistinctive(evidence));
  if (unscaled && !stated.bare && near(evidence.value, Number(stated.raw.replace(/,/g, '')), 0)) {
    return 'unit_unshown';
  }
  return 'no';
}

/** Names a mass unit goes by in a filing, in kilograms. */
const MASS_NAMES: readonly (readonly [RegExp, number])[] = [
  [/^(?:t|mt|tonnes?|metric tons?|metric tonnes?)$/, MASS_KG.t!],
  [/^(?:kt|kilotonnes?|thousand tonnes)$/, 1000 * MASS_KG.t!],
  [/^(?:kg|kilograms?)$/, MASS_KG.kg!],
  [/^(?:lbs?|pounds?)$/, MASS_KG.lb!],
  [/^(?:st|short tons?)$/, MASS_KG.st!],
];

/**
 * A mass in tonnes, or null for a unit this does not know. A bare "ton" is one
 * of those: it is 907 kg in one filing and 1,000 kg in the next. So is "Mt",
 * which is a million tonnes to a geologist and one to a shipping clerk.
 */
export function toTonnes(quantity: number, unit: string | null): number | null {
  const name = unit?.trim().replace(/\s+/g, ' ') ?? '';
  if (name === 'Mt') return null;
  const found = MASS_NAMES.find(([pattern]) => pattern.test(name.toLowerCase()));
  // Divided last, so that a million kilograms is exactly a thousand tonnes.
  return found ? (quantity * found[1]) / MASS_KG.t! : null;
}
