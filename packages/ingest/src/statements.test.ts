import { describe, expect, it } from 'vitest';
import { readStatements } from './statements.ts';

const ENGLISH = `Example Metals Limited annual report
For the year ended 30 June 2026
Consolidated Statement of Profit or Loss
For the year ended 30 June
In A$’000 Note 2026 2025
Revenue A.1 9,000 7,000
Cost of sales A.1 (6,000) (6,500)
Gross profit 3,000 500
Profit before income tax 2,500 (300)
Income tax (expense) A.4 (500) –
Profit / (loss) for the year 2,000 (300)
Consolidated Statement of Financial Position
as at 30 June
In A$’000 Note 2026 2025
Total current assets 4,000 3,000
Total non-current assets 16,000 15,000
Total assets 20,000 18,000
Liabilities
Total liabilities 5,000 5,500
Net assets 15,000 12,500
Consolidated Statement
of Cash Flows
In A$’000 Note 2026 2025
Cash flows from operating activities
Receipts from customers 8,800 7,100
Net cash from operating activities C.1 3,100 400
Cash flows from investing activities
Payments for property, plant (1,200) (2,500)
and equipment
Net cash used in investing activities (1,200) (2,500)
Cash flows from financing activities
Net cash provided by financing activities 500 –
Net increase / (decrease) in cash and cash equivalents 2,400 (2,100)
Cash and cash equivalents at the beginning of the year 1,000 3,150
Effect of exchange rate fluctuations on cash held 10 (50)
Cash and cash equivalents at the end of the year C.1 3,410 1,000
Notes
Reconciliation of the profit for the year
Profit / (loss) for the year 2,000 (300)`;

const CHINESE = `示例稀土股份有限公司
合并资产负债表
2025 年 12 月 31 日
单位：元 币种：人民币
项目 期末余额 期初余额
资产总计 900.50 800.00
负债合计 300.50 250.00
所有者权益（或股东权
600.00 550.00
益）合计
母公司资产负债表
2025 年 12 月 31 日
单位：元 币种：人民币
项目 期末余额 期初余额
资产总计 90.00 80.00
负债合计 30.00 25.00
所有者权益合计 60.00 55.00
合并利润表
单位：元 币种：人民币
项目 附注 2025 年度 2024 年度
一、营业总收入 七、61 700.00 650.00
其中：营业收入 七、61 700.00 650.00
五、净利润（净亏损以“－”号填列） 80.00 -20.00
1.归属于母公司股东的净利润（净
70.00 -25.00
亏损以“-”号填列）
2.少数股东损益 10.00 5.00
合并现金流量表
单位：元 币种：人民币
项目 附注 2025年度 2024年度
经营活动产生的现金流量净额 120.25 60.00
购建固定资产、无形资产和其他长期资
40.00 90.00
产支付的现金
投资活动产生的现金流量净额 -40.00 -90.00
筹资活动产生的现金流量净额 -10.00 20.00
四、汇率变动对现金及现金等价物的
-0.25 0.50
影响
加：期初现金及现金等价物余额 200.00 209.50
六、期末现金及现金等价物余
七.79 270.00 200.00
额`;

const read = (text: string) => readStatements(text.split('\n'));
const values = (text: string) =>
  Object.fromEntries(
    read(text).figures.map((f) => [`${f.code} ${(f.periodEnd ?? f.asOfDate)!.slice(0, 4)}`, f.value]),
  );

