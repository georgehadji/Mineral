import { describe, expect, it } from 'vitest';
import { renderReview, reviewBatches, reviewChecks, type Review } from './review.ts';
import { verifyClaims, type VerifiableClaim } from './verification.ts';

const PASSAGE = 'The Company plans to open a second mill in 2027, subject to financing.';

const claim = (id: string, over: Partial<VerifiableClaim> = {}): VerifiableClaim => ({
  claimId: id,
  claimKey: id,
  claimType: 'business_fact',
  statement: 'The company plans a second mill.',
  status: 'DERIVED',
  evidence: [
    {
      chunkId: 'c1',
      factVersionId: null,
      quote: 'The Company plans to open a second mill',
      chunkText: PASSAGE,
      sourceTier: 1,
      factValue: null,
      periodEnd: '2026-03-01',
    },
  ],
  ...over,
});

const verdicts = (...list: [string, Review['reviews'][number]['verdict']][]): Review => ({
  reviews: list.map(([number, verdict]) => ({ claim: number, verdict, reason: `because ${verdict}` })),
});

describe('the model review', () => {
  it('leaves out claims that assert nothing or cite nothing', () => {
    const batches = reviewBatches([claim('a'), claim('b', { status: 'UNKNOWN' }), claim('c', { evidence: [] })]);
    expect(batches.map((batch) => batch.map((entry) => entry.claimId))).toEqual([['a']]);
    expect(reviewBatches(Array.from({ length: 31 }, (_, i) => claim(`n${i}`))).map((b) => b.length)).toEqual([15, 15, 1]);
  });

  it('shows a shared passage once, and the status the author gave', () => {
    const text = renderReview('Acme', [
      claim('a'),
      claim('b', { status: 'UNSUPPORTED', authoredStatus: 'INFERRED' }),
    ]);
    expect(text.split(PASSAGE)).toHaveLength(2);
    expect(text).toContain('[claim 2] (INFERRED)');
    expect(text).not.toContain('UNSUPPORTED');
  });

  it('sets aside what the evidence does not say, and only warns of an overstatement', () => {
    const claims = [
      claim('a'),
      claim('b', { statement: 'The company opened a second mill.' }),
      claim('c', { statement: 'The company will open a second mill.' }),
    ];
    const checks = reviewChecks(claims, verdicts(['1', 'supported'], ['2', 'unsupported'], ['3', 'overstated']), 'm');
    const verdict = verifyClaims(claims, [], checks);
    expect(verdict.unsupported).toEqual(['b']);
    expect(verdict.contradicted).toEqual([]);
  });

  it('cannot clear a claim the rules refused', () => {
    const invented = claim('a', { statement: 'The company plans 12 mills.' });
    const checks = reviewChecks([invented], verdicts(['1', 'supported']), 'm');
    expect(verifyClaims([invented], [], checks).unsupported).toEqual(['a']);
  });

  it('refuses an answer that passes over a claim or judges one twice', () => {
    const claims = [claim('a'), claim('b')];
    expect(() => reviewChecks(claims, verdicts(['1', 'supported']), 'm')).toThrow(/1 verdicts for 2/);
    expect(() => reviewChecks(claims, verdicts(['1', 'supported'], ['1', 'supported']), 'm')).toThrow(/verdicts/);
    expect(() => reviewChecks(claims, verdicts(['1', 'supported'], ['3', 'supported']), 'm')).toThrow(/claim 2/);
  });
});
