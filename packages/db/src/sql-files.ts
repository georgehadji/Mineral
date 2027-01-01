import { readdirSync, readFileSync } from 'node:fs';
import type { Client } from 'pg';

const dir = (path: string) => new URL(`../${path}/`, import.meta.url);

const sqlFiles = (path: string) =>
  readdirSync(dir(path))
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => ({ file, sql: readFileSync(new URL(file, dir(path)), 'utf8') }));

const run = async (db: Client, file: string, sql: string) => {
  await db.query(sql).catch((error: Error) => {
    throw new Error(`${file}: ${error.message}`);
  });
};

/** Every migration's up half, in order. Each file is one implicit transaction. */
export async function applyMigrations(db: Client): Promise<void> {
  for (const { file, sql } of sqlFiles('migrations')) await run(db, file, sql.split('-- migrate:down')[0]!);
}

/** Every seed, in order. Running them again adds nothing. Returns the entities there are after. */
export async function applySeeds(db: Client): Promise<number> {
  for (const { file, sql } of sqlFiles('seeds')) {
    // psql settings such as \set ON_ERROR_STOP are not SQL; a failure here stops anyway.
    await run(db, file, sql.replace(/^\s*\\.*$/gm, ''));
  }
  const { rows } = await db.query<{ count: number }>('select count(*)::int as count from core.entities');
  return rows[0]!.count;
}
