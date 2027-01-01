import type { Pool } from 'pg';
import type { UUID } from '@mineral/domain';
import { CORE_RECIPE, DEEP_RECIPE } from '@mineral/research';
import type { CalcFn } from './calc-client.ts';
import { decide } from './decision-repository.ts';
import { describeFailure, LEASE_SECONDS, whileRenewing, type FailureRecord } from './lease.ts';
import { promoteFacilities } from './ontology-repository.ts';
import {
  ResearchRunError,
  runResearch,
  type RunResearchInput,
  type RunResearchResult,
  type Step,
} from './research-repository.ts';
import { translateRun } from './translation-repository.ts';
import { verifyRun } from './verification-repository.ts';

/**
 * Everything one request for research sets off: the run, then verification,
 * the sites it found, the decision, and the Greek for all of it. The web app and the command line both
 * call this, so a stage added here happens in both.
 *
 * The stages after the run each keep their own row. The run is finished and
 * immutable by then, and a decision that failed is a fact about the decision.
 */

export const STAGES = ['verify', 'facilities', 'decide', 'translate'] as const;
export type Stage = (typeof STAGES)[number];

export interface StageOutcome {
  stage: Stage;
  /** `skipped`: already done, being done elsewhere, or a stage it needs failed. */
  status: 'completed' | 'failed' | 'skipped';
  error?: FailureRecord;
  /** The original error, for the caller's log. */
  cause?: unknown;
}

export type PipelineInput = RunResearchInput & { calc?: CalcFn; analyticsUrl?: string };
type StageInput = Pick<PipelineInput, 'step' | 'transport' | 'apiKey' | 'cacheOnly' | 'calc' | 'analyticsUrl'>;

export interface PipelineResult {
  research: RunResearchResult;
  stages: StageOutcome[];
}

export async function runPipeline(pool: Pool, input: PipelineInput): Promise<PipelineResult> {
  const research = await runResearch(pool, input);
  // Someone else is on it, and will run the stages when the research is done.
  if (research.status !== 'completed') return { research, stages: [] };
  return { research, stages: await runStages(pool, research.runId, input) };
}

/** The stages a completed run still owes. Safe to call again: done stays done. */
export async function runStages(pool: Pool, runId: UUID, input: StageInput = {}): Promise<StageOutcome[]> {
  const step: Step = input.step ?? ((_name, fn) => fn());
  const work: Record<Stage, () => Promise<unknown>> = {
    verify: () => verifyRun(pool, runId, input),
    facilities: () => promoteFacilities(pool, runId),
    decide: () => decide(pool, { ...input, runId }),
    translate: () => translateRun(pool, runId, input),
  };

  const outcomes: StageOutcome[] = [];
  for (const stage of STAGES) {
    const outcome = await step(`stage:${stage}`, () => runStage(pool, runId, stage, work[stage]));
    outcomes.push(outcome);
    // The sites and the thesis both rest on claims verification may demote, and
    // a page shows none of the research until there is a thesis to translate.
    if ((stage === 'verify' || stage === 'decide') && !(await isDone(pool, runId, stage))) {
      const rest = STAGES.slice(STAGES.indexOf(stage) + 1);
      return [...outcomes, ...rest.map((skipped) => ({ stage: skipped, status: 'skipped' as const }))];
    }
  }
  return outcomes;
}

/**
 * Tries a run again, whichever part of it failed. A completed run goes on to
 * its unfinished stages. A failed one is asked for again with the same date and
 * recipe, which resumes it, or starts a new one if the evidence has changed.
 */
export async function retryPipeline(
  pool: Pool,
  runId: UUID,
  input: Omit<PipelineInput, 'recipe' | 'query' | 'companyId' | 'asOfDate'> = {},
): Promise<Partial<PipelineResult> & Pick<PipelineResult, 'stages'>> {
  const { rows } = await pool.query<{ status: string; subject_id: string; as_of_date: string; code: string }>(
    `select r.status, r.subject_id, r.as_of_date::text, rc.code
       from research.runs r join research.recipes rc on rc.id = r.recipe_id
      where r.id = $1`,
    [runId],
  );
  const run = rows[0];
  if (!run) throw new ResearchRunError(`no run with id ${runId}`);
  if (run.status === 'completed') {
    input.onStart?.(runId);
    return { stages: await runStages(pool, runId, input) };
  }
  const recipe = [CORE_RECIPE, DEEP_RECIPE].find((candidate) => candidate.id === run.code);
  if (!recipe) throw new ResearchRunError(`run ${runId} used the recipe ${run.code}, which no longer exists`);
  return runPipeline(pool, { ...input, companyId: run.subject_id, asOfDate: run.as_of_date, recipe });
}

async function runStage(
  pool: Pool,
  runId: UUID,
  stage: Stage,
  work: () => Promise<unknown>,
): Promise<StageOutcome> {
  const attempt = await claimStage(pool, runId, stage);
  if (attempt === null) return { stage, status: 'skipped' };
  const key = [runId, stage, attempt];
  const renew = () =>
    pool.query(
      `update research.run_stages set lease_expires_at = now() + make_interval(secs => $4)
        where run_id = $1 and stage = $2 and attempt = $3 and status = 'running'`,
      [...key, LEASE_SECONDS],
    );
  const finish = (status: 'completed' | 'failed', error: FailureRecord | null) =>
    pool.query(
      `update research.run_stages set status = $4, error = $5::jsonb, completed_at = now()
        where run_id = $1 and stage = $2 and attempt = $3`,
      [...key, status, error && JSON.stringify(error)],
    );

  try {
    await whileRenewing(renew, work);
  } catch (cause) {
    const error = describeFailure(cause);
    await finish('failed', error);
    return { stage, status: 'failed', error, cause };
  }
  await finish('completed', null);
  return { stage, status: 'completed' };
}

/** The next attempt's number, or null when the stage is done or in progress. */
async function claimStage(pool: Pool, runId: UUID, stage: Stage): Promise<number | null> {
  // Two claims compute the same attempt number and the primary key keeps one.
  const { rows } = await pool.query<{ attempt: number }>(
    `insert into research.run_stages (run_id, stage, attempt, lease_expires_at)
     select $1, $2, coalesce(max(attempt), 0) + 1, now() + make_interval(secs => $3)
       from research.run_stages where run_id = $1 and stage = $2
     having not coalesce(bool_or(status = 'completed'
                or (status = 'running' and lease_expires_at > now())), false)
     on conflict do nothing
     returning attempt`,
    [runId, stage, LEASE_SECONDS],
  );
  return rows[0]?.attempt ?? null;
}

async function isDone(pool: Pool, runId: UUID, stage: Stage): Promise<boolean> {
  const { rowCount } = await pool.query(
    `select 1 from research.run_stages where run_id = $1 and stage = $2 and status = 'completed'`,
    [runId, stage],
  );
  return (rowCount ?? 0) > 0;
}
