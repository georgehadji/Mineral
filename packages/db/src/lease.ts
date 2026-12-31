import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { UUID } from '@mineral/domain';
import { CalcError } from './calc-client.ts';
import { SpendCapError } from './spend-repository.ts';

/**
 * Who is working on a run.
 *
 * A run is claimed in one statement, renewed while the work goes on, and every
 * write checks that the claim still stands. A process that stalls past its
 * lease may find another one doing the work; what it must not do is write.
 */

export const LEASE_SECONDS = 120;
const RENEW_MS = 30_000;

export class LeaseLostError extends Error {
  override readonly name = 'LeaseLostError';
  constructor(runId: UUID) {
    super(`run ${runId} was taken over by another process`);
  }
}

export interface Lease {
  runId: UUID;
  token: UUID;
  attempt: number;
}

export interface NewRun {
  companyId: UUID;
  recipeId: UUID;
  asOfDate: string;
  depth: string;
  snapshotId: UUID;
  idempotencyKey: string;
  userId: UUID | null;
}

/**
 * Creates the run or takes over one that failed or was abandoned. Null means
 * there is nothing to claim: it is completed, or someone is working on it.
 * Both halves are one statement, so of two callers exactly one gets the row.
 */
export async function claimRun(client: PoolClient, run: NewRun): Promise<Lease | null> {
  const token = randomUUID();
  const { rows } = await client.query<{ id: string; attempt: number }>(
    `insert into research.runs as r
       (subject_type, subject_id, recipe_id, as_of_date, depth_mode, status,
        snapshot_id, idempotency_key, started_at, user_id, lease_token, lease_expires_at)
     values ('company', $1, $2, $3, $4, 'running', $5, $6, now(), $7, $8,
             now() + make_interval(secs => $9))
     on conflict (idempotency_key) do update
       set status = 'running', attempt = r.attempt + 1, error = null, completed_at = null,
           lease_token = excluded.lease_token, lease_expires_at = excluded.lease_expires_at
       where r.status in ('failed', 'queued')
          or (r.status = 'running' and coalesce(r.lease_expires_at <= now(), true))
     returning id, attempt`,
    [
      run.companyId,
      run.recipeId,
      run.asOfDate,
      run.depth,
      run.snapshotId,
      run.idempotencyKey,
      run.userId,
      token,
      LEASE_SECONDS,
    ],
  );
  const row = rows[0];
  if (!row) return null;
  // Whatever the previous owner left half done is not being done any more.
  await client.query(
    `update research.module_runs
        set status = 'failed', completed_at = now(), error = $2::jsonb
      where run_id = $1 and status = 'running'`,
    [row.id, JSON.stringify({ reason: 'interrupted', message: 'the process running it stopped' })],
  );
  return { runId: row.id, token, attempt: row.attempt };
}

/**
 * Throws unless this process still holds the run. The lock lasts until the
 * caller's transaction ends, so a takeover waits for the write it would race.
 */
export async function holdLease(client: PoolClient, lease: Lease): Promise<void> {
  const { rowCount } = await client.query(
    `select 1 from research.runs
      where id = $1 and lease_token = $2 and status = 'running' for share`,
    [lease.runId, lease.token],
  );
  if (rowCount !== 1) throw new LeaseLostError(lease.runId);
}

/** The run's last write. Only the current holder can make it. */
export async function finishRun(
  pool: Pool,
  lease: Lease,
  status: 'completed' | 'failed',
  error: FailureRecord | null = null,
): Promise<void> {
  const { rowCount } = await pool.query(
    `update research.runs
        set status = $3, completed_at = now(), error = $4::jsonb,
            lease_token = null, lease_expires_at = null
      where id = $1 and lease_token = $2 and status = 'running'`,
    [lease.runId, lease.token, status, error && JSON.stringify(error)],
  );
  if (rowCount !== 1) throw new LeaseLostError(lease.runId);
}

/** Runs `work` while pushing the expiry forward, since one answer can take minutes. */
export async function whileRenewing<T>(renew: () => Promise<unknown>, work: () => Promise<T>): Promise<T> {
  // A missed beat is survivable, and the writes check the lease themselves.
  const timer = setInterval(() => void renew().catch(() => {}), RENEW_MS);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}

export const renewRun = (pool: Pool, lease: Lease) =>
  pool.query(
    `update research.runs set lease_expires_at = now() + make_interval(secs => $3)
      where id = $1 and lease_token = $2 and status = 'running'`,
    [lease.runId, lease.token, LEASE_SECONDS],
  );

// --- failures ---------------------------------------------------------------

export type FailureReason = 'spend_cap' | 'analytics' | 'interrupted' | 'internal';

export interface FailureRecord {
  /** What a page may say. The message beside it can quote internals. */
  reason: FailureReason;
  message: string;
}

export function describeFailure(error: unknown): FailureRecord {
  const message = error instanceof Error ? error.message : String(error);
  for (let at: unknown = error; at instanceof Error; at = at.cause) {
    if (at instanceof SpendCapError) return { reason: 'spend_cap', message };
    if (at instanceof CalcError) return { reason: 'analytics', message };
    if (at instanceof LeaseLostError) return { reason: 'interrupted', message };
  }
  return { reason: 'internal', message };
}
