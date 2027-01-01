import { describe, expect, it } from 'vitest';
import {
  ThesisOutputSchema,
  applyFacilityPolicy,
  applyPolicy,
  validateThesis,
  type FacilityPolicyInput,
  type PolicyInput,
  type ThesisOutput,
} from './decision.ts';

const proposal = (over: Partial<PolicyInput> = {}): PolicyInput => ({
  code: 'discount_rate',
  value: 0.11,
  minValue: 0.09,
  maxValue: 0.13,
  rationale: 'Weighted average cost of capital from the disclosed debt terms.',
  unit: 'ratio',
  sourceClaimStatus: 'DERIVED',
  ...over,
});

const verdictFor = (input: PolicyInput) => applyPolicy([input])[0]!;

const site = (over: Partial<FacilityPolicyInput> = {}): FacilityPolicyInput => ({
  name: 'Mountain Pass',
  stageCode: 'separation',
  materialCode: 'ndpr_oxide',
  countryCode: 'US',
  status: 'operating',
  sourceClaimStatus: 'DERIVED',
  stageKnown: true,
  materialKnown: true,
  countryKnown: true,
  ...over,
});

const siteVerdict = (input: FacilityPolicyInput) => applyFacilityPolicy([input])[0]!;

describe('facility policy', () => {
  it('approves a named site at a known stage founded on a standing claim', () => {
    expect(siteVerdict(site())).toMatchObject({ name: 'Mountain Pass', status: 'approved' });
  });

  it('refuses a site with no claim under it', () => {
    expect(siteVerdict(site({ sourceClaimStatus: null }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('no source claim'),
    });
  });

  /**
   * The rule the whole path exists for. A model may assert HYPOTHESIS, and a
   * hypothesised plant becoming a row is how a guess acquires the authority of
   * the ontology.
   */
  it.each(['HYPOTHESIS', 'UNKNOWN', 'CONTRADICTED', 'UNSUPPORTED', 'STALE'])(
    'refuses a site founded on a %s claim',
    (status) => {
      expect(siteVerdict(site({ sourceClaimStatus: status }))).toMatchObject({
        status: 'rejected',
        reason: expect.stringContaining(status),
      });
    },
  );

  it('refuses a stage, material or country this ontology does not have', () => {
    expect(siteVerdict(site({ stageKnown: false, stageCode: 'smelting' }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('not a stage'),
    });
    expect(siteVerdict(site({ materialKnown: false, materialCode: 'unobtainium' }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('not a material'),
    });
    expect(siteVerdict(site({ countryKnown: false, countryCode: 'ZZ' }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('not a country'),
    });
  });

  it('refuses a nameless site and an invented status', () => {
    expect(siteVerdict(site({ name: '   ' }))).toMatchObject({ status: 'rejected' });
    expect(siteVerdict(site({ status: 'ramping' }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('not a facility status'),
    });
  });

  it('allows a site whose output the ontology does not model', () => {
    // USA Rare Earth's Cheshire plant: the filing says "metal manufacturing"
    // and names no product, which is a gap and not a disqualification.
    expect(siteVerdict(site({ materialCode: null }))).toMatchObject({ status: 'approved' });
  });

  it('refuses a site two modules describe differently', () => {
    const verdicts = applyFacilityPolicy([site({ status: 'operating' }), site({ status: 'closed' })]);
    expect(verdicts.every((verdict) => verdict.status === 'rejected')).toBe(true);
    expect(verdicts[0]!.reason).toContain('described differently');
  });

  it('accepts a site several modules describe the same way', () => {
    // The ordinary case: one run asks fifteen modules about one company, and
    // the same mine turns up in three of the answers. That is corroboration,
    // and refusing all three was the bug this replaced.
    const verdicts = applyFacilityPolicy([site(), site(), site()]);
    expect(verdicts.every((verdict) => verdict.status === 'approved')).toBe(true);
  });

  it('refuses two names for one site whose descriptions disagree', () => {
    // The names are different and the site is not. Grouping by name would call
    // these two sites that each agree with themselves, approve both, and let
    // the second overwrite the first in a table keyed by the fold.
    const verdicts = applyFacilityPolicy([
      site({ name: 'Elk Creek Complex', siteKey: 'elk creek', status: 'operating' }),
      site({ name: 'Elk Creek mining complex', siteKey: 'elk creek', status: 'closed' }),
    ]);
    expect(verdicts.every((verdict) => verdict.status === 'rejected')).toBe(true);
    expect(verdicts[0]!.reason).toContain('described differently');
  });

  it('does not read silence as disagreement', () => {
    // One module names the ore, the other does not. That is one site described
    // once, not two descriptions that clash.
    const verdicts = applyFacilityPolicy([
      site({ materialCode: 'ndpr_oxide' }),
      site({ materialCode: null }),
    ]);
    expect(verdicts.every((verdict) => verdict.status === 'approved')).toBe(true);
  });

  it('does not let a refused proposal veto the site it names', () => {
    // Ramaco is a coal miner, so its filing proposes coal plants this ontology
    // has no material for. They are refused on their own account; the sibling
    // proposal that named no material still stands.
    const verdicts = applyFacilityPolicy([
      site({ name: 'Elk Creek Complex', siteKey: 'elk creek', materialCode: null }),
      site({ name: 'Elk Creek Preparation Plant', siteKey: 'elk creek', materialCode: 'coal', materialKnown: false }),
    ]);
    expect(verdicts.map((verdict) => verdict.status)).toEqual(['approved', 'rejected']);
    expect(verdicts[1]!.reason).toContain('not a material');
  });

  it('keeps one site at two stages, which is a mine that also separates', () => {
    const verdicts = applyFacilityPolicy([
      site({ stageCode: 'mining', materialCode: 'rare_earth_ore' }),
      site({ stageCode: 'separation' }),
    ]);
    expect(verdicts.every((verdict) => verdict.status === 'approved')).toBe(true);
  });
});

describe('assumption policy', () => {
  it('approves a banded value founded on a standing claim', () => {
    expect(verdictFor(proposal())).toMatchObject({ code: 'discount_rate', status: 'approved' });
  });

  it('refuses a code no method here consumes', () => {
    expect(verdictFor(proposal({ code: 'animal_spirits' }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('not an input'),
    });
  });

  it('refuses a value outside the band', () => {
    expect(verdictFor(proposal({ value: 0.9, minValue: null, maxValue: null }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('outside the allowed band'),
    });
  });

  it('refuses a value outside the range the proposal itself stated', () => {
    expect(verdictFor(proposal({ value: 0.2, minValue: 0.09, maxValue: 0.13 }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('its own stated range'),
    });
  });

  it('refuses a fractional year count', () => {
    expect(verdictFor(proposal({ code: 'projection_years', value: 5.5, minValue: null, maxValue: null })))
      .toMatchObject({ status: 'rejected', reason: expect.stringContaining('whole number') });
  });

  it('refuses an assumption with no rationale', () => {
    expect(verdictFor(proposal({ rationale: '   ' }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('unexplained'),
    });
  });

  it('refuses an assumption whose source claim verification threw out', () => {
    expect(verdictFor(proposal({ sourceClaimStatus: 'CONTRADICTED' }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('CONTRADICTED'),
    });
  });

  it('refuses an assumption resting on nothing', () => {
    expect(verdictFor(proposal({ sourceClaimStatus: null }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('no source claim'),
    });
  });

  it('refuses a terminal growth that is not below the discount rate', () => {
    const decisions = applyPolicy([
      proposal({ code: 'discount_rate', value: 0.04, minValue: null, maxValue: null }),
      proposal({ code: 'terminal_growth', value: 0.05, minValue: null, maxValue: null }),
    ]);
    expect(decisions.map((decision) => decision.status)).toEqual(['approved', 'rejected']);
    expect(decisions[1]!.reason).toContain('not below the discount rate');
  });

  it('refuses a terminal growth so close that the terminal value is the whole answer', () => {
    const judge = (discount: number) =>
      applyPolicy([
        proposal({ value: discount, minValue: null, maxValue: null }),
        proposal({ code: 'terminal_growth', value: 0.05, minValue: null, maxValue: null }),
      ])[1]!.status;
    expect(judge(0.0501)).toBe('rejected');
    expect(judge(0.07)).toBe('approved');
  });

  it('holds a value to whichever end of its range was stated', () => {
    expect(verdictFor(proposal({ value: 0.2, minValue: null, maxValue: 0.13 })).status).toBe('rejected');
    expect(verdictFor(proposal({ value: 0.05, minValue: 0.09, maxValue: null })).status).toBe('rejected');
    expect(verdictFor(proposal({ value: 0.11, minValue: null, maxValue: 0.13 })).status).toBe('approved');
  });

  it('refuses a value proposed in another unit', () => {
    expect(verdictFor(proposal({ unit: '%' }))).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('proposed in %'),
    });
    expect(verdictFor(proposal({ unit: null })).status).toBe('approved');
  });

  it('judges each proposal on its own where no rule spans the set', () => {
    const decisions = applyPolicy([
      proposal({ code: 'growth_rate', value: 0.08, minValue: null, maxValue: null }),
      proposal({ code: 'projection_years', unit: 'years', value: 99, minValue: null, maxValue: null }),
    ]);
    expect(decisions.map((decision) => decision.status)).toEqual(['approved', 'rejected']);
  });
});

const thesis = (over: Partial<ThesisOutput> = {}): ThesisOutput =>
  ThesisOutputSchema.parse({
    verdict: 'bullish',
    summary: 'The only operating mine in its region, priced on a growth rate it has not yet shown.',
    confidence: 0.6,
    nodes: [
      {
        key: 'n1',
        node_type: 'DRIVER',
        statement: 'It is the only operating rare earth mine in North America.',
        confidence: 0.8,
        claim_key: 'competitive_position',
      },
      { key: 'n2', node_type: 'CONCLUSION', statement: 'Worth owning at this price.', confidence: 0.6 },
    ],
    edges: [{ from: 'n1', edge_type: 'SUPPORTS', to: 'n2' }],
    ...over,
  });

const anchors = {
  claimKeys: new Set(['competitive_position']),
  assumptionCodes: new Set(['discount_rate']),
  hasValuation: false,
};

describe('thesis anchoring', () => {
  it('accepts a graph whose every assertion names a finding', () => {
    expect(validateThesis(thesis(), anchors).verdict).toBe('bullish');
  });

  it('rejects a node citing a finding the run never produced', () => {
    const invented = thesis({
      nodes: [
        { ...thesis().nodes[0]!, claim_key: 'invented_finding' },
        thesis().nodes[1]!,
      ],
    });
    expect(() => validateThesis(invented, anchors)).toThrow(/which this run did not produce/);
  });

  it('rejects a node citing an assumption policy did not approve', () => {
    const bad = thesis({
      nodes: [
        { ...thesis().nodes[0]!, node_type: 'ASSUMPTION', claim_key: null, assumption_code: 'animal_spirits' },
        thesis().nodes[1]!,
      ],
    });
    expect(() => validateThesis(bad, anchors)).toThrow(/policy did not approve/);
  });

  it('rejects a valuation node when no calculation ran', () => {
    const bad = thesis({
      nodes: [
        { ...thesis().nodes[0]!, claim_key: null, from_valuation: true },
        thesis().nodes[1]!,
      ],
    });
    expect(() => validateThesis(bad, anchors)).toThrow(/no calculation run was produced/);
    expect(validateThesis(bad, { ...anchors, hasValuation: true }).nodes).toHaveLength(2);
  });

  it('rejects an asserting node that rests on nothing at all', () => {
    const floating = thesis({
      nodes: [{ ...thesis().nodes[0]!, claim_key: null }, thesis().nodes[1]!],
    });
    expect(() => validateThesis(floating, anchors)).toThrow(/resting on nothing/);
  });

  it('rejects an edge to a node that does not exist', () => {
    const dangling = thesis({ edges: [{ from: 'n1', edge_type: 'SUPPORTS', to: 'n9' }] });
    expect(() => validateThesis(dangling, anchors)).toThrow(/enters unknown node n9/);
  });

  it('rejects a thesis with no conclusion in it', () => {
    const headless = thesis({ nodes: [thesis().nodes[0]!], edges: [] });
    expect(() => validateThesis(headless, anchors)).toThrow(/needs a CONCLUSION node/);
  });

  it('rejects two nodes sharing a key, which an edge could not tell apart', () => {
    const clashing = thesis({
      nodes: [thesis().nodes[0]!, { ...thesis().nodes[1]!, key: 'n1' }],
      edges: [],
    });
    expect(() => validateThesis(clashing, anchors)).toThrow(/appears twice/);
  });

  it('allows an UNKNOWN node to rest on nothing, because that is what it says', () => {
    const honest = thesis({
      nodes: [
        { key: 'n1', node_type: 'UNKNOWN', statement: 'Nothing states the offtake terms.', confidence: 0.2,
          claim_key: null, assumption_code: null, from_valuation: false },
        thesis().nodes[1]!,
      ],
      edges: [],
    });
    expect(validateThesis(honest, anchors).nodes).toHaveLength(2);
  });
});
