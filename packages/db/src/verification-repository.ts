import type { Pool, PoolClient } from 'pg';
import type { UUID } from '@mineral/domain';
import {
  renderReview,
  REVIEW_SYSTEM,
  reviewBatches,
  reviewChecks,
  ReviewSchema,
  verifyClaims,
  type CheckResult,
  type VerifiableClaim,
  type VerifiableEvidence,
  type VerificationVerdict,
} from '@mineral/research';
import { inTransaction } from './client.ts';
import { callModel, type CallModelInput } from './model-repository.ts';
import { utcDay } from './visible.ts';

/**
 * Verification (report J.7). It reads what a run wrote, applies the
 * deterministic rules in packages/research, has a second model read each claim
 * against its evidence, records every check, and demotes the claims that failed.
 *
 * It runs against stored rows rather than module output on purpose. The
 * runtime already refuses a bad citation on the way in; this pass can be run
 * again next year, against a claim whose source document has since changed, and
 * give an answer that is still checkable.
 */

export interface VerificationResult {
  verificationRunId: UUID;
  runId: UUID;
  overall: 'passed' | 'warnings' | 'failed';
  claimsChecked: number;
  checks: CheckResult[];
  /** Claims demoted to CONTRADICTED by this pass. */
  contradicted: UUID[];
  /** Claims demoted to UNSUPPORTED by this pass. */
  unsupported: UUID[];
}

export class VerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VerificationError';
  }
}

interface ClaimRow {
  claim_id: string;
  claim_key: string;
  claim_type: string;
  statement: string;
  epistemic_status: string;
  authored_status: string;
  evidence_role: string | null;
  fact_name: string | null;
  chunk_id: string | null;
  fact_version_id: string | null;
  quote_excerpt: string | null;
  text_content: string | null;
  source_tier: number | null;
  fact_value: string | null;
  fact_unit: string | null;
  fact_currency: string | null;
  period_end: string | null;
}

/**
 * One row per claim per citation, folded into claims in memory. A claim with no
 * evidence still appears, with an empty evidence list, because "cites nothing"
 * is a verdict the rules have to be able to reach.
 */
async function loadClaims(pool: Pool, runId: UUID): Promise<VerifiableClaim[]> {
  const { rows } = await pool.query<ClaimRow>(
    `select c.id as claim_id, c.claim_key, c.claim_type, c.statement, c.epistemic_status,
            coalesce((select to_status from research.claim_status_events e
                       where e.claim_id = c.id and to_status not in ('CONTRADICTED', 'UNSUPPORTED')
                       order by seq desc limit 1), c.epistemic_status) as authored_status,
            ce.evidence_role, fd.name as fact_name,
            ce.chunk_id, ce.fact_version_id, ce.quote_excerpt,
            dc.text_content, s.source_tier,
            coalesce(fv.numeric_value::text, fv.text_value, fv.boolean_value::text,
                     fv.date_value::text, fv.json_value::text) as fact_value,
            fv.unit as fact_unit, fv.currency as fact_currency,
            -- What the cited evidence is about: the cited fact's own period
            -- first, then the publication date of the cited filing.
            coalesce(f.period_end::text, f.as_of_date::text, ${utcDay('d.published_at')}::text) as period_end
       from research.claims c
       left join research.claim_evidence ce on ce.claim_id = c.id
       left join evidence.document_chunks dc on dc.id = ce.chunk_id
       left join evidence.document_versions dv on dv.id = ce.document_version_id
       left join evidence.documents d on d.id = dv.document_id
       left join evidence.sources s on s.id = d.source_id
       left join evidence.fact_versions fv on fv.id = ce.fact_version_id
       left join evidence.facts f on f.id = fv.fact_id
       left join evidence.fact_definitions fd on fd.id = f.fact_definition_id
      where c.run_id = $1
      -- The ids settle ties: a review replays only when its text is identical.
      order by c.created_at, c.id, ce.created_at, ce.id`,
    [runId],
  );

  const claims = new Map<string, VerifiableClaim>();
  for (const row of rows) {
    let claim = claims.get(row.claim_id);
    if (!claim) {
      claim = {
        claimId: row.claim_id,
        claimKey: row.claim_key,
        claimType: row.claim_type,
        statement: row.statement,
        status: row.epistemic_status,
        authoredStatus: row.authored_status,
        evidence: [],
      };
      claims.set(row.claim_id, claim);
    }
    if (row.chunk_id === null && row.fact_version_id === null) continue;
    const evidence: VerifiableEvidence = {
      chunkId: row.chunk_id,
      factVersionId: row.fact_version_id,
      quote: row.quote_excerpt,
      chunkText: row.text_content,
      sourceTier: row.source_tier,
      factValue: row.fact_value,
      factUnit: row.fact_unit,
      factCurrency: row.fact_currency,
      periodEnd: row.period_end,
      factName: row.fact_name,
      role: row.evidence_role ?? undefined,
    };
    claim.evidence.push(evidence);
  }
  return [...claims.values()];
}

