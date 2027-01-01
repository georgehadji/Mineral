import type { Pool, PoolClient } from 'pg';
import type { UUID } from '@mineral/domain';
import { inTransaction } from './client.ts';
import { factEpistemicStatus, type CalcResponse, type EpistemicStatus } from '@mineral/schemas';
import {
  currentFactVersion,
  ensureFactDefinitions,
  upsertFact,
  type FactPeriod,
} from './facts.ts';

/**
 * Calculation writes. A `CALCULATED` fact is only worth storing if it carries
 * the run that produced it and the revisions it was computed from: that chain
 * is what lets a reader click a ratio and reach the filing underneath it.
 *
 * Idempotence works the same way it does for ingestion. A value that already
 * matches the current revision writes no revision, and a changed one supersedes
 * rather than overwrites. The run row itself is written every time: a
 * calculation is an event, not a registry entry, and re-running with different
 * assumptions has to leave both attempts readable.
 */

export interface RecordCalculationInput {
  subjectEntityId: UUID;
  /** Parsed response of `POST /calc/{method}`. */
  response: CalcResponse;
  /**
   * The promoted fact revision that supplied each input code. Codes with no
   * entry -- assumptions, market data -- still reach the input snapshot, but
   * cannot be linked as derivation inputs, because they are not facts yet.
   */
  inputFactVersions?: Readonly<Record<string, UUID>>;
  /**
   * The approved assumption revisions that drove the run, by code. Kept apart
   * from fact revisions because they are a different kind of input: a fact is
   * something the world reported, an assumption is something someone decided,
   * and a reader asking "why this number" has to be able to tell them apart.
   * Codes need not be input codes of the method -- a projection is built from
   * a growth rate and a year count that the method never sees by those names.
   */
  inputAssumptionVersions?: Readonly<Record<string, UUID>>;
  /**
   * Reported revisions behind an input that was itself calculated, by the role
   * they played. Recorded on the run so its lineage is exact: a derived value
   * that came out unchanged keeps the edges of every run that produced it.
   */
  supportingFactVersions?: Readonly<Record<string, UUID>>;
  /** Slice of time the derived facts belong to. */
  period?: FactPeriod;
  researchRunId?: UUID | null;
  scenarioId?: UUID | null;
  /** False for a case that bounds a result: it is kept, and is no fact of its own. */
  promote?: boolean;
}

export interface RecordCalculationResult {
  calculationRunId: UUID;
  /** New revisions written and promoted. */
  promoted: number;
  /** Values already current, so nothing was written. */
  unchanged: number;
  /** Previously current revisions displaced by a changed result. */
  superseded: number;
  /** Derivation edges written, derived revision to input revision. */
  derivations: number;
  /** The fact revision holding each output. Empty when nothing was promoted. */
  outputVersions: Readonly<Record<string, UUID>>;
  /** What the promoted revisions are entitled to be called. */
  epistemicStatus: EpistemicStatus;
}

