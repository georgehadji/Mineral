import type { Pool } from 'pg';
import type { UUID } from '@mineral/domain';
import { CalcResponseSchema, type CalcOutput } from '@mineral/schemas';
import { inTransaction } from './client.ts';
import type { CalcFn } from './calc-client.ts';
import { recordCalculation } from './calc-repository.ts';

/**
 * The lowest and the highest case of a valuation.
 *
 * Every rate is proposed with the range its author would still defend, and one
 * value at the middle of them reads like a measurement. So the engine runs
 * twice more over the same figures: once with each rate at its worse end, once
 * with each at its better. The years projected are no better or worse, and stay.
 *
 * It reads the stored valuation and nothing else, so a valuation from before
 * ranges existed gets its range the same way, with no model call.
 */
const CASES = [
  { name: 'low', description: 'Every rate at the worse end of its range', discount: 'max', growth: 'min' },
  { name: 'high', description: 'Every rate at the better end of its range', discount: 'min', growth: 'max' },
] as const;

/** Scenarios that bound a valuation and are not one themselves. */
export const RANGE_SCENARIOS: readonly string[] = CASES.map(({ name }) => name);

export interface ValuationCase {
  name: string;
  outputs: readonly CalcOutput[];
}

interface Rate {
  versionId: UUID;
  value: number;
  min: number;
  max: number;
}

/** Both cases, or none: one end without the other is not a range. */
export async function ensureValuationRange(
  pool: Pool,
  params: { calculationRunId: UUID; calc: CalcFn },
): Promise<ValuationCase[]> {
  const { rows } = await pool.query<{
    subject_id: string;
    research_run_id: string;
    scenario_id: string;
    membership_hash: string;
    currency: string;
    inputs: Record<string, unknown>;
  }>(
    `select cr.subject_id, cr.research_run_id, cr.scenario_id, s.membership_hash,
            cr.input_snapshot->>'currency' as currency, cr.input_snapshot->'inputs' as inputs
       from valuation.calculation_runs cr
       join valuation.scenarios s on s.id = cr.scenario_id
      where cr.id = $1 and cr.method = 'dcf' and cr.research_run_id is not null`,
    [params.calculationRunId],
  );
  const base = rows[0];
  if (!base) return [];

  const sources = await pool.query<{
    role: string;
    fact_version_id: string | null;
    assumption_version_id: string | null;
    value: number | null;
    min: number | null;
    max: number | null;
  }>(
    `select i.role, i.fact_version_id, i.assumption_version_id,
            av.value_numeric::float8 as value, av.min_value::float8 as min, av.max_value::float8 as max
       from valuation.calculation_run_inputs i
       left join valuation.assumption_versions av on av.id = i.assumption_version_id
      where i.calculation_run_id = $1`,
    [params.calculationRunId],
  );
  const facts: Record<string, UUID> = {};
  const supporting: Record<string, UUID> = {};
  const assumptions: Record<string, UUID> = {};
  const rates = new Map<string, Rate>();
  for (const { role, fact_version_id, assumption_version_id, value, min, max } of sources.rows) {
    if (fact_version_id) (role in base.inputs ? facts : supporting)[role] = fact_version_id;
    if (!assumption_version_id) continue;
    assumptions[role] = assumption_version_id;
    if (value === null || min === null || max === null || min > value || max < value) continue;
    rates.set(role, { versionId: assumption_version_id, value, min, max });
  }

  const discount = rates.get('discount_rate');
  const growth = rates.get('growth_rate');
  const terminal = rates.get('terminal_growth');
  const years = base.inputs.growth_rates;
  if (!discount || !growth || !terminal || !Array.isArray(years)) return [];
  // Cash that grows as fast as it is discounted is worth anything at all.
  if (discount.min <= terminal.max || growth.min <= -1) return [];

  const cases: ValuationCase[] = [];
  for (const { name, description, discount: d, growth: g } of CASES) {
    const scenarioId = await scenario(pool, { ...base, name, description }, Object.values(assumptions));
    const response = CalcResponseSchema.parse(
      await params.calc(
        'dcf',
        {
          ...base.inputs,
          discount_rate: discount[d],
          growth_rates: years.map(() => growth[g]),
          terminal_growth: terminal[g],
        },
        base.currency,
      ),
    );
    cases.push({ name, outputs: response.outputs });
    const stored = await pool.query(
      `select 1 from valuation.calculation_runs
        where scenario_id = $1 and input_snapshot->'inputs' = $2::jsonb and engine_version = $3 limit 1`,
      [scenarioId, JSON.stringify(response.inputs), response.engine_version],
    );
    if (stored.rows.length > 0) continue;
    await recordCalculation(pool, {
      subjectEntityId: base.subject_id,
      response,
      inputFactVersions: facts,
      supportingFactVersions: supporting,
      inputAssumptionVersions: assumptions,
      researchRunId: base.research_run_id,
      scenarioId,
      promote: false,
    });
  }
  return cases;
}

async function scenario(
  pool: Pool,
  base: { subject_id: UUID; research_run_id: UUID; membership_hash: string; name: string; description: string },
  members: readonly UUID[],
): Promise<UUID> {
  return inTransaction(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into valuation.scenarios
         (subject_type, subject_id, name, description, research_run_id, membership_hash)
       values ('company', $1, $2, $3, $4, $5)
       on conflict on constraint scenarios_membership_key do update set description = excluded.description
       returning id`,
      [base.subject_id, base.name, base.description, base.research_run_id, base.membership_hash],
    );
    const { id } = rows[0]!;
    await client.query(
      `insert into valuation.scenario_assumptions (scenario_id, assumption_id, assumption_version_id)
       select $1, av.assumption_id, av.id from valuation.assumption_versions av where av.id = any($2::uuid[])
       on conflict do nothing`,
      [id, members],
    );
    return id;
  });
}