/** Every passage in the run's frozen snapshot: what its claims could have cited. */
async function loadPassages(pool: Pool, runId: UUID): Promise<string[]> {
  const { rows } = await pool.query<{ text_content: string }>(
    `select dc.text_content
       from research.runs r
       join research.snapshots s on s.id = r.snapshot_id
       cross join lateral jsonb_array_elements_text(s.manifest -> 'chunkIds') as cited(chunk_id)
       join evidence.document_chunks dc on dc.id = cited.chunk_id::uuid
      where r.id = $1`,
    [runId],
  );
  return rows.map((row) => row.text_content);
}

export type ReviewOptions = Pick<CallModelInput<unknown>, 'transport' | 'apiKey' | 'anthropicApiKey' | 'cacheOnly'>;

/** Long enough for the model's thinking and a sentence on every claim. */
const REVIEW_MAX_TOKENS = 16_000;

/**
 * Has the reviewing model read every claim. All of it or nothing: a batch that
 * failed fails the verification, because a claim nobody read must not look like
 * one that passed. The batches that did answer are stored, so trying again pays
 * only for the one that did not.
 */
async function reviewClaims(
  pool: Pool,
  runId: UUID,
  subject: string,
  claims: readonly VerifiableClaim[],
  options: ReviewOptions,
): Promise<CheckResult[]> {
  const settled = await Promise.allSettled(
    reviewBatches(claims).map(async (batch) => {
      const { value, model } = await callModel(pool, {
        transport: options.transport,
        apiKey: options.apiKey,
        anthropicApiKey: options.anthropicApiKey,
        cacheOnly: options.cacheOnly,
        task: 'verification',
        system: REVIEW_SYSTEM,
        user: renderReview(subject, batch),
        schema: ReviewSchema,
        maxTokens: REVIEW_MAX_TOKENS,
        accept: (review) => void reviewChecks(batch, review, ''),
        researchRunId: runId,
      });
      return reviewChecks(batch, value, model);
    }),
  );
  return settled.flatMap((outcome) => {
    if (outcome.status === 'rejected') throw outcome.reason;
    return outcome.value;
  });
}

export async function verifyRun(
  pool: Pool,
  runId: UUID,
  options: ReviewOptions = {},
): Promise<VerificationResult> {
  const { rows: runRows } = await pool.query<{ subject: string }>(
    `select coalesce(co.legal_name, r.subject_id::text) as subject
       from research.runs r left join core.companies co on co.id = r.subject_id
      where r.id = $1`,
    [runId],
  );
  if (!runRows[0]) throw new VerificationError(`no run with id ${runId}`);

  const [claims, passages] = await Promise.all([loadClaims(pool, runId), loadPassages(pool, runId)]);
  const reviews = await reviewClaims(pool, runId, runRows[0].subject, claims, options);
  const verdict = verifyClaims(claims, passages, reviews);

  const verificationRunId = await inTransaction(pool, async (client) => {
    const id = await openVerificationRun(client, runId, verdict, claims.length);
    const checkIds = await recordChecks(client, id, verdict.checks);
    await applyVerdict(client, claims, verdict, checkIds);
    return id;
  });

  return {
    verificationRunId,
    runId,
    overall: verdict.overall,
    claimsChecked: claims.length,
    checks: verdict.checks,
    contradicted: verdict.contradicted,
    unsupported: verdict.unsupported,
  };
}

async function openVerificationRun(
  client: PoolClient,
  runId: UUID,
  verdict: VerificationVerdict,
  claimsChecked: number,
): Promise<UUID> {
  const summary = {
    claimsChecked,
    passed: verdict.checks.filter((check) => check.status === 'passed').length,
    failed: verdict.checks.filter((check) => check.status === 'failed').length,
    skipped: verdict.checks.filter((check) => check.status === 'skipped').length,
    contradicted: verdict.contradicted.length,
    unsupported: verdict.unsupported.length,
  };
  const { rows } = await client.query<{ id: string }>(
    `insert into research.verification_runs
       (research_run_id, target_type, target_id, overall_status, completed_at, summary)
     values ($1, 'research_run', $1, $2, now(), $3::jsonb)
     returning id`,
    [runId, verdict.overall, JSON.stringify(summary)],
  );
  const id = rows[0]?.id;
  if (!id) throw new VerificationError('could not open the verification run');
  return id;
}

