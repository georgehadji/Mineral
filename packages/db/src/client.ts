import { Pool } from 'pg';
import type { PoolClient } from 'pg';

/**
 * SQL-first data access: queries are written as SQL, not generated. The schema
 * is the contract and its constraints do the enforcing.
 */
export function createPool(connectionString = process.env.DATABASE_URL): Pool {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  const pool = new Pool({ connectionString });
  // An idle connection the server drops -- a restart, a failover -- is emitted
  // here, and an 'error' nobody listens for ends the process. The pool has
  // already discarded the client; the next query opens another.
  pool.on('error', (error) => console.error(`database connection lost: ${error.message}`));
  return pool;
}

export type { Pool } from 'pg';

export async function inTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  // While checked out the client reports a dropped connection itself, besides
  // rejecting the query in flight. The rejection is the one that is handled.
  const onError = (error: Error) => {
    broken = error;
  };
  client.on('error', onError);
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch (rollbackError) {
      // The first error is the one worth reading. A connection that cannot
      // roll back is not one to hand to the next caller.
      broken = rollbackError as Error;
    }
    throw error;
  } finally {
    client.off('error', onError);
    client.release(broken);
  }
}
