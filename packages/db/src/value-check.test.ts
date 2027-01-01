import { describe, expect, it } from 'vitest';
import type { FiscalYearView } from './overview-repository.ts';
import { pastYears } from './value-check.ts';

const figure = (value: number, currency = 'AUD') => ({ value, currency, sourceDocumentVersionId: null });
const year = (y: number, came?: number, spent?: number, currency?: string): FiscalYearView => ({
  periodStart: `${y - 1}-07-01`,
  periodEnd: `${y}-06-30`,
  figures: {
    ...(came === undefined ? {} : { operating_cash_flow: figure(came, currency) }),
    ...(spent === undefined ? {} : { capital_expenditure: figure(spent, currency) }),
  },
});
const ends = (years: FiscalYearView[], last = '2026-06-30') => pastYears(years, last, 'AUD').year_ends;

describe('the years before a valuation', () => {
  it('pairs both figures of each year, oldest first', () => {
    expect(pastYears([year(2025, 104, 431), year(2026, 319, 178)], '2026-06-30', 'AUD')).toEqual({
      year_ends: ['2025-06-30', '2026-06-30'],
      yearly_operating_cash_flow: [104, 319],
      yearly_capital_expenditure: [431, 178],
    });
  });

  it('leaves out years after the one the valuation starts from', () => {
    expect(ends([year(2024, 1, 1), year(2025, 1, 1), year(2026, 1, 1)], '2025-06-30')).toEqual(['2024-06-30', '2025-06-30']);
  });

  it('stops at a gap, a missing figure or another currency', () => {
    const [a, b] = [year(2025, 1, 1), year(2026, 1, 1)];
    expect(ends([year(2023, 1, 1), a, b])).toHaveLength(2);
    expect(ends([year(2023, 1, 1), year(2024, 1), a, b])).toHaveLength(2);
    expect(ends([year(2024, 1, 1, 'USD'), a, b])).toHaveLength(2);
  });

  it('says nothing about a single year, or when the starting year itself is missing', () => {
    expect(ends([year(2026, 1, 1)])).toBeUndefined();
    expect(ends([year(2024, 1, 1), year(2025, 1, 1)])).toBeUndefined();
  });
});