export async function recordCalculation(
  pool: Pool,
  input: RecordCalculationInput,
): Promise<RecordCalculationResult> {
  const { response } = input;
  // An output may be computed from another output of the same run (earnings
  // per share, then the price to earnings that uses it), so both count as
  // known input codes.
  const known = new Set([...Object.keys(response.inputs), ...response.outputs.map((o) => o.code)]);
  for (const output of response.outputs) {
    const unknown = output.inputs.filter((code) => !known.has(code));
    if (unknown.length > 0) {
      throw new Error(`${output.code} names inputs the run did not carry: ${unknown.join(', ')}`);
    }
  }

  return inTransaction(pool, async (client) => {
    const calculationRunId = await insertRun(client, input);
    await linkRunInputs(client, calculationRunId, input);

    const epistemicStatus = factEpistemicStatus({ extractionMethod: 'calculated', status: 'promoted' });
    // A result computed from a superseded figure is a true record of an old
    // calculation and a false statement of the current one. The run is kept;
    // the fact is not touched.
    if (input.promote === false || !(await inputsAreCurrent(client, input))) {
      return {
        calculationRunId, promoted: 0, unchanged: 0, superseded: 0, derivations: 0,
        outputVersions: {}, epistemicStatus,
      };
    }

    const knownAt = await inputsKnownAt(client, input);
    const definitionIds = await ensureFactDefinitions(
      client,
      response.outputs.map((output) => ({
        code: output.code,
        name: output.name,
        valueType: 'numeric' as const,
        canonicalUnit: output.unit,
        description: `Computed by the ${response.engine} engine, method ${response.method}`,
      })),
    );

    await withdraw(client, input);

    // Revisions produced by this run, so a later output can derive from an
    // earlier one. Methods that do this have to emit the input first.
    const sources = new Map<string, UUID>(Object.entries(input.inputFactVersions ?? {}));
    const outputVersions: Record<string, UUID> = {};
    let promoted = 0;
    let unchanged = 0;
    let superseded = 0;
    let derivations = 0;

    for (const output of response.outputs) {
      const definitionId = definitionIds.get(output.code);
      if (!definitionId) throw new Error(`no fact definition for code ${output.code}`);

      const factId = await upsertFact(client, input.subjectEntityId, definitionId, input.period ?? {});
      const currency = output.unit === response.currency ? response.currency : null;
      const current = await currentFactVersion(client, factId, {
        value: output.value,
        unit: output.unit,
        currency,
      });
      let versionId: UUID;

      if (current?.same) {
        unchanged += 1;
        versionId = current.id;
      } else {
        const { rows } = await client.query<{ id: string }>(
          `insert into evidence.fact_versions
             (fact_id, numeric_value, unit, currency, observed_at, extraction_method, known_at)
           values ($1, $2::numeric, $3, $4, now(), 'calculated', $5::date)
           returning id`,
          [
            factId,
            String(output.value),
            output.unit,
            currency,
            knownAt,
          ],
        );
        const written = rows[0]?.id;
        if (!written) throw new Error(`could not write a revision for fact ${factId}`);
        versionId = written;
        await client.query(`select evidence.promote_fact_version($1, 'system')`, [versionId]);
        promoted += 1;
        if (current) superseded += 1;
      }

      derivations += await linkDerivation(client, versionId, output.inputs, sources, calculationRunId);
      sources.set(output.code, versionId);
      outputVersions[output.code] = versionId;
    }

    return {
      calculationRunId,
      promoted,
      unchanged,
      superseded,
      derivations,
      outputVersions,
      epistemicStatus,
    };
  });
}

async function inputsAreCurrent(client: PoolClient, input: RecordCalculationInput): Promise<boolean> {
  const ids = [
    ...Object.values(input.inputFactVersions ?? {}),
    ...Object.values(input.supportingFactVersions ?? {}),
  ];
  const { rows } = await client.query(
    `select 1 from evidence.fact_versions fv
       join evidence.facts f on f.id = fv.fact_id
      where fv.id = any($1::uuid[]) and f.current_version_id is distinct from fv.id
      limit 1`,
    [ids],
  );
  return rows.length === 0;
}

