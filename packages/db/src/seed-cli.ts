import { Client } from 'pg';
import { applySeeds } from './sql-files.ts';

/**
 * Load the starting companies, supply chain and facilities into DATABASE_URL.
 * It needs neither psql nor a shell that expands variables, so it works the
 * same from a Windows terminal.
 *
 *   pnpm db:seed
 */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('set DATABASE_URL (in .env) to the database to seed');
  process.exit(2);
}
const db = new Client({ connectionString: url });
try {
  await db.connect();
  console.log(`seeded: ${await applySeeds(db)} entities`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await db.end();
}
