import { describe, expect, it } from 'vitest';
import { factQuantities, quotedQuantities, statedQuantities, supports, toTonnes } from './quantity.ts';

const brief = (text: string) =>
  statedQuantities(text).map(({ value, kind, unit, direction }) => [value, kind, unit, direction]);

const holds = (statement: string, quote: string) =>
  statedQuantities(statement).every((stated) =>
    quotedQuantities(quote).some((cited) => supports(stated, cited) !== 'no'),
  );

describe('reading quantities', () => {
  it.each([
    ['a loss of $55.96 million', [[55_960_000, 'money', '$', 'negative']]],
    ['operating cash flow of -$22.4m', [[22_400_000, 'money', '$', 'negative']]],
    ['US$1.2 billion of debt', [[1_200_000_000, 'money', 'USD', 'unstated']]],
    ['CAD 5 million', [[5_000_000, 'money', 'CAD', 'unstated']]],
    ['$648.6-$657.0 million', [[648_600_000, 'money', '$', 'unstated'], [657_000_000, 'money', '$', 'unstated']]],
    ['between 10 and 20%', [[10, 'percent', null, 'unstated'], [20, 'percent', null, 'unstated']]],
    ['rose 25 basis points', [[0.25, 'percent', null, 'positive']]],
    ['trades at 3.2x sales', [[3.2, 'multiple', null, 'unstated']]],
    ['4 million clean tons', [[4_000_000, 'mass', 'ton', 'unstated']]],
    ['three customers (34%)', [[34, 'percent', null, 'unstated']]],
    ['2,024 tonnes', [[2024, 'mass', 't', 'unstated']]],
    ['revenue in 2024, 2023 and fiscal 2024-25', []],
    ['from 2024 to 5 million tons', [[5_000_000, 'mass', 'ton', 'unstated']]],
    ['on June 30, in Q3, per the 10-K', []],
    ['Kiln 2 is idle, Phase 3 is next, and Customer 1 left', []],
    ['the plant 5 million dollars over budget', [[5_000_000, 'money', '$', 'unstated']]],
    ['Stage 2 costs $30 million', [[30_000_000, 'money', '$', 'unstated']]],
    ['Customer 1 at 33%', [[33, 'percent', null, 'unstated']]],
  ])('%s', (text, expected) => {
    expect(brief(text)).toEqual(expected);
  });

  it('reads brackets round digits as an accountant does', () => {
    expect(quotedQuantities('Net loss $ (65,424)')[0]).toMatchObject({ value: 65424, direction: 'negative' });
    expect(quotedQuantities('sales ($65,424 thousand)')[0]).toMatchObject({ direction: 'unstated' });
  });
});

describe('comparing quantities', () => {
  it.each([
    ['Net loss was $5 million.', 'net loss increased to $5.0 million'],
    ['Net loss grew 12%.', 'net loss increased by 12%'],
    ['It has 3 mines and 1,200 employees.', 'three active mines and 1,200 employees'],
    ['Net debt is 1.5x EBITDA.', 'a net debt ratio of 1.5'],
    ['Output was 100 tonnes.', 'produced 220,462 pounds'],
    ['About $0.45 per pound.', 'a price of $0.45 per pound'],
  ])('%s <- %s', (statement, quote) => {
    expect(holds(statement, quote)).toBe(true);
  });

  it.each([
    ['Net income was $5 million.', 'a net loss of $5 million'],
    ['Produced 45 tons.', 'produced 45,455 tons'],
    ['It has 34 customers.', 'one customer was 34% of revenue'],
    ['Output was 100 tonnes.', 'produced 100 pounds'],
    ['Capacity is 4.04 million tons.', 'capacity is approximately four million tons'],
  ])('%s </- %s', (statement, quote) => {
    expect(holds(statement, quote)).toBe(false);
  });

  it('never converts a currency', () => {
    const [stated] = statedQuantities('Revenue was US$5 million');
    expect(supports(stated!, factQuantities('5000000', 'CAD', 'CAD')[0]!)).toBe('no');
    expect(supports(stated!, factQuantities('5000000', 'USD', 'USD')[0]!)).toBe('supported');
  });
});

describe('a row that can go either way', () => {
  const row = '$ million (Loss)/profit before tax (43.2) 104.0';
  it('takes its direction from the brackets, not from the last word of its label', () => {
    expect(holds('a pre-tax loss of $43.2 million', row)).toBe(true);
    expect(holds('a pre-tax loss of $43.2 million', 'profit/(loss) before tax, $ million (43.2)')).toBe(true);
    expect(holds('a pre-tax loss of $43.2 million', 'a profit of $43.2 million')).toBe(false);
  });
});

describe('toTonnes', () => {
  it('puts masses on one scale', () => {
    expect(toTonnes(1_000_000, 'kg')).toBe(1000);
    expect(toTonnes(2.5, 'kt')).toBe(2500);
    expect(toTonnes(1000, 'metric tons')).toBe(1000);
    expect(toTonnes(1000, 'short tons')).toBeCloseTo(907.18474, 6);
  });

  it('refuses a unit that could be two things, or none', () => {
    for (const unit of ['ton', 'Mt', 'units', '', null]) expect(toTonnes(1, unit)).toBeNull();
  });
});

