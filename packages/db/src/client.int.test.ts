/** Integration test. Needs a PostgreSQL database; skipped without one. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPool, inTransaction, type Pool } from './client.ts';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('a connection the server drops', () => {
  let pool: Pool;
  let admin: Pool;
  beforeAll(() => {
    pool = createPool(url);
    admin = createPool(url);
  });
  afterAll(async () => {
    await pool.end();
    await admin.end();
  });
  const pid = async (client: { query: Pool['query'] }) =>
    (await client.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]!.pid;

  it('does not end the process when idle, and the next query works', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const lost = new Promise((resolve) => pool.once('error', resolve));
    await admin.query('select pg_terminate_backend($1)', [await pid(pool)]);
    await lost;
    expect((await pool.query('select 1 as one')).rows).toEqual([{ one: 1 }]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('database connection lost'));
    log.mockRestore();
  });

  it('reports the failure that ended a transaction, not the rollback that followed', async () => {
    let dropped = 0;
    await expect(
      inTransaction(pool, async (client) => {
        dropped = await pid(client as unknown as Pool);
        await admin.query('select pg_terminate_backend($1)', [dropped]);
        await new Promise((resolve) => setTimeout(resolve, 100));
        throw new Error('the reason that matters');
      }),
    ).rejects.toThrow('the reason that matters');
    expect(await pid(pool)).not.toBe(dropped);
  });
});