/** Returns the first failing check per claim, which is what a status event cites. */
async function recordChecks(
  client: PoolClient,
  verificationRunId: UUID,
  checks: CheckResult[],
): Promise<Map<string, { id: UUID; message: string }>> {
  const firstFailure = new Map<string, { id: UUID; message: string }>();
  for (const check of checks) {
    const { rows } = await client.query<{ id: string }>(
      `insert into research.verification_checks
         (verification_run_id, check_type, status, severity, claim_id, message, evidence)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb)
       returning id`,
      [
        verificationRunId,
        check.type,
        check.status,
        check.severity,
        check.claimId,
        check.message,
        JSON.stringify(check.evidence),
      ],
    );
    const id = rows[0]?.id;
    if (!id) throw new VerificationError(`could not record a ${check.type} check`);
    const serious = check.status === 'failed' && (check.severity === 'error' || check.severity === 'critical');
    if (serious && !firstFailure.has(check.claimId)) {
      firstFailure.set(check.claimId, { id, message: check.message });
    }
  }
  return firstFailure;
}

/**
 * Gives each claim the status its checks earned: CONTRADICTED where another
 * claim disagrees, UNSUPPORTED where its own evidence does not bear it out. The
 * status history is written by a trigger on the claims table, so the event
 * already exists by the time this returns; what it does not know is who changed
 * the status and why, and that is filled in here against the newest event.
 *
 * A claim an earlier pass demoted and this one clears gets back the status its
 * author gave it. Only verification's own demotion is undone: a status somebody
 * else set afterwards is not this pass's to change.
 *
 * Promotion is deliberately absent. Report G gives the validator the authority
 * to assign VERIFIED, but invariant C.7 forbids any claim authored by a model
 * from holding that status, so promoting one in place is not possible: it would
 * have to be a new system-authored claim superseding the model's. Nothing reads
 * VERIFIED yet, so that waits for the phase that does.
 */
async function applyVerdict(
  client: PoolClient,
  claims: readonly VerifiableClaim[],
  verdict: VerificationVerdict,
  checkIds: Map<string, { id: UUID; message: string }>,
): Promise<void> {
  const contradicted = new Set(verdict.contradicted);
  const unsupported = new Set(verdict.unsupported);
  for (const { claimId, status } of claims) {
    if (contradicted.has(claimId) || unsupported.has(claimId)) {
      const failure = checkIds.get(claimId);
      await setStatus(
        client,
        claimId,
        unsupported.has(claimId) ? 'UNSUPPORTED' : 'CONTRADICTED',
        failure?.message ?? 'failed verification',
        failure?.id ?? null,
      );
    } else if (status === 'CONTRADICTED' || status === 'UNSUPPORTED') {
      const { rows } = await client.query<{ changed_by: string; original: string | null }>(
        `select changed_by,
                (select to_status from research.claim_status_events
                  where claim_id = $1 and to_status not in ('CONTRADICTED', 'UNSUPPORTED')
                  order by seq desc limit 1) as original
           from research.claim_status_events
          where claim_id = $1 order by seq desc limit 1`,
        [claimId],
      );
      const last = rows[0];
      if (last?.changed_by !== 'verification' || !last.original) continue;
      await setStatus(client, claimId, last.original, 'passed a later verification', null);
    }
  }
}

async function setStatus(
  client: PoolClient,
  claimId: UUID,
  status: string,
  reason: string,
  checkId: UUID | null,
): Promise<void> {
  const { rowCount } = await client.query(
    `update research.claims set epistemic_status = $2 where id = $1 and epistemic_status <> $2`,
    [claimId, status],
  );
  if (!rowCount) return;
  await client.query(
    `update research.claim_status_events
        set changed_by = 'verification', verification_check_id = $2, reason = $3
      where id = (
        select id from research.claim_status_events
         where claim_id = $1 order by seq desc limit 1
      )`,
    [claimId, checkId, reason],
  );
}

/** The most recent completed run for a subject, which is what a CLI wants. */
export async function latestRunFor(pool: Pool, companyId: UUID): Promise<UUID | null> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from research.runs
      where subject_id = $1 and status = 'completed'
      order by requested_at desc limit 1`,
    [companyId],
  );
  return rows[0]?.id ?? null;
}
