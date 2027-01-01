import { describe, expect, it } from 'vitest';
import { fiscalYears, latestBalance, type FigureCode, type FigureRow } from './overview-repository.ts';

const flow = (code: FigureCode, periodStart: string, periodEnd: string, value: number): FigureRow => ({
  code, periodStart, periodEnd, asOfDate: null, value, currency: 'USD', sourceDocumentVersionId: null,
});
const stock = (code: FigureCode, asOfDate: string, value: number): FigureRow => ({
  code, periodStart: null, periodEnd: null, asOfDate, value, currency: 'USD', sourceDocumentVersionId: null,
});

describe('fiscalYears', () => {
  it('keeps whole years, oldest first, with the balances of their last day', () => {
    const years = fiscalYears([
      flow('revenue', '2025-01-01', '2025-12-31', 30),
      flow('revenue', '2025-10-01', '2025-12-31', 9),
      flow('revenue', '2025-01-01', '2025-09-30', 21),
      flow('revenue', '2024-01-01', '2024-12-31', 20),
      flow('net_income', '2024-01-01', '2024-12-31', -5),
      stock('cash_and_equivalents', '2024-12-31', 7),
      stock('cash_and_equivalents', '2025-09-30', 8),
    ]);
    expect(years.map((year) => year.periodEnd)).toEqual(['2024-12-31', '2025-12-31']);
    expect(years[1]!.figures.revenue!.value).toBe(30);
    expect(years[0]!.figures.net_income!.value).toBe(-5);
    expect(years[0]!.figures.cash_and_equivalents!.value).toBe(7);
    expect(years[1]!.figures.cash_and_equivalents).toBeUndefined();
  });

  it('takes a 53 week year and drops a year that overlaps a later one', () => {
    const years = fiscalYears([
      flow('net_income', '2024-06-30', '2025-07-05', 1),
      flow('net_income', '2024-04-01', '2025-03-31', 2),
      flow('net_income', '2023-07-01', '2024-06-29', 3),
    ]);
    expect(years.map((year) => year.figures.net_income!.value)).toEqual([3, 1]);
  });

  it('shows at most the five newest years', () => {
    const rows = [2018, 2019, 2020, 2021, 2022, 2023].map((y) => flow('revenue', `${y}-01-01`, `${y}-12-31`, y));
    expect(fiscalYears(rows).map((year) => year.figures.revenue!.value)).toEqual([2019, 2020, 2021, 2022, 2023]);
  });
});

describe('latestBalance', () => {
  it('never mixes two dates', () => {
    const balance = latestBalance([
      stock('total_assets', '2025-12-31', 100),
      stock('total_debt', '2025-12-31', 40),
      stock('total_assets', '2026-03-31', 110),
      stock('cash_and_equivalents', '2026-03-31', 10),
    ]);
    expect(balance!.asOfDate).toBe('2026-03-31');
    expect(balance!.figures.total_debt).toBeUndefined();
    expect(latestBalance([stock('total_debt', '2025-12-31', 4)])).toBeNull();
  });
});
