/** Integration test. Needs a migrated PostgreSQL database; skipped without one. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createPool, type Pool } from './client.ts';
import {
  allowSignInAttempt,
  clearSignInAttempts,
  linkAccount,
  localOperator,
  unlinkAccount,
  userForAccount,
} from './account-repository.ts';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('accounts and users', () => {
  let pool: Pool;
  const run = randomUUID().slice(0, 8);
  const email = `account-${run}@example.test`;

  beforeAll(() => {
    pool = createPool(url);
  });
  afterAll(async () => {
    await pool.query(`delete from core.users where email = $1`, [email]);
    await clearSignInAttempts(pool, email);
    await pool.end();
  });

  it('gives an account a user only once the operator has linked it', async () => {
    const userId = await localOperator(pool, email);
    // Same address, never linked: this is the takeover the link exists to stop.
    expect(await userForAccount(pool, `stranger-${run}`)).toBeNull();

    expect(await linkAccount(pool, email, `auth-${run}`)).toBe(userId);
    expect(await userForAccount(pool, `auth-${run}`)).toBe(userId);

    await unlinkAccount(pool, `auth-${run}`);
    expect(await userForAccount(pool, `auth-${run}`)).toBeNull();
  });

  it('limits attempts on one address, sent together or not, until one succeeds', async () => {
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) => allowSignInAttempt(pool, i % 2 ? email : email.toUpperCase())),
    );
    expect(results.filter(Boolean)).toHaveLength(20);
    await clearSignInAttempts(pool, email);
    expect(await allowSignInAttempt(pool, email)).toBe(true);
  });
});