describe('annual statements', () => {
  it('reads both years, scaled to whole currency, with their period', () => {
    expect(values(ENGLISH)).toEqual({
      'operating_cash_flow 2026': 3_100_000,
      'operating_cash_flow 2025': 400_000,
      'capital_expenditure 2026': 1_200_000,
      'capital_expenditure 2025': 2_500_000,
      'cash_and_equivalents 2026': 3_410_000,
      'cash_and_equivalents 2025': 1_000_000,
      'total_assets 2026': 20_000_000,
      'total_assets 2025': 18_000_000,
      'total_liabilities 2026': 5_000_000,
      'total_liabilities 2025': 5_500_000,
      'total_equity 2026': 15_000_000,
      'total_equity 2025': 12_500_000,
      'net_income 2026': 2_000_000,
      'net_income 2025': -300_000,
      'revenue 2026': 9_000_000,
      'revenue 2025': 7_000_000,
    });
    const { figures, problems } = read(ENGLISH);
    expect(problems).toEqual([]);
    expect(figures[0]).toMatchObject({
      currency: 'AUD',
      periodStart: '2025-07-01',
      periodEnd: '2026-06-30',
      quote: 'Net cash from operating activities C.1 3,100 400',
    });
    expect(figures.find((f) => f.code === 'total_assets')).toMatchObject({ asOfDate: '2026-06-30' });
  });

  it('reads a Chinese report, wrapped labels included, and not the parent company', () => {
    expect(values(CHINESE)).toMatchObject({
      'operating_cash_flow 2025': 120.25,
      'capital_expenditure 2025': 40,
      'capital_expenditure 2024': 90,
      'cash_and_equivalents 2025': 270,
      'total_assets 2025': 900.5,
      'total_equity 2025': 600,
      'net_income 2025': 70,
      'net_income 2024': -25,
      'revenue 2024': 650,
    });
    const capital = read(CHINESE).figures.find((f) => f.code === 'capital_expenditure')!;
    expect(capital).toMatchObject({ currency: 'CNY', periodStart: '2025-01-01', periodEnd: '2025-12-31' });
    expect(capital.quote).toBe('购建固定资产、无形资产和其他长期资\n40.00 90.00');
  });

  it('follows the header when the earlier year stands first', () => {
    const swapped = ENGLISH.replaceAll('2026 2025', '2025 2026');
    expect(values(swapped)).toMatchObject({ 'operating_cash_flow 2025': 3_100_000, 'operating_cash_flow 2026': 400_000 });
  });

  it.each([
    ['a cash flow statement that does not add up', ENGLISH.replace('C.1 3,100 400', 'C.1 3,700 400'), /does not add up/],
    ['a statement with no unit', ENGLISH.replaceAll('In A$’000 Note', 'Note'), /no unit/],
    ['a report with no cash flow statement', ENGLISH.slice(0, ENGLISH.indexOf('of Cash Flows')), /no cash flow statement/],
  ])('takes nothing from %s', (_, text, problem) => {
    const { figures, problems } = read(text);
    expect(figures).toEqual([]);
    expect(problems.join()).toMatch(problem);
  });

  it.each([
    ['the balance sheet', 'Total liabilities 5,000', 'Total liabilities 5,900', 'total_assets', /balance/],
    ['the revenue', 'Gross profit 3,000', 'Gross profit 3,900', 'revenue', /confirms the revenue/],
    ['capital expenditure', '(1,200) (2,500)\nand', '1,200 (2,500)\nand', 'capital_expenditure', /going out/],
  ])('leaves out %s when it does not check, and keeps the rest', (_, from, to, code, problem) => {
    const { figures, problems } = read(ENGLISH.replace(from, to));
    expect(figures.map((f) => f.code)).not.toContain(code);
    expect(figures.map((f) => f.code)).toContain('operating_cash_flow');
    expect(problems.join()).toMatch(problem);
  });

  it('reads a statement in whole dollars, with its losses split and its sections in another order', () => {
    const text = `Presented in Canadian dollars. Years ended December 31, 2025 and 2024
Consolidated Statements of Loss Expressed in Canadian dollars
For the years ended December 31
2025 2024
$ $
Interest expense (note 11 and 12) (90) (70)
Loss before tax (1,090) (870)
Loss after tax (1,090) (870)
Loss attributable to
Common shareholders (1,000) (900)
Non-controlling interest 8 (90) 30
Consolidated Statements of Cash Flows Expressed in Canadian dollars
2025 2024
$ $
Cash flows used in operating activities (1,200) (800)
Cash flows from financing activities 5,000 1,000
Purchase of plant and equipment (note 6) (600) (150)
Cash flows used in investing activities (600) (150)
Foreign exchange impact on cash (6) 1
CASH, beginning of year 151 100
Cash reclassified to assets held for sale (note 5) — (30)
CASH, end of year 3,345 121`;
    expect(values(text)).toMatchObject({
      'operating_cash_flow 2025': -1200,
      'capital_expenditure 2025': 600,
      'cash_and_equivalents 2025': 3345,
      'net_income 2025': -1000,
      'net_income 2024': -900,
    });
    expect(read(text).figures[0]!.currency).toBe('CAD');
  });

  it('adds up no second line of capital expenditure', () => {
    const two = ENGLISH.replace('and equipment\nNet', 'and equipment\nPurchase of property, plant and equipment (1) (1)\nNet');
    expect(read(two).problems.join()).toMatch(/more than one line/);
  });
});
