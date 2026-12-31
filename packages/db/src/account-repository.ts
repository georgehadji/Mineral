import type { Pool } from 'pg';
import type { UUID } from '@mineral/domain';

/**
 * Where a Better Auth account meets the domain's `core.users` row.
 *
 * The link is an id the operator wrote, not a shared email address. Nothing
 * verifies an address at sign-up, so matching on it let whoever registered an
 * address first act as the person it belongs to.
 */

export async function userForAccount(pool: Pool, authUserId: string): Promise<UUID | null> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from core.users where auth_user_id = $1`,
    [authUserId],
  );
  return rows[0]?.id ?? null;
}

/** The operator approving an account. Only the user CLI calls this. */
export async function linkAccount(pool: Pool, email: string, authUserId: string): Promise<UUID> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into core.users (email, auth_user_id) values ($1, $2)
     on conflict (email) do update set auth_user_id = excluded.auth_user_id, updated_at = now()
     returning id`,
    [email, authUserId],
  );
  return rows[0]!.id;
}

/** Withdraws access. The user row stays: past runs name it. */
export async function unlinkAccount(pool: Pool, authUserId: string): Promise<void> {
  await pool.query(
    `update core.users set auth_user_id = null, updated_at = now() where auth_user_id = $1`,
    [authUserId],
  );
}

/** The row for MINERAL_LOCAL_OPERATOR, whose address the operator typed. */
export async function localOperator(pool: Pool, email: string): Promise<UUID> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into core.users (email) values ($1)
     on conflict (email) do update set updated_at = now()
     returning id`,
    [email],
  );
  return rows[0]!.id;
}

const ATTEMPTS = 20;
const WINDOW_MINUTES = 15;

/**
 * One sign-in attempt against an address, counted in a single statement so
 * attempts sent together cannot all read the same count. The limit is well
 * above what a person mistypes and far below what guessing needs.
 */
export async function allowSignInAttempt(pool: Pool, email: string): Promise<boolean> {
  await pool.query(
    `delete from public.auth_sign_in_attempts
      where window_started_at < now() - make_interval(mins => $1)`,
    [WINDOW_MINUTES],
  );
  const { rows } = await pool.query<{ count: number }>(
    `insert into public.auth_sign_in_attempts (email, count) values ($1, 1)
     on conflict (email) do update set count = auth_sign_in_attempts.count + 1
     returning count`,
    [email.trim().toLowerCase()],
  );
  return rows[0]!.count <= ATTEMPTS;
}

export async function clearSignInAttempts(pool: Pool, email: string): Promise<void> {
  await pool.query(`delete from public.auth_sign_in_attempts where email = $1`, [
    email.trim().toLowerCase(),
  ]);
}