it('does not excuse a thousandfold error against a stored figure', () => {
  const [stated] = statedQuantities('Revenue was $150,090 thousand.');
  const [stored] = factQuantities('150090', 'USD', 'USD');
  expect(supports(stated!, stored!)).toBe('no');
});

// Both from the USA Rare Earth run, where they made true claims unsupported.
describe('figures as a filing sets them out', () => {
  it('gives an amount the word that follows it, not the one before', () => {
    const statement = 'Gross result went from a $106 thousand profit in Q1 to a $1,583 thousand loss in Q2.';
    expect(statedQuantities(statement).map(({ direction }) => direction)).toEqual(['positive', 'negative']);
    const [, loss] = statedQuantities(statement);
    expect(supports(loss!, factQuantities('-1583000', 'USD', 'USD')[0]!)).toBe('supported');
    const [profit] = statedQuantities('It made a $1,583 thousand profit.');
    expect(supports(profit!, factQuantities('-1583000', 'USD', 'USD')[0]!)).toBe('no');
  });

  it('reads the cells of a table quoted with its header at the scale it gives', () => {
    const table = '(In thousands) United States $ 1,059 $ 3,761 Europe 1,804 10,305 Asia 139 455 Total revenue $ 3,002 $ 14,521';
    expect(
      holds('Of $14.5 million, $3.8 million came from the United States, $10.3 million from Europe and $0.5 million from Asia.', table),
    ).toBe(true);
    expect(holds('Revenue was $14.9 million.', table)).toBe(false);
    expect(holds('Revenue was $14.5 billion.', table)).toBe(false);
    expect(holds('Revenue was $14.5 million.', table.replace('(In thousands) ', ''))).toBe(false);
  });

  it('reads the headings an Australian report puts over its columns', () => {
    const row = 'Revenue 556,512 463,290';
    expect(holds('Revenue was A$556.5 million.', `2026 2025 $\u2019000 $\u2019000 ${row}`)).toBe(true);
    expect(holds('Revenue was A$556.5 billion.', `2026 2025 $'000 $'000 ${row}`)).toBe(false);
    expect(holds('Revenue was A$556.5 million.', 'A$ million 2026 2025 Revenue 556.5 463.3')).toBe(true);
    expect(holds('Revenue was A$556.5 million.', '$m $m Revenue 556.5 463.3')).toBe(true);
    expect(holds('It issued 0.673 million shares.', "of shares shares '000 A$ '000 performance rights 673")).toBe(true);
    const passage =
      'In A$m FY26 FY25\nTotal borrowings 119.7 151.3\nNumber\n(000\u2019s)\nShares on issue 30 June 2025 935,447\n' +
      'Issue of shares pursuant to equity raising 70,383\nShares on issue 30 June 2026 1,006,503';
    expect(holds('It issued 70.383 million shares and had 1,006.503 million.', passage)).toBe(true);
    expect(holds('Borrowings were A$119.7 million.', passage)).toBe(true);
    expect(holds('It issued 0.673 billion shares.', "of shares shares '000 A$ '000 performance rights 673")).toBe(false);
  });

  it.each([
    ['Revenue was RMB 14.991 billion.', '公司实现营业收入149.91亿元，同比增长31.83%', true],
    ['Net profit rose 304.94% to RMB 839.01 million.', '归属于上市公司股东的净利润8.3901 亿元，同比增长\n304.94%', true],
    ['It produced 32,000 tonnes.', '稀土氧化物产量3.2万吨', true],
    ['It produced 32 tonnes.', '稀土氧化物产量3.2万吨', false],
    ['The top 5 customers took 41.5% of sales.', '前五名客户销售额占年度销售总额41.5%', true],
    ['It has 12 subsidiaries.', '公司拥有十二家子公司', true],
    ['Revenue rose 3.2%.', '营业收入同比下降3.2%', false],
    ['It made a loss of RMB 2.1 million.', '净亏损210万元', true],
    ['Cash was $4.7 billion.', '货币资金47亿元', false],
    ['It owes RMB 12.35 million.', '单位：万元 币种：人民币\n合计 1,234.56', true],
    ['It made a profit of RMB 839,014,104.85.', '净利润（净亏损以“－”号填列） 839,014,104.85', true],
    ['A rise of 50 basis points would cost it.', '利率上升 50 个基点', true],
    ['It holds 23.06% of the market.', '市场占有率为 23. 06%', true],
    ['It sold RMB 48.33 億 of magnets.', '主营业务收入 4,832,872,247.45 元', true],
    ['They cost RMB 100 million and RMB 200 million.', '分别为1亿元，2亿元', true],
    ['The margin rose 6.57 percentage points.', '增加 6.57 个百分\n稀土产品 11.12 32.94 23.80\n点', true],
    ['The margin fell 12.09 percentage points.', '减少 12.09 个百\n813,947,245.71 2.80 17.71 34.43\n他 分点', true],
    ['The margin rose 2.19 percentage points.', '增加 2.19 个\n工业 33,087,212,435.11 13.84 36.35\n百分点', true],
    ['The margin fell 6.57 percentage points.', '增加 6.57 个百分\n稀土产品 11.12 32.94 23.80\n点', false],
    ['The margin rose 36 percentage points.', '期为 36 个\n月', false],
  ])('checks "%s" against a Chinese report', (statement, quote, held) => {
    expect(holds(statement, quote)).toBe(held);
  });
});
