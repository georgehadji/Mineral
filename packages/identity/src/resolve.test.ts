import { describe, expect, it } from 'vitest';
import { parseQuery, planResolution } from './resolve.ts';

const plan = (query: string) => planResolution(parseQuery(query));
const methods = (query: string) => plan(query).map((rung) => rung.map((s) => s.method));

describe('reading a query', () => {
  it('reads a CIK where the query says it is one', () => {
    expect(parseQuery('CIK-1801368')).toEqual({ kind: 'cik', cik: '0001801368' });
  });

  it('leaves a bare number open between a filer and a Chinese listing', () => {
    expect(parseQuery('600111')).toEqual({ kind: 'number', cik: '0000600111', ticker: '600111' });
    // No exchange numbers its listings in seven digits.
    expect(parseQuery('1801368')).toEqual({ kind: 'number', cik: '0001801368', ticker: null });
  });

  it('pins the exchange when the query names one', () => {
    expect(parseQuery('NYSE:MP')).toEqual({ kind: 'qualified_ticker', ticker: 'MP', mic: 'XNYS' });
    expect(parseQuery('SSE:600111')).toEqual({ kind: 'qualified_ticker', ticker: '600111', mic: 'XSHG' });
    expect(parseQuery('TSXV:UCU')).toEqual({ kind: 'qualified_ticker', ticker: 'UCU', mic: 'XTSX' });
  });

  it('names an exchange it does not know instead of dropping it', () => {
    expect(parseQuery('XYZ:MP')).toEqual({ kind: 'unknown_exchange', label: 'XYZ' });
    expect(plan('XYZ:MP')).toEqual([]);
  });

  it('reads an ISIN only when its check digit holds', () => {
    expect(parseQuery('US0378331005').kind).toBe('isin');
    expect(parseQuery('US0378331050').kind).toBe('text');
  });
});

describe('planning the lookups', () => {
  it('tries both readings of a number on one rung', () => {
    expect(methods('600111')).toEqual([['cik', 'ticker']]);
    expect(methods('1801368')).toEqual([['cik']]);
  });

  it('orders a text query from exact to fuzzy', () => {
    expect(plan('MP')).toEqual([[{ method: 'ticker', ticker: 'MP' }], [{ method: 'alias', name: 'mp' }]]);
    expect(methods('UUUU')).toEqual([['ticker'], ['alias'], ['name_prefix']]);
    expect(methods('MP Materials')).toEqual([['alias'], ['name_prefix']]);
  });

  it('plans nothing for an empty query', () => {
    expect(plan('   ')).toEqual([]);
  });
});
