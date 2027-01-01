import { testDatabaseUrl } from './packages/db/src/test-database.ts';

// Every suite reads DATABASE_URL. Whatever the shell exported, it becomes the
// test database or nothing, so no suite can reach the working one.
const url = testDatabaseUrl();
if (url) process.env.DATABASE_URL = url;
else delete process.env.DATABASE_URL;

// The suites share one ledger and stub the provider; the cap has its own tests.
process.env.MINERAL_DAILY_SPEND_USD = '1000000';

// A key in the shell would add a provider to the calls these tests count.
delete process.env.ANTHROPIC_API_KEY;
