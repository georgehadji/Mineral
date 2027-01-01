import { describe, expect, it } from 'vitest';
import type { FigureCode, FiscalYearView } from '@mineral/db';
import { cash, fourQuestions, headline, livesOnOutsideMoney, priceAgainstValue, startingYear, trustOf, yearLabel, yearPhrase } from './plain';

const figure = (value: number) => ({ value, currency: 'USD', sourceDocumentVersionId: null });
const figures = (values: Partial<Record<FigureCode, number>>) =>
  Object.fromEntries(Object.entries(values).map(([code, value]) => [code, figure(value)]));
const year = (y: number, values: Partial<Record<FigureCode, number>>): FiscalYearView => ({
  periodStart: `${y}-01-01`,
  periodEnd: `${y}-12-31`,
  figures: figures(values),
});
const balance = (values: Partial<Record<FigureCode, number>>) => ({ asOfDate: '2026-03-31', figures: figures(values) });

describe('plain words', () => {
  it('writes money and years the way people say them', () => {
    expect(cash(224_440_000, 'USD', 'en')).toBe('$224M');
    expect(cash(-5_000, 'USD', 'en')).toBe('-$5K');
    expect(cash(1_234_000, 'CAD', 'en')).toBe('1.23M CAD');
    expect(yearLabel('2025-12-31', 'en')).toBe('2025');
    expect(yearPhrase('2025-06-30', 'en')).toBe('the year to Jun 2025');
  });

  it('says where a price sits against the estimates, and claims a margin of safety only below the lowest', () => {
    const at = (toLow: number | null, toMiddle: number | null, toHigh: number | null) =>
      priceAgainstValue({
        price: 1, priceDate: '2026-12-24', source: 'https://example.com', wholeBusiness: 1, countsMinority: false, impliedGrowth: null,
        toLow, toMiddle, toHigh, marginOfSafety: toLow === null ? null : 1 - toLow,
      }, 'en');
    expect(at(0.7, 0.4, 0.2)).toMatchObject({ tone: 'good', answer: 'Below every estimate' });
    expect(at(0.7, 0.4, 0.2)!.detail).toContain('30% under');
    expect(at(1, 0.6, 0.3)!.answer).toBe('In the lower part of the range');
    expect(at(2, 1.2, 0.8)!.answer).toBe('In the upper part of the range');
    expect(at(12.8, 5.7, 2.4)).toMatchObject({ tone: 'bad', answer: 'Above every estimate' });
    expect(at(12.8, 5.7, 2.4)!.detail).toContain('2.4 times the highest');
    expect(at(null, 1.5, null)!.answer).toBe('Above the estimate');
    expect(at(null, null, null)).toBeNull();
  });

  it('says whether the year an estimate starts from was typical', () => {
    const over = (...values: number[]) =>
      startingYear(
        {
          years: values.map((value, i) => ({ periodEnd: `${2020 + i}-12-31`, value })),
          start: values.at(-1)!,
          average: values.reduce((sum, value) => sum + value, 0) / values.length,
        },
        'AUD',
        'en',
      );
    expect(over(-300e6, 100e6).title).toBe('The starting year was above average');
    expect(over(-300e6, 100e6).detail).toMatch(/fell short by 100M AUD.* no estimate at all\. With only 2 years/);
    expect(over(300e6, 100e6).detail).toMatch(/had 200M AUD.* left over.* would be higher/);
    expect(over(1e6, 1e6, 1e6, 1e6, 6e6).detail).toMatch(/would be lower\.$/);
  });

  it('names the year a company spent more than it brought in, and nothing when that is not known', () => {
    expect(livesOnOutsideMoney([year(2025, { operating_cash_flow: 2e6, capital_expenditure: 62e6 })], 'en')).toBe('2025');
    expect(livesOnOutsideMoney([year(2025, { operating_cash_flow: 90e6, capital_expenditure: 62e6 })], 'en')).toBeNull();
    expect(livesOnOutsideMoney([year(2025, { operating_cash_flow: -5e6 })], 'en')).toBeNull();
  });

  it('answers the four questions from the newest figures', () => {
    const years = [
      year(2024, { revenue: 200e6, net_income: 10e6, operating_cash_flow: 5e6 }),
      year(2025, { revenue: 150e6, net_income: -20e6, operating_cash_flow: -3e6 }),
    ];
    const answers = fourQuestions(years, balance({ cash_and_equivalents: 50e6, total_debt: 80e6 }), 'en');
    expect(answers.map((a) => a.answer)).toEqual(['Yes', 'No', 'No', 'Not from cash alone']);
    expect(answers[0]!.detail).toContain('down from $200M');
    expect(answers[1]!.detail).toContain('lost $20M after all costs in 2025. The year before it made $10M');
  });

  it('counts short-term investments before saying debt cannot be paid', () => {
    const debt = (values: Partial<Record<FigureCode, number>>) => fourQuestions([], balance(values), 'en')[3]!;
    const short = debt({ cash_and_equivalents: 50e6, total_debt: 80e6 });
    expect([short.tone, short.detail.includes('These charts have no figure for those')]).toEqual(['none', true]);
    const enough = debt({ cash_and_equivalents: 50e6, short_term_investments: 40e6, total_debt: 80e6 });
    expect([enough.tone, enough.answer]).toEqual(['good', 'Yes, with its investments']);
    expect(debt({ cash_and_equivalents: 50e6, short_term_investments: 10e6, total_debt: 80e6 }).tone).toBe('bad');
    expect(debt({ cash_and_equivalents: 90e6, total_debt: 80e6 }).answer).toBe('Yes');
  });

  it('calls a missing figure missing, never zero', () => {
    const answers = fourQuestions([year(2025, { net_income: -1e6 })], balance({ cash_and_equivalents: 5e6 }), 'en');
    expect(answers[0]!.answer).toBe('Not on record');
    expect(answers[3]!.answer).toBe('Debt not on record');
    expect(fourQuestions([], null, 'en').every((a) => a.tone === 'none')).toBe(true);
    expect(headline('sales', [year(2025, { net_income: 1 })], 'en')).toBeNull();
  });

  it('does not call an older year "the year before" when one is missing', () => {
    const answers = fourQuestions([year(2023, { revenue: 9e6 }), year(2024, {}), year(2025, { revenue: 10e6 })], null, 'en');
    expect(answers[0]!.detail).not.toContain('year before');
  });

  it('heads each chart with what it shows', () => {
    const years = [
      year(2024, { revenue: 1e6, net_income: 1e6, operating_cash_flow: 9e6, capital_expenditure: 4e6 }),
      year(2025, { revenue: 2e6, net_income: -1e6, operating_cash_flow: 3e6, capital_expenditure: 4e6 }),
    ];
    expect(headline('sales', years, 'en')).toBe('Sales went up: $1M in 2024, $2M in 2025');
    expect(headline('profit', years, 'en')).toBe('It made a profit in 1 of 2 years');
    expect(headline('building', years, 'en')).toContain('cost more than the business brought in');
    expect(headline('building', years.slice(0, 1), 'en')).toContain('paid for its own');
    expect(headline('building', [year(2025, { operating_cash_flow: -2e6 })], 'en')).toBe('In 2025 the business used up $2M of cash');
  });

  it('keeps headlines true for short records, balances and tiny amounts', () => {
    const years = [
      year(2024, { net_income: -1e6, cash_and_equivalents: 1e6 }),
      year(2025, { net_income: -2e6, cash_and_equivalents: 7e6, operating_cash_flow: -20e6, capital_expenditure: 2076 }),
    ];
    expect(headline('profit', years, 'en')).toBe('It lost money in both years');
    expect(headline('cash', years, 'en')).toBe('Cash on hand went up: $1M at the end of 2024, $7M at the end of 2025');
    expect(headline('building', years, 'en')).toBe('In 2025 the business used up $20M of cash, with almost no building costs reported');
  });

  it('treats a failed check as failed and a new status as not known', () => {
    expect(trustOf('UNSUPPORTED', 'en').key).toBe('failed');
    expect(trustOf('SOMETHING_NEW', 'en').key).toBe('unknown');
  });

  it('says the same in Greek, with the numbers as Greek writes them', () => {
    expect(cash(-5_000, 'USD', 'el')).toBe('-5\u00a0χιλ.\u00a0$');
    expect(yearPhrase('2025-06-30', 'el')).toBe('το έτος έως Ιουν 2025');
    const years = [
      year(2024, { revenue: 200e6, net_income: 10e6, operating_cash_flow: 9e6, capital_expenditure: 4e6 }),
      year(2025, { revenue: 1_250_000, net_income: -20e6, operating_cash_flow: 3e6, capital_expenditure: 4e6 }),
    ];
    const answers = fourQuestions(years, balance({ cash_and_equivalents: 50e6, total_debt: 80e6 }), 'el');
    expect(answers.map((a) => a.answer)).toEqual(['Ναι', 'Όχι', 'Ναι', 'Όχι μόνο με τα μετρητά']);
    expect(answers[0]!.detail.replace(/\u00a0/g, ' ')).toBe(
      'Πούλησε αγαθά και υπηρεσίες αξίας 1,25 εκ. $ το 2025, λιγότερα από την προηγούμενη χρονιά (200 εκ. $).',
    );
    expect(headline('building', years, 'el')).toBe('Το 2025 τα έργα κόστισαν περισσότερα από όσα έφερε η δραστηριότητά της');
  });
});
