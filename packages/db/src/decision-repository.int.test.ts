/**
 * Integration test. Needs a PostgreSQL database with the migrations and the
 * issuer seed applied, addressed by DATABASE_URL. Skipped without one.
 *
 * This is the phase J.8 gate: a thesis version links the run it came from, the
 * claims under its nodes, the approved assumption versions, and the valuation
 * run computed from them. The analytics service is stubbed; what is under test
 * is the chain of links, not the arithmetic, which phase J.4 already covers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Transport } from '@mineral/ai';
import { ASSUMPTION_BANDS, CORE_RECIPE } from '@mineral/research';
import { createPool, inTransaction, type Pool } from './client.ts';
import { runResearch } from './research-repository.ts';
import { resolveCompany } from './identity-repository.ts';
import type { CalcFn } from './calc-client.ts';
import { valueCheckReply } from './test-calc.ts';
import { decide } from './decision-repository.ts';
import { checkValue } from './value-check.ts';
import { retryPipeline, runPipeline } from './pipeline.ts';
import { companyPage, recentRuns, runStatus } from './read-repository.ts';
import { ensureFactDefinitions, upsertFact } from './facts.ts';
import { translateRun, translationsOf } from './translation-repository.ts';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('the decision layer', () => {
  let pool: Pool;
  let companyId: string;
  let documentVersionId: string;
  let firstRunId: string;
  let firstTransport: Transport;
  const run = randomUUID().slice(0, 8);
  const SOURCE_PREFIX = 'decide-test-source-';

  const MARKER =
    'The Company generated 118,400,000 of cash from operations and spent 42,000,000 on capital projects.';
  const CHUNK_TEXT =
    'White Mesa is the only conventional uranium mill operating in the United States. ' +
    MARKER +
    ' Debt outstanding at year end was 35,000,000 at a weighted average rate of 9.0 percent.';

  /** A sane proposal, and the codes policy knows, taken from policy itself. */
  const GOOD_ASSUMPTIONS: Record<string, number> = {
    discount_rate: 0.11,
    terminal_growth: 0.025,
    growth_rate: 0.05,
    projection_years: 5,
  };

  /** Which module is asking, by the one phrase each prompt owns. */
  const MODULE_MARKERS: [string, string][] = [
    ['Describe what this company does', 'company_profile'],
    ['How does this company earn revenue', 'business_model'],
    ['Assess financial quality', 'financial_quality'],
    ['Which commodities does this company', 'commodity_exposure'],
    ['What industry does this company operate in', 'industry_position'],
    ['Which stages of its supply chain does this company occupy', 'supply_chain_position'],
    ['How is this company funded', 'capital_structure'],
    ['Propose these inputs', 'valuation_assumptions'],
  ];

  const toolReply = (payload: unknown): { status: number; body: string } => ({
    status: 200,
    body: JSON.stringify({
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            tool_calls: [
              {
                type: 'function',
                function: { name: 'record_result', arguments: JSON.stringify(payload) },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.0001 },
    }),
  });

  function citedChunkId(prompt: string): string {
    const at = prompt.indexOf(MARKER);
    if (at === -1) throw new Error('the module did not put the planted chunk in its prompt');
    // Modules are shown short handles now, not uuids: [chunk 7].
    const ids = [...prompt.slice(0, at).matchAll(/\[chunk (\d+)\]/g)];
    const last = ids.at(-1);
    if (!last) throw new Error('no chunk id before the planted text');
    return last[1]!;
  }

  /** The reviewing model, accepting everything it is shown. */
  const reviewAll = (prompt: string) => ({
    reviews: [...prompt.matchAll(/^\[claim (\d+)\]/gm)].map(([, claim]) => ({
      claim,
      verdict: 'supported',
      reason: 'the evidence says so',
    })),
  });

  const finding = (code: string, chunkId: string) => ({
    claim_key: `${code}_finding_${run}`,
    claim_type: 'business_fact',
    statement: 'The company operates the only conventional uranium mill in the United States.',
    status: 'DERIVED',
    confidence: 0.9,
    evidence: [
      {
        chunk_id: chunkId,
        fact_version_id: null,
        quote: 'White Mesa is the only conventional uranium mill operating in the United States.',
        role: 'supports',
        strength: 0.9,
      },
    ],
  });

  /**
   * One stub for the whole run and the synthesis after it. `assumptions` is
   * what valuation_assumptions proposes; `thesis` is what final_synthesis
   * returns, given the claim keys and approved codes it is allowed to cite.
   */
  function stub(options: {
    assumptions?: Record<string, number>;
    /** How far either side of its value each rate may be. */
    spread?: number;
    thesis?: (context: { claimKey: string; approved: string[]; hasValuation: boolean }) => unknown;
  }): Transport {
    const proposed = options.assumptions ?? GOOD_ASSUMPTIONS;
    return async (_url, init) => {
      const request = JSON.parse(init.body) as { messages: { content: string }[] };
      const prompt = request.messages.map((message) => message.content).join('\n');

      if (prompt.includes('You check research findings')) return toolReply(reviewAll(prompt));
      if (prompt.includes('You translate research notes')) {
        return toolReply({
          translations: [...prompt.matchAll(/^\[text (\d+)\].*\n(.*)$/gm)].map(([, text, english]) => ({
            text,
            greek: `Ελληνικά: ${english}`,
          })),
        });
      }
      if (prompt.includes('You write the investment thesis')) {
        const approved = [...prompt.matchAll(/\[assumption_code: (\w+)\]/g)].map((m) => m[1]!);
        const claimKey = /\[claim_key: (\S+)\]/.exec(prompt)?.[1] ?? '';
        const hasValuation = !prompt.includes('No valuation was produced');
        const build = options.thesis ?? defaultThesis;
        return toolReply(build({ claimKey, approved, hasValuation }));
      }

      const entry = MODULE_MARKERS.find(([phrase]) => prompt.includes(phrase));
      if (!entry) throw new Error(`no stubbed answer for this prompt:\n${prompt.slice(0, 200)}`);
      const [, code] = entry;
      const chunkId = citedChunkId(prompt);

      if (code !== 'valuation_assumptions') {
        return toolReply({ claims: [finding(code, chunkId)] });
      }
      return toolReply({
        claims: Object.keys(ASSUMPTION_BANDS).map((assumptionCode) => ({
          claim_key: `${assumptionCode}_basis_${run}`,
          claim_type: 'metric',
          statement: `Evidence bearing on ${assumptionCode}.`,
          status: 'DERIVED',
          confidence: 0.8,
          evidence: [
            {
              chunk_id: chunkId,
              fact_version_id: null,
              quote:
                'Debt outstanding at year end was 35,000,000 at a weighted average rate of 9.0 percent.',
              role: 'supports',
              strength: 0.8,
            },
          ],
        })),
        assumptions: Object.entries(proposed).map(([assumptionCode, value]) => ({
          code: assumptionCode,
          name: assumptionCode.replace(/_/g, ' '),
          value,
          unit: ASSUMPTION_BANDS[assumptionCode]?.unit ?? null,
          min_value: options.spread ? value * (1 - options.spread) : null,
          max_value: options.spread ? value * (1 + options.spread) : null,
          rationale: 'Read off the disclosed debt terms.',
          source_claim_key: `${assumptionCode}_basis_${run}`,
        })),
      });
    };
  }

  const defaultThesis = (context: {
    claimKey: string;
    approved: string[];
    hasValuation: boolean;
  }) => ({
    verdict: 'bullish',
    summary: 'A sole domestic mill, valued on a growth rate the filings support.',
    confidence: 0.62,
    nodes: [
      {
        key: 'driver',
        node_type: 'DRIVER',
        statement: 'It runs the only conventional uranium mill in the country.',
        confidence: 0.85,
        claim_key: context.claimKey,
      },
      {
        key: 'rate',
        node_type: 'ASSUMPTION',
        statement: 'Cash flows are discounted at the rate policy approved.',
        confidence: 0.6,
        assumption_code: context.approved[0] ?? null,
      },
      {
        key: 'value',
        node_type: 'CONCLUSION',
        statement: 'The computed equity value exceeds what the market pays.',
        confidence: 0.62,
        from_valuation: context.hasValuation,
      },
    ],
    edges: [
      { from: 'driver', edge_type: 'SUPPORTS', to: 'value' },
      { from: 'value', edge_type: 'DEPENDS_ON', to: 'rate' },
    ],
  });

  /** Stands in for POST /calc/dcf, so the suite needs no Python process. */
  const calc: CalcFn = async (method, inputs, currency) => method === 'value_check' ? valueCheckReply(inputs, currency) : ({
    method,
    engine: 'dcf',
    engine_version: '1.0.0',
    currency,
    inputs,
    outputs: [
      {
        code: `dcf_enterprise_value_${run}`,
        name: 'DCF enterprise value',
        value: 1_284_000_000,
        unit: currency,
        inputs: ['base_cash_flow', 'growth_rates', 'discount_rate', 'terminal_growth'],
      },
      {
        code: `dcf_equity_value_${run}`,
        name: 'DCF equity value',
        value: 1_249_000_000,
        unit: currency,
        inputs: ['base_cash_flow', 'growth_rates', 'discount_rate', 'terminal_growth', 'net_debt'],
      },
    ],
    detail: {},
  });

  async function purge(): Promise<void> {
    const forSubject = (sql: string) => pool.query(sql, [companyId]);

    await forSubject(`delete from research.thesis_edges where from_node_id in (
      select n.id from research.thesis_nodes n
        join research.thesis_versions tv on tv.id = n.thesis_version_id
       where tv.subject_id = $1)`);
    await forSubject(`delete from research.thesis_nodes where thesis_version_id in (
      select id from research.thesis_versions where subject_id = $1)`);
    await forSubject(`delete from research.thesis_versions where subject_id = $1`);

    await forSubject(`delete from evidence.fact_derivations where calculation_run_id in (
      select id from valuation.calculation_runs where subject_id = $1)`);
    await forSubject(`delete from evidence.fact_derivations where derived_fact_version_id in (
      select fv.id from evidence.fact_versions fv
        join evidence.facts f on f.id = fv.fact_id where f.entity_id = $1)`);
    await forSubject(`delete from valuation.calculation_run_inputs where calculation_run_id in (
      select id from valuation.calculation_runs where subject_id = $1)`);
    await forSubject(`delete from valuation.calculation_runs where subject_id = $1`);
    await forSubject(`delete from valuation.scenario_assumptions where scenario_id in (
      select id from valuation.scenarios where subject_id = $1)`);
    await forSubject(`delete from valuation.scenarios where subject_id = $1`);
    await forSubject(`delete from valuation.assumption_versions where assumption_id in (
      select id from valuation.assumptions where subject_id = $1)`);
    await forSubject(`delete from valuation.assumptions where subject_id = $1`);

    await forSubject(`delete from research.claim_status_events where claim_id in (
      select id from research.claims where subject_id = $1)`);
    await forSubject(`delete from research.verification_checks where verification_run_id in (
      select id from research.verification_runs where research_run_id in (
        select id from research.runs where subject_id = $1))`);
    await forSubject(`delete from research.verification_runs where research_run_id in (
      select id from research.runs where subject_id = $1)`);
    await forSubject(`delete from research.model_cache where request_hash in (
      select request_hash from research.model_runs where research_run_id in (
        select id from research.runs where subject_id = $1))`);
    await forSubject(`delete from research.claim_evidence where claim_id in (
      select id from research.claims where subject_id = $1)`);
    await forSubject(`delete from research.claims where subject_id = $1`);
    await forSubject(`delete from research.model_runs where research_run_id in (
      select id from research.runs where subject_id = $1)`);
    await forSubject(`delete from research.module_runs where run_id in (
      select id from research.runs where subject_id = $1)`);
    await forSubject(`delete from research.runs where subject_id = $1`);

    await forSubject(`update evidence.facts set current_version_id = null where entity_id = $1`);
    await forSubject(`delete from evidence.fact_versions where fact_id in (
      select id from evidence.facts where entity_id = $1)`);
    await forSubject(`delete from evidence.facts where entity_id = $1`);

    const bySource = (sql: string) => pool.query(sql, [`${SOURCE_PREFIX}%`]);
    await bySource(`delete from evidence.document_chunks dc
      using evidence.document_versions dv, evidence.documents d, evidence.sources s
      where dc.document_version_id = dv.id and dv.document_id = d.id
        and d.source_id = s.id and s.source_name like $1`);
    await bySource(`delete from evidence.document_versions dv
      using evidence.documents d, evidence.sources s
      where dv.document_id = d.id and d.source_id = s.id and s.source_name like $1`);
    await bySource(`delete from evidence.document_subjects ds
      using evidence.documents d, evidence.sources s
      where ds.document_id = d.id and d.source_id = s.id and s.source_name like $1`);
    await bySource(`delete from evidence.documents d using evidence.sources s
      where d.source_id = s.id and s.source_name like $1`);
    await bySource(`delete from evidence.sources where source_name like $1`);
  }

  /** Promoted figures the DCF draws on, as XBRL ingestion would have left them. */
  async function plantFacts(
    figures: ReadonlyArray<readonly [string, number]> = [
      ['free_cash_flow', 76_400_000],
      ['net_debt', 35_000_000],
    ],
    year = 2025,
    shape: 'flow' | 'balance' = 'flow',
  ): Promise<void> {
    await inTransaction(pool, async (client) => {
      const definitions = await ensureFactDefinitions(
        client,
        figures.map(([code]) => ({ code, name: code, valueType: 'numeric' as const, canonicalUnit: 'USD' })),
      );
      for (const [code, value] of figures) {
        const definitionId = definitions.get(code);
        if (!definitionId) throw new Error(`no fact definition for ${code}`);
        const factId = await upsertFact(
          client,
          companyId,
          definitionId,
          shape === 'flow'
            ? { periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }
            : { asOfDate: `${year}-12-31` },
        );
        // Invariant C.1: a promoted revision names the document it was read
        // from, unless it was calculated or came from a data provider.
        const { rows } = await client.query<{ id: string }>(
          `insert into evidence.fact_versions
             (fact_id, numeric_value, unit, currency, observed_at, extraction_method,
              source_document_version_id, known_at)
           values ($1, $2::numeric, 'USD', 'USD', now(), 'xbrl', $3, '2026-03-01')
           returning id`,
          [factId, String(value), documentVersionId],
        );
        await client.query(`select evidence.promote_fact_version($1, 'system')`, [rows[0]!.id]);
      }
    });
  }

  /** One stub serves both halves: the modules, then the synthesis after them. */
  async function research(asOfDate: string, transport: Transport): Promise<string> {
    const result = await runResearch(pool, {
      companyId,
      recipe: CORE_RECIPE,
      asOfDate,
      transport,
      apiKey: 'test-key',
    });
    return result.runId;
  }

  const decideWith = (runId: string, transport: Transport) =>
    decide(pool, { runId, calc, transport, apiKey: 'test-key' });

  beforeAll(async () => {
    pool = createPool(url);

    // A third issuer: the runtime suite fixtures MP and the verification suite
    // NioCorp, and vitest runs the three files in parallel.
    const outcome = await resolveCompany(pool, 'Energy Fuels');
    if (outcome.status !== 'resolved') throw new Error('seed 001 is missing Energy Fuels');
    companyId = outcome.company.companyId;

    await purge();

    const source = await pool.query<{ id: string }>(
      `insert into evidence.sources (source_name, source_type, source_tier, publisher)
       values ($1, 'filing', 1, 'Test') returning id`,
      [`${SOURCE_PREFIX}${run}`],
    );
    const document = await pool.query<{ id: string }>(
      `insert into evidence.documents (source_id, external_id, document_type, title, published_at)
       values ($1, $2, '10-K', $3, '2026-03-01Z') returning id`,
      [source.rows[0]!.id, `decide-test-${run}`, `Annual report (decide ${run})`],
    );
    await pool.query(
      `insert into evidence.document_subjects (document_id, entity_id, role) values ($1, $2, 'issuer')`,
      [document.rows[0]!.id, companyId],
    );
    const version = await pool.query<{ id: string }>(
      `insert into evidence.document_versions (document_id, version_no, content_hash, raw_text)
       values ($1, 1, $2, $3) returning id`,
      [document.rows[0]!.id, `decide-hash-${run}`, CHUNK_TEXT],
    );
    documentVersionId = version.rows[0]!.id;
    await pool.query(
      `insert into evidence.document_chunks (document_version_id, chunk_index, text_content)
       values ($1, 0, $2)`,
      [version.rows[0]!.id, CHUNK_TEXT],
    );

    await plantFacts();
  });

  afterAll(async () => {
    if (!pool) return;
    await purge();
    await pool.query(`delete from research.translations where translated_text like 'Ελληνικά: %'`);
    await pool.end();
  });

  it('writes a thesis that links its run, its claims, its assumptions and its valuation', async () => {
    firstTransport = stub({});
    firstRunId = await research('2026-08-31', firstTransport);
    const runId = firstRunId;
    const result = await decideWith(runId, firstTransport);

    expect(result.reused).toBe(false);
    expect(result.valuationSkipped).toBeNull();
    expect(result.calculationRunId).not.toBeNull();
    expect(result.decisions.every((decision) => decision.status === 'approved')).toBe(true);
    expect(result.decisions).toHaveLength(Object.keys(GOOD_ASSUMPTIONS).length);

    // The gate: one thesis version, reaching all four ways at once.
    const { rows } = await pool.query<{
      research_run_id: string;
      verdict: string;
      version_no: number;
      claim_nodes: number;
      assumption_nodes: number;
      valuation_nodes: number;
    }>(
      `select tv.research_run_id, tv.verdict, tv.version_no,
              count(*) filter (where n.claim_id is not null)::int as claim_nodes,
              count(*) filter (where n.assumption_version_id is not null)::int as assumption_nodes,
              count(*) filter (where n.calculation_run_id is not null)::int as valuation_nodes
         from research.thesis_versions tv
         join research.thesis_nodes n on n.thesis_version_id = tv.id
        where tv.id = $1
        group by tv.id`,
      [result.thesisVersionId],
    );
    expect(rows[0]).toMatchObject({ research_run_id: runId, verdict: 'bullish' });
    expect(rows[0]!.claim_nodes).toBeGreaterThan(0);
    expect(rows[0]!.assumption_nodes).toBeGreaterThan(0);
    expect(rows[0]!.valuation_nodes).toBe(1);

    const edges = await pool.query<{ count: string }>(
      `select count(*)::text as count from research.thesis_edges e
         join research.thesis_nodes n on n.id = e.from_node_id
        where n.thesis_version_id = $1`,
      [result.thesisVersionId],
    );
    expect(Number(edges.rows[0]!.count)).toBe(2);

    // The assumption a node points at is approved, by policy, not by the model.
    const approved = await pool.query<{ status: string; approved_by: string; proposed_by: string }>(
      `select av.status, av.approved_by, av.proposed_by
         from research.thesis_nodes n
         join valuation.assumption_versions av on av.id = n.assumption_version_id
        where n.thesis_version_id = $1`,
      [result.thesisVersionId],
    );
    expect(approved.rows[0]).toMatchObject({
      status: 'approved',
      approved_by: 'policy',
      proposed_by: 'llm',
    });

    // The valuation names the run, the scenario, and every input it used.
    const calculation = await pool.query<{
      research_run_id: string;
      scenario_id: string;
      facts: number;
      assumptions: number;
    }>(
      `select cr.research_run_id, cr.scenario_id,
              count(*) filter (where i.fact_version_id is not null)::int as facts,
              count(*) filter (where i.assumption_version_id is not null)::int as assumptions
         from valuation.calculation_runs cr
         join valuation.calculation_run_inputs i on i.calculation_run_id = cr.id
        where cr.id = $1
        group by cr.id`,
      [result.calculationRunId],
    );
    expect(calculation.rows[0]).toMatchObject({
      research_run_id: runId,
      scenario_id: result.scenarioId,
    });
    expect(calculation.rows[0]!.facts).toBe(2);
    expect(calculation.rows[0]!.assumptions).toBe(4);
  });

  it('returns the thesis it already wrote instead of writing another', async () => {
    // The same run, not a fresh one: deciding promoted calculated facts, which
    // change the snapshot, so asking for a run "as of" the same date now yields
    // a different one. Re-deciding is what has to be idempotent here.
    const again = await decideWith(firstRunId, firstTransport);

    expect(again.reused).toBe(true);
    expect(again.nodeCount).toBe(3);

    const { rows } = await pool.query<{ count: string }>(
      `select count(*)::text as count from research.thesis_versions where research_run_id = $1`,
      [firstRunId],
    );
    expect(Number(rows[0]!.count)).toBe(1);
  });

  it('writes a second thesis for the same run on request, valued on the approvals it already had', async () => {
    const second = await decide(pool, { runId: firstRunId, calc, transport: firstTransport, apiKey: 'test-key', again: true });

    expect(second.reused).toBe(false);
    expect(second.calculationRunId).not.toBeNull();
    expect(second.decisions).toHaveLength(Object.keys(GOOD_ASSUMPTIONS).length);

    const { rows } = await pool.query<{ count: string }>(
      `select count(*)::text as count from research.thesis_versions where research_run_id = $1`,
      [firstRunId],
    );
    expect(Number(rows[0]!.count)).toBe(2);
  });

  it('bounds the valuation with the worse and the better end of every rate, as no fact of its own', async () => {
    const transport = stub({ spread: 0.2 });
    const sent: Record<string, unknown>[] = [];
    const watched: CalcFn = (method, inputs, currency) => {
      if (method === 'dcf') sent.push(inputs);
      return calc(method, inputs, currency);
    };
    const runId = await research('2026-08-09', transport);
    const result = await decide(pool, { runId, calc: watched, transport, apiKey: 'test-key' });

    const [base, low, high] = sent as { discount_rate: number; growth_rates: number[]; terminal_growth: number }[];
    expect(sent).toHaveLength(3);
    expect(low!.discount_rate).toBeCloseTo(base!.discount_rate * 1.2);
    expect(low!.growth_rates[0]).toBeCloseTo(base!.growth_rates[0]! * 0.8);
    expect(high!.discount_rate).toBeCloseTo(base!.discount_rate * 0.8);
    expect(high!.terminal_growth).toBeCloseTo(base!.terminal_growth * 1.2);
    expect(high!.growth_rates).toHaveLength(base!.growth_rates.length);

    const runs = async () =>
      (
        await pool.query<{ name: string; facts: number }>(
          `select s.name,
                  (select count(*)::int from evidence.fact_derivations d where d.calculation_run_id = cr.id) as facts
             from valuation.calculation_runs cr join valuation.scenarios s on s.id = cr.scenario_id
            where cr.research_run_id = $1 and cr.method = 'dcf' order by s.name`,
          [runId],
        )
      ).rows;
    const stored = await runs();
    expect(stored.map(({ name }) => name)).toEqual(['base', 'high', 'low']);
    expect(stored.filter(({ name }) => name !== 'base').every(({ facts }) => facts === 0)).toBe(true);

    // Asking again adds no case that is already there.
    await decide(pool, { runId, calc: watched, transport, apiKey: 'test-key' });
    expect(await runs()).toEqual(stored);
    expect(result.calculationRunId).not.toBeNull();
  });

  it('sets a valuation against a typed price, and the next valuation against the same one', async () => {
    const transport = stub({ spread: 0.2 });
    // The suite's engine marks its codes; the range is read by the real one.
    const plain: CalcFn = async (method, inputs, currency) => {
      const reply = (await calc(method, inputs, currency)) as { outputs: { code: string }[] };
      return {
        ...reply,
        outputs: reply.outputs.map((output) => ({ ...output, code: output.code.replace(`_${run}`, '') })),
      };
    };
    const decided = async (asOf: string) => {
      const runId = await research(asOf, transport);
      return (await decide(pool, { runId, calc: plain, transport, apiKey: 'test-key' })).calculationRunId!;
    };
    const check = async () => (await companyPage(pool, companyId))!.valuation!.check;
    const stored = async () =>
      (await pool.query(`select id from valuation.calculation_runs where subject_id = $1 and method = 'value_check'`, [companyId])).rowCount;

    const first = await decided('2026-08-10');
    expect(await check()).toEqual({ laterYearsShare: 0.7, pastYears: null, market: null });

    const market = {
      currency: 'USD', price_per_share: 10, shares_outstanding: 200e6, total_debt: 50e6,
      cash_and_equivalents: 20e6, price_date: '2026-12-24', price_source: 'https://example.com/quote',
    };
    await expect(
      checkValue(pool, { calculationRunId: first, calc: plain, market: { ...market, currency: 'AUD' } }),
    ).rejects.toThrow('no conversion');
    await checkValue(pool, { calculationRunId: first, calc: plain, market });
    const before = await stored();
    await checkValue(pool, { calculationRunId: first, calc: plain, market });
    expect(await stored()).toBe(before);
    expect((await check())!.market).toMatchObject({ price: 10, priceDate: '2026-12-24', wholeBusiness: 2_030e6 });

    const second = await decided('2026-08-11');
    expect(second).not.toBe(first);
    expect((await check())!.market).toMatchObject({ price: 10, source: 'https://example.com/quote' });
    const { rows } = await pool.query<{ inputs: Record<string, unknown> }>(
      `select input_snapshot->'inputs' as inputs from valuation.calculation_runs
        where subject_id = $1 and method = 'value_check' order by calculated_at desc limit 1`,
      [companyId],
    );
    expect(rows[0]!.inputs).toMatchObject({ value_low: 1_284_000_000, value_high: 1_284_000_000 });
  });

  it('refuses an out-of-band assumption and writes the thesis without a valuation', async () => {
    const transport = stub({ assumptions: { ...GOOD_ASSUMPTIONS, discount_rate: 0.9 } });
    const runId = await research('2026-08-30', transport);
    const result = await decideWith(runId, transport);

    const rejected = result.decisions.filter((decision) => decision.status === 'rejected');
    expect(rejected.map((decision) => decision.code)).toEqual(['discount_rate']);
    expect(rejected[0]!.reason).toContain('outside the allowed band');

    expect(result.calculationRunId).toBeNull();
    expect(result.valuationSkipped).toContain('discount_rate');

    // The refused value is on the record as refused, not quietly dropped.
    const stored = await pool.query<{ status: string }>(
      `select av.status from valuation.assumption_versions av
         join valuation.assumptions a on a.id = av.assumption_id
         join research.claims c on c.id = av.source_claim_id
        where a.subject_id = $1 and a.code = 'discount_rate' and c.run_id = $2`,
      [companyId, runId],
    );
    expect(stored.rows[0]!.status).toBe('rejected');

    // The refused revision is in no scenario.
    const scenario = await pool.query<{ count: string }>(
      `select count(*)::text as count from valuation.scenario_assumptions sa
         join valuation.scenarios s on s.id = sa.scenario_id
        where s.subject_id = $1 and sa.assumption_version_id = (
          select av.id from valuation.assumption_versions av
            join valuation.assumptions a on a.id = av.assumption_id
            join research.claims c on c.id = av.source_claim_id
           where a.subject_id = $1 and a.code = 'discount_rate' and c.run_id = $2)`,
      [companyId, runId],
    );
    expect(Number(scenario.rows[0]!.count)).toBe(0);

    const nodes = await pool.query<{ count: string }>(
      `select count(*)::text as count from research.thesis_nodes
        where thesis_version_id = $1 and calculation_run_id is not null`,
      [result.thesisVersionId],
    );
    expect(Number(nodes.rows[0]!.count)).toBe(0);
  });

  it('refuses a thesis node citing a finding the run never produced', async () => {
    const inventing = stub({
      assumptions: GOOD_ASSUMPTIONS,
      thesis: (context) => {
        const base = defaultThesis(context) as { nodes: { claim_key?: string | null }[] };
        base.nodes[0]!.claim_key = 'a_finding_nobody_made';
        return base;
      },
    });
    const runId = await research('2026-08-29', inventing);

    await expect(decideWith(runId, inventing)).rejects.toThrow(/which this run did not produce/);

    const { rows } = await pool.query<{ count: string }>(
      `select count(*)::text as count from research.thesis_versions where research_run_id = $1`,
      [runId],
    );
    expect(Number(rows[0]!.count)).toBe(0);
  });

  /** A new run over whatever is on file now; deciding an old one reads its own snapshot. */
  const freshRun = (asOfDate: string) => research(asOfDate, firstTransport);

  /** The two ratios the valuation asks the engine for, and the DCF inputs it then sends. */
  function engine(): { calc: CalcFn; dcf: () => Record<string, unknown> } {
    let dcf: Record<string, unknown> = {};
    return {
      dcf: () => dcf,
      calc: async (method, inputs, currency) => {
        if (method !== 'ratios') {
          if (method === 'dcf') dcf = inputs;
          return calc(method, inputs, currency);
        }
        const [code, from] =
          'total_debt' in inputs
            ? (['net_debt', ['total_debt', 'cash_and_equivalents']] as const)
            : (['free_cash_flow', ['operating_cash_flow', 'capital_expenditure']] as const);
        const value = (inputs[from[0]] as number) - (inputs[from[1]] as number);
        return {
          method,
          engine: 'ratios',
          engine_version: '1.0.0',
          currency,
          inputs,
          outputs: [{ code, name: code, value, unit: currency, inputs: [...from] }],
          detail: {},
        };
      },
    };
  }

  it('values from the latest year\'s cash flow after capex, not an older free cash flow', async () => {
    // 2025 already has a free cash flow of 76.4M; 2026 has only the two filed lines.
    await plantFacts(
      [
        ['operating_cash_flow', 100_000_000],
        ['capital_expenditure', 40_000_000],
      ],
      2026,
    );
    const stubbed = engine();
    const runId = await freshRun('2026-08-28');
    await decide(pool, { runId, calc: stubbed.calc, transport: firstTransport, apiKey: 'test-key' });

    expect(stubbed.dcf().base_cash_flow).toBe(60_000_000);
  });

  it('values nothing when the latest year has operating cash flow but no capex', async () => {
    await plantFacts([['operating_cash_flow', 120_000_000]], 2027);

    const runId = await freshRun('2026-08-27');
    const result = await decide(pool, { runId, calc, transport: firstTransport, apiKey: 'test-key' });

    expect(result.calculationRunId).toBeNull();
    expect(result.valuationSkipped).toMatch(/no capital_expenditure filed for the same year/);
  });

  it('bridges to equity with net debt from the latest balance carrying debt and cash', async () => {
    await plantFacts(
      [
        ['operating_cash_flow', 150_000_000],
        ['capital_expenditure', 50_000_000],
      ],
      2028,
    );
    await plantFacts(
      [
        ['total_debt', 300_000_000],
        ['cash_and_equivalents', 120_000_000],
      ],
      2028,
      'balance',
    );
    const stubbed = engine();
    const runId = await freshRun('2026-08-26');
    const result = await decide(pool, { runId, calc: stubbed.calc, transport: firstTransport, apiKey: 'test-key' });

    expect(result.calculationRunId).not.toBeNull();
    expect(stubbed.dcf().base_cash_flow).toBe(100_000_000);
    // Not the 35M planted for 2025: the bridge is the latest balance, 300M less 120M.
    expect(stubbed.dcf().net_debt).toBe(180_000_000);
    restatedRunId = runId;

    // The run names every filed figure underneath, not only the two ratios.
    const { rows } = await pool.query<{ role: string }>(
      `select role from valuation.calculation_run_inputs
        where calculation_run_id = $1 and fact_version_id is not null order by role`,
      [result.calculationRunId],
    );
    expect(rows.map((row) => row.role)).toEqual([
      'base_cash_flow',
      'capital_expenditure',
      'cash_and_equivalents',
      'net_debt',
      'operating_cash_flow',
      'total_debt',
    ]);
  });

  let restatedRunId: string;
  const netDebtOnRecord = async () =>
    (
      await pool.query<{ value: number }>(
        `select fv.numeric_value::float8 as value
           from evidence.facts f
           join evidence.fact_definitions fd on fd.id = f.fact_definition_id
           join evidence.fact_versions fv on fv.id = f.current_version_id
          where f.entity_id = $1 and fd.code = 'net_debt' and f.as_of_date = '2028-12-31'`,
        [companyId],
      )
    ).rows[0]?.value;

  it('carries restated capex and debt for the same dates into the next valuation', async () => {
    await plantFacts([['capital_expenditure', 140_000_000]], 2028);
    await plantFacts([['total_debt', 900_000_000]], 2028, 'balance');

    const stubbed = engine();
    const runId = await freshRun('2026-08-25');
    await decide(pool, { runId, calc: stubbed.calc, transport: firstTransport, apiKey: 'test-key' });

    expect(stubbed.dcf().base_cash_flow).toBe(10_000_000);
    expect(stubbed.dcf().net_debt).toBe(780_000_000);
    expect(await netDebtOnRecord()).toBe(780_000_000);
  });

  it('decides an old run on what that run saw, and leaves the current figures alone', async () => {
    const stubbed = engine();
    await decide(pool, { runId: restatedRunId, calc: stubbed.calc, transport: firstTransport, apiKey: 'test-key', again: true });

    expect(stubbed.dcf().net_debt).toBe(180_000_000);
    expect(await netDebtOnRecord()).toBe(780_000_000);
  });

  it('shows past years beside a valuation, and more of them once an older report fills a gap', async () => {
    const check = async () => {
      const valuation = (await companyPage(pool, companyId))!.valuation!;
      await checkValue(pool, { calculationRunId: valuation.calculationRunId, calc: engine().calc });
      return (await companyPage(pool, companyId))!.valuation!.check!.pastYears;
    };
    // 2027 has no building costs on file, so 2028 stands alone.
    expect(await check()).toBeNull();

    await plantFacts([['capital_expenditure', 150_000_000]], 2027);
    expect(await check()).toMatchObject({
      years: [
        { periodEnd: '2026-12-31', value: 60_000_000 },
        { periodEnd: '2027-12-31', value: -30_000_000 },
        { periodEnd: '2028-12-31', value: 10_000_000 },
      ],
      average: 40_000_000 / 3,
    });
  });

  it('values nothing on assumptions an earlier run had approved', async () => {
    const { projection_years: _dropped, ...partial } = GOOD_ASSUMPTIONS;
    const transport = stub({ assumptions: partial });
    const runId = await research('2026-08-24', transport);
    const result = await decide(pool, { runId, calc: engine().calc, transport, apiKey: 'test-key' });

    expect(result.valuationSkipped).toContain('projection_years');
    const members = async (scenarioId: string) =>
      (
        await pool.query<{ code: string }>(
          `select a.code from valuation.scenario_assumptions sa
             join valuation.assumptions a on a.id = sa.assumption_id
            where sa.scenario_id = $1 order by a.code`,
          [scenarioId],
        )
      ).rows.map((row) => row.code);
    expect(await members(result.scenarioId!)).toEqual(Object.keys(partial).sort());
  });

  it('gives a run dated before the filing nothing from it', async () => {
    await expect(research('2019-06-30', firstTransport)).rejects.toThrow(/nothing to research/);
  });

  it('asks once more for the Greek it refused, and leaves in English what fails twice', async () => {
    const clear = () => pool.query(`delete from research.translations where translated_text like 'Ελληνικά: %'`);
    await clear();
    const good = stub({});
    const never = 'Read off the disclosed debt terms.';
    const asked: string[] = [];
    const transport: Transport = async (url, init) => {
      const prompt = (JSON.parse(init.body) as { messages: { content: string }[] }).messages.at(-1)!.content;
      asked.push(prompt);
      const reply = await good(url, init);
      const first = !prompt.includes('was refused');
      // The first answer invents a year everywhere; the second only in one text.
      return { ...reply, body: reply.body.replace(/Ελληνικά: ([^"\\]*)/g, (all, english) => (first && english.startsWith('It runs')) || english === never ? `${all} 2031` : all) };
    };
    const result = await translateRun(pool, firstRunId, { transport, apiKey: 'test-key' });
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain('these numbers are not in the English: 2031');
    expect(asked[1]).not.toContain('The company operates');
    expect(result.left.map(({ text }) => text)).toEqual([never]);
    const driver = 'It runs the only conventional uranium mill in the country.';
    expect(await translationsOf(pool, [driver, never])).toEqual(new Map([[driver, `Ελληνικά: ${driver}`]]));

    // What is on record is not asked for again, unless the caller wants it replaced.
    expect(await translateRun(pool, firstRunId, { transport: good, apiKey: 'test-key' })).toMatchObject({ translated: 1, left: [] });
    await pool.query(`update research.translations set translated_text = 'Ελληνικά: παλιό' where source_text = $1`, [driver]);
    await translateRun(pool, firstRunId, { transport: good, apiKey: 'test-key', again: true });
    expect((await translationsOf(pool, [driver])).get(driver)).toBe(`Ελληνικά: ${driver}`);
    await clear();
  });

  describe('the pipeline', () => {
    const start = (asOfDate: string, transport: Transport, useCalc: CalcFn = engine().calc) =>
      runPipeline(pool, { companyId, recipe: CORE_RECIPE, asOfDate, transport, apiKey: 'test-key', calc: useCalc });
    const counted = (inner: Transport) => {
      const transport = Object.assign(
        (async (...args) => {
          // Whether the Greek is asked for depends on which tests ran before.
          if (!args[1].body.includes('You translate research notes')) transport.calls += 1;
          return inner(...args);
        }) as Transport,
        { calls: 0 },
      );
      return transport;
    };
    /**
     * The claims read the same in every run here, and now and then come in the
     * same order too. A stored review would then answer where a test counts on
     * the model being asked.
     */
    const forgetReviews = () =>
      pool.query(
        `delete from research.model_cache
          where request_body like '%You check research findings%' and request_body like '%White Mesa is the only%'`,
      );
    const claims = async (runId: string) =>
      (
        await pool.query<{ stored: number; keys: number }>(
          `select count(*)::int as stored, count(distinct claim_key)::int as keys
             from research.claims where run_id = $1`,
          [runId],
        )
      ).rows[0]!;

    it('answers two simultaneous starts with one run', async () => {
      // The models answer only once one of the two starts has come back. The run
      // is then still going when the other start meets it, on any machine.
      const answer = stub({});
      let release = () => {};
      const met = new Promise<void>((resolve) => (release = resolve));
      const transport: Transport = async (...args) => {
        await met;
        return answer(...args);
      };
      const starts = [start('2026-07-31', transport), start('2026-07-31', transport)] as const;
      void Promise.race(starts).then(release, release);
      const both = await Promise.all(starts);

      expect(both[0].research.runId).toBe(both[1].research.runId);
      expect(both.map(({ research }) => research.status).sort()).toEqual(['completed', 'running']);
      const worked = both.find(({ research }) => research.status === 'completed')!;
      expect(worked.stages.map(({ stage, status }) => `${stage} ${status}`)).toEqual([
        'verify completed',
        'facilities completed',
        'decide completed',
        'translate completed',
      ]);
      const shown = (await companyPage(pool, companyId))!;
      expect((await translationsOf(pool, [shown.thesis!.summary])).get(shown.thesis!.summary)).toBe(
        `Ελληνικά: ${shown.thesis!.summary}`,
      );
      const { stored, keys } = await claims(worked.research.runId);
      expect(stored).toBe(keys);
      const { rows } = await pool.query<{ modules: number }>(
        `select count(*)::int as modules from research.module_runs where run_id = $1`,
        [worked.research.runId],
      );
      expect(rows[0]!.modules).toBe(CORE_RECIPE.modules.length);
    });

    it('resumes a failed run without asking again for what it already has', async () => {
      const good = stub({});
      let broken = true;
      const transport = counted(async (url, init) => {
        if (broken && init.body.includes('Propose these inputs')) {
          return { status: 500, body: 'overloaded' };
        }
        return good(url, init);
      });
      await forgetReviews();
      await expect(start('2026-07-30', transport)).rejects.toThrow(/valuation_assumptions failed/);
      const callsBefore = transport.calls;
      const failed = (await recentRuns(pool, companyId, 1))[0]!;
      expect(failed).toMatchObject({ status: 'failed', failure: 'internal' });

      broken = false;
      const result = await retryPipeline(pool, failed.runId, { transport, apiKey: 'test-key', calc: engine().calc });
      expect(result.research?.runId).toBe(failed.runId);
      // The module that failed, the review of the claims, and the thesis.
      expect(transport.calls - callsBefore).toBe(3);
      expect(await runStatus(pool, failed.runId)).toMatchObject({ status: 'completed', failure: null });
      const { stored, keys } = await claims(failed.runId);
      expect(stored).toBe(keys);
    });

    it('refuses the writes of a worker whose run was taken over', async () => {
      const good = stub({});
      let runId = '';
      const stalled: Transport = async (url, init) => {
        await pool.query(`update research.runs set lease_token = gen_random_uuid() where id = $1`, [runId]);
        return good(url, init);
      };
      await expect(
        runPipeline(pool, {
          companyId,
          recipe: CORE_RECIPE,
          asOfDate: '2026-07-29',
          transport: stalled,
          apiKey: 'test-key',
          calc: engine().calc,
          onStart: (id) => (runId = id),
        }),
      ).rejects.toThrow(/taken over by another process/);
      expect((await claims(runId)).stored).toBe(0);
      // The run is the new owner's to finish, so the old one did not close it.
      expect((await runStatus(pool, runId))!.status).toBe('running');
      await pool.query(`update research.runs set lease_expires_at = now() - interval '1 second' where id = $1`, [runId]);
      expect((await runStatus(pool, runId))!.status).toBe('interrupted');
    });

    it('shows a decision that failed, and values the run when it is retried', async () => {
      const transport = stub({
        thesis: (context) => {
          if (broken) return { verdict: 'bullish', summary: 'x', confidence: 0.5, nodes: [], edges: [] };
          return defaultThesis(context);
        },
      });
      let broken = true;
      const { research, stages } = await start('2026-07-28', transport);
      expect(stages.slice(-2)).toMatchObject([
        { stage: 'decide', status: 'failed' },
        { stage: 'translate', status: 'skipped' },
      ]);
      const seen = (await runStatus(pool, research.runId))!;
      expect(seen.status).toBe('completed');
      expect(seen.stages.at(-1)).toMatchObject({ stage: 'decide', status: 'failed', failure: 'internal' });

      broken = false;
      const again = await retryPipeline(pool, research.runId, { transport, apiKey: 'test-key', calc: engine().calc });
      // Verification is done and stays done; only the decision runs again.
      expect(again.stages.map(({ status }) => status)).toEqual(['skipped', 'skipped', 'completed', 'completed']);
      const { rows } = await pool.query<{ calculation_run_id: string | null }>(
        `select calculation_run_id from research.thesis_versions where research_run_id = $1`,
        [research.runId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.calculation_run_id).not.toBeNull();
    });

    it('writes no thesis from findings nobody could review, and goes on when they are', async () => {
      const good = stub({});
      let down = true;
      const transport: Transport = async (url, init) =>
        down && init.body.includes('You check research findings')
          ? { status: 500, body: 'overloaded' }
          : good(url, init);
      await forgetReviews();
      const { research, stages } = await start('2026-07-26', transport);
      expect(stages.map(({ status }) => status)).toEqual(['failed', 'skipped', 'skipped', 'skipped']);

      down = false;
      const again = await retryPipeline(pool, research.runId, { transport, apiKey: 'test-key', calc: engine().calc });
      expect(again.stages.map(({ status }) => status)).toEqual(['completed', 'completed', 'completed', 'completed']);
    });

    it('keeps an assumption that rests on an earlier module\'s finding', async () => {
      const good = stub({});
      const transport: Transport = async (url, init) => {
        const answer = await good(url, init);
        const key = `financial_quality_finding_${run}`;
        if (!init.body.includes('Propose these inputs')) return answer;
        return { ...answer, body: answer.body.replaceAll(/source_claim_key\\":\\"[^\\"]+/g, `source_claim_key\\":\\"${key}`) };
      };
      const { research } = await start('2026-07-27', transport);
      const { rows } = await pool.query<{ key: string }>(
        `select c.claim_key as key from valuation.assumption_versions av
           join research.claims c on c.id = av.source_claim_id where c.run_id = $1`,
        [research.runId],
      );
      expect(rows).toHaveLength(Object.keys(GOOD_ASSUMPTIONS).length);
      expect(rows.every(({ key }) => key.includes('_finding_'))).toBe(true);
    });
  });
});
