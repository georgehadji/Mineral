// Node's type stripper does not rewrite specifiers, so relative imports carry
// their real .ts extension (tsconfig: allowImportingTsExtensions).
import { createPool } from './client.ts';
import { describeUnresolved, resolveCompany } from './identity-repository.ts';
import { shownRuns, translateRun } from './translation-repository.ts';

/**
 * Put the research a company page shows into Greek.
 *
 *   pnpm translate "MP"
 *   pnpm translate "MP" --again   # replace the Greek it has, and pay for it again
 *   pnpm translate --all      # every company with a thesis
 *
 * New research is translated by the pipeline; this is for what came before, and
 * for a translation that failed. It pays only for text with no Greek yet.
 */
const target = process.argv[2];
const again = process.argv.includes('--again');
if (!target || (target.startsWith('--') && target !== '--all') || (again && target === '--all')) {
  console.error('usage: pnpm translate "<company>" [--again] | pnpm translate --all');
  process.exit(2);
}

const pool = createPool();
try {
  let runs = await shownRuns(pool);
  if (target !== '--all') {
    const outcome = await resolveCompany(pool, target);
    if (outcome.status !== 'resolved') throw new Error(describeUnresolved(target, outcome));
    const { legalName } = outcome.company;
    runs = runs.filter(({ company }) => company === legalName);
    if (runs.length === 0) throw new Error(`no finished research for ${legalName}`);
  }
  let total = 0;
  for (const { runId, company } of runs) {
    const { translated, left, costUsd } = await translateRun(pool, runId, { again });
    total += costUsd;
    console.log(`  ${company}  ${translated} texts translated  $${costUsd.toFixed(3)}`);
    for (const { text, problem } of left) console.log(`    left in English, ${problem}: ${text.slice(0, 100)}`);
  }
  console.log(`\n${runs.length} companies  $${total.toFixed(2)}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