async function insertRun(client: PoolClient, input: RecordCalculationInput): Promise<UUID> {
  const { response } = input;
  const { rows } = await client.query<{ id: string }>(
    `insert into valuation.calculation_runs
       (subject_type, subject_id, research_run_id, scenario_id,
        method, engine, engine_version, input_snapshot, output)
     values ('company', $1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)
     returning id`,
    [
      input.subjectEntityId,
      input.researchRunId ?? null,
      input.scenarioId ?? null,
      response.method,
      response.engine,
      response.engine_version,
      JSON.stringify({ currency: response.currency, inputs: response.inputs }),
      JSON.stringify({
        outputs: response.outputs,
        not_meaningful: response.not_meaningful ?? [],
        detail: response.detail,
      }),
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('could not record the calculation run');
  return id;
}

/**
 * The day a result could first have been worked out: when the last of its
 * inputs became known, and not before the date of the run that made the
 * assumptions in it. Null when any input's day is unknown.
 */
async function inputsKnownAt(client: PoolClient, input: RecordCalculationInput): Promise<string | null> {
  const { rows } = await client.query<{ known_at: string | null }>(
    `select case when bool_or(fv.known_at is null) then null
                 else greatest(max(fv.known_at),
                               (select as_of_date from research.runs where id = $2)) end::text as known_at
       from evidence.fact_versions fv where fv.id = any($1::uuid[])`,
    [
      [...Object.values(input.inputFactVersions ?? {}), ...Object.values(input.supportingFactVersions ?? {})],
      input.inputAssumptionVersions ? (input.researchRunId ?? null) : null,
    ],
  );
  return rows[0]?.known_at ?? null;
}

/**
 * A figure the engine now says means nothing on these inputs, where an earlier
 * version returned a number: a return on negative equity, say. The revision is
 * kept, rejected, and the fact has no current value until one makes sense.
 */
async function withdraw(client: PoolClient, input: RecordCalculationInput): Promise<void> {
  const codes = (input.response.not_meaningful ?? []).map(({ code }) => code);
  if (codes.length === 0) return;
  const { periodStart = null, periodEnd = null, asOfDate = null } = input.period ?? {};
  const { rows } = await client.query<{ version_id: string }>(
    `update evidence.facts f set current_version_id = null
       from evidence.fact_definitions fd, evidence.fact_versions fv
      where fd.id = f.fact_definition_id and fv.id = f.current_version_id
        and fv.extraction_method = 'calculated'
        and f.entity_id = $1 and fd.code = any($2::text[])
        and f.period_start is not distinct from $3::date
        and f.period_end is not distinct from $4::date
        and f.as_of_date is not distinct from $5::date
      returning fv.id as version_id`,
    [input.subjectEntityId, codes, periodStart, periodEnd, asOfDate],
  );
  await client.query(
    `update evidence.fact_versions
        set status = 'rejected', effective_to = coalesce(effective_to, now())
      where id = any($1::uuid[])`,
    [rows.map((row) => row.version_id)],
  );
}

/** Queryable lineage: which revisions fed the run, whatever it produced. */
async function linkRunInputs(
  client: PoolClient,
  calculationRunId: UUID,
  input: RecordCalculationInput,
): Promise<void> {
  for (const [code, factVersionId] of Object.entries(input.inputFactVersions ?? {})) {
    if (!(code in input.response.inputs)) continue;
    await client.query(
      `insert into valuation.calculation_run_inputs (calculation_run_id, fact_version_id, role)
       values ($1, $2, $3) on conflict do nothing`,
      [calculationRunId, factVersionId, code],
    );
  }
  for (const [role, factVersionId] of Object.entries(input.supportingFactVersions ?? {})) {
    await client.query(
      `insert into valuation.calculation_run_inputs (calculation_run_id, fact_version_id, role)
       values ($1, $2, $3) on conflict do nothing`,
      [calculationRunId, factVersionId, role],
    );
  }
  for (const [code, assumptionVersionId] of Object.entries(input.inputAssumptionVersions ?? {})) {
    await client.query(
      `insert into valuation.calculation_run_inputs
         (calculation_run_id, assumption_version_id, role)
       values ($1, $2, $3) on conflict do nothing`,
      [calculationRunId, assumptionVersionId, code],
    );
  }
}

async function linkDerivation(
  client: PoolClient,
  derivedVersionId: UUID,
  inputCodes: readonly string[],
  sources: ReadonlyMap<string, UUID>,
  calculationRunId: UUID,
): Promise<number> {
  const inputVersionIds = [
    ...new Set(inputCodes.map((code) => sources.get(code)).filter((id): id is UUID => Boolean(id))),
  ].filter((id) => id !== derivedVersionId);
  if (inputVersionIds.length === 0) return 0;

  const { rowCount } = await client.query(
    `insert into evidence.fact_derivations
       (derived_fact_version_id, input_fact_version_id, calculation_run_id)
     select $1, input_id, $3 from unnest($2::uuid[]) as input_id
     on conflict do nothing`,
    [derivedVersionId, inputVersionIds, calculationRunId],
  );
  return rowCount ?? 0;
}
