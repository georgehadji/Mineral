import { createPool } from './client.ts';
import { describeUnresolved, resolveCompany } from './identity-repository.ts';
import { describeReadings, recordReportFigures } from './statement-repository.ts';

/**
 * Reads the yearly figures out of the annual reports already stored for these
 * companies. No model is called. Run it twice; the second run must write nothing.
 *
 *   pnpm figures "Lynas" "JL MAG"
 */
const queries = process.argv.slice(2);
if (queries.length === 0 || queries.some((query) => query.startsWith('--'))) {
  console.error('usage: pnpm figures "<company>" ["<company>" ...]');
  process.exit(2);
}

const pool = createPool();
try {
  for (const query of queries) {
    const outcome = await resolveCompany(pool, query);
    if (outcome.status !== 'resolved') {
      console.error(describeUnresolved(query, outcome));
      process.exitCode = 1;
      continue;
    }
    const { companyId, legalName } = outcome.company;
    const readings = await recordReportFigures(pool, companyId);
    console.log(legalName);
    console.log(readings.length > 0 ? describeReadings(readings).join('\n') : '  no annual report is stored');
  }
} finally {
  await pool.end();
}
