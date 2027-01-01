// Node's type stripper does not rewrite specifiers, so relative imports carry
// their real .ts extension (tsconfig: allowImportingTsExtensions).
import { Client } from 'pg';
import { applyMigrations, applySeeds } from './sql-files.ts';
import { testDatabaseUrl } from './test-database.ts';

/**
 * Build the database the integration suites run against, from nothing: every
 * migration's up half, then the seeds, the way CI builds its own. Rebuilt on
 * each call, so a suite never inherits what a crashed run left behind.
 *
 *   pnpm test:db
 */
const url = testDatabaseUrl();
if (!url) {
  console.error('set TEST_DATABASE_URL (in .env) to a database whose name ends in _test');
  process.exit(2);
}
const name = decodeURIComponent(new URL(url).pathname.slice(1));
const maintenance = new URL(url);
maintenance.pathname = '/postgres';

const admin = new Client({ connectionString: maintenance.toString() });
await admin.connect();
try {
  // The name was checked to end in _test above; nothing else is ever dropped here.
  await admin.query(`drop database if exists "${name}" with (force)`);
  await admin.query(`create database "${name}"`);
} finally {
  await admin.end();
}

const db = new Client({ connectionString: url });
await db.connect();
try {
  await applyMigrations(db);
  console.log(`${name} rebuilt: ${await applySeeds(db)} entities seeded`);
} finally {
  await db.end();
}
