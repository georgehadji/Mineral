import type { Pool, PoolClient } from 'pg';
import type { UUID } from '@mineral/domain';
import { inTransaction } from './client.ts';

/**
 * The daily cap on what model calls may cost, across every user and every CLI.
 *
 * It sits at the call rather than at the start of a run because a run is many
 * calls: a cap checked once at the start is a cap a single run can walk past.
 * Each call reserves the most it could cost, and the reservation is replaced
 * by what the provider reports.
 */

export const DEFAULT_DAILY_SPEND_USD = 1;

/** Long enough for any call to finish; past it a reservation is taken as spent. */
const IN_FLIGHT_MINUTES = 10;
const RETRY_MS = 1000;

export class SpendCapError extends Error {
  override readonly name = 'SpendCapError';
}

export function dailySpendCap(raw = process.env.MINERAL_DAILY_SPEND_USD): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_DAILY_SPEND_USD;
  if (raw.trim().toLowerCase() === 'none') return Infinity;
  const cap = Number(raw);
  // A typo must not read as "no limit", which has its own word.
  if (!Number.isFinite(cap) || cap < 0) {
    throw new Error(`MINERAL_DAILY_SPEND_USD must be an amount in dollars or "none", not "${raw}"`);
  }
  return cap;
}

const today = (): string => new Date().toISOString().slice(0, 10);

export interface ReserveOptions {
  capUsd?: number;
  /** UTC day, YYYY-MM-DD. */
  day?: string;
  /** How long to wait for calls in flight to settle below their reservation. */
  waitMs?: number;
}

/**
 * Reserves an amount or throws. Calls in flight hold more than they will cost,
 * so when only their reservations stand in the way this waits for them instead
 * of refusing a call the budget can afford.
 */
export async function reserveSpend(
  pool: Pool,
  amountUsd: number,
  options: ReserveOptions = {},
): Promise<UUID> {
  const cap = options.capUsd ?? dailySpendCap();
  const day = options.day ?? today();
  const deadline = Date.now() + (options.waitMs ?? 5 * 60_000);

  for (;;) {
    const attempt = await inTransaction(pool, async (client) => {
      await client.query(`select pg_advisory_xact_lock(hashtext('research.spend_ledger'))`);
      const { rows } = await client.query<{ spent: number; in_flight: number }>(
        `select coalesce(sum(amount_usd) filter (where not live), 0)::float8 as spent,
                coalesce(sum(amount_usd) filter (where live), 0)::float8 as in_flight
           from (select amount_usd,
                        not settled and created_at > now() - make_interval(mins => $2) as live
                   from research.spend_ledger where spent_on = $1::date) l`,
        [day, IN_FLIGHT_MINUTES],
      );
      const { spent, in_flight: inFlight } = rows[0]!;
      if (spent + inFlight + amountUsd <= cap) {
        const inserted = await client.query<{ id: string }>(
          `insert into research.spend_ledger (spent_on, amount_usd) values ($1::date, $2) returning id`,
          [day, amountUsd.toFixed(8)],
        );
        return { id: inserted.rows[0]!.id, spent, canWait: false };
      }
      return { id: null, spent, canWait: inFlight > 0 && spent + amountUsd <= cap };
    });
    if (attempt.id) return attempt.id;
    if (!attempt.canWait || Date.now() >= deadline) {
      throw new SpendCapError(
        `daily model budget reached: $${attempt.spent.toFixed(2)} of $${cap.toFixed(2)} is spent and this ` +
          `call could cost up to $${amountUsd.toFixed(2)}. It resets at 00:00 UTC; ` +
          'MINERAL_DAILY_SPEND_USD changes it.',
      );
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
}

/** Replaces a reservation with the real cost. A null cost is unknown: it stands. */
export async function settleSpend(
  client: Pool | PoolClient,
  id: UUID,
  costUsd: number | null,
): Promise<void> {
  await client.query(
    `update research.spend_ledger
        set amount_usd = coalesce($2::numeric, amount_usd), settled = true
      where id = $1`,
    [id, costUsd],
  );
}

/** What today has cost so far, counting a call in flight at its reservation. */
export async function spentToday(client: Pool | PoolClient, day = today()): Promise<number> {
  const { rows } = await client.query<{ spent: number }>(
    `select coalesce(sum(amount_usd), 0)::float8 as spent
       from research.spend_ledger where spent_on = $1::date`,
    [day],
  );
  return rows[0]!.spent;
}
