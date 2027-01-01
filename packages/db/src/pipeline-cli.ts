// Node's type stripper does not rewrite specifiers, so relative imports carry
// their real .ts extension (tsconfig: allowImportingTsExtensions).
import { CORE_RECIPE, DEEP_RECIPE } from '@mineral/research';
import { createPool } from './client.ts';
import { retryPipeline, runPipeline } from './pipeline.ts';

/**
 * What the web app's button does, from a terminal: research, verification,
 * sites and the decision.
 *
 *   pnpm pipeline "MP"
 *   pnpm pipeline "MP" --as-of 2026-06-30 --cached --deep
 *   pnpm pipeline --retry 7f1c...   # whatever that run has left to do
 *
 * Needs the analytics service for the valuation (pnpm analytics).
 */
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? undefined : args[at + 1];
};
const retry = flag('retry');
const query = args[0];
if (!retry && (!query || query.startsWith('--'))) {
  console.error('usage: pnpm pipeline "<company>" [--as-of YYYY-MM-DD] [--cached] [--deep] | pnpm pipeline --retry <run-id>');
  process.exit(2);
}

const pool = createPool();
try {
  const shared = {
    cacheOnly: args.includes('--cached'),
    onStart: (runId: string) => console.log(`run ${runId}`),
  };
  const result: Awaited<ReturnType<typeof retryPipeline>> = retry
    ? await retryPipeline(pool, retry, shared)
    : await runPipeline(pool, {
        ...shared,
        query,
        recipe: args.includes('--deep') ? DEEP_RECIPE : CORE_RECIPE,
        asOfDate: flag('as-of'),
      });
  const { research } = result;
  if (research) {
    console.log(
      research.status === 'running'
        ? '  another process is working on this run'
        : `  completed  research  ${research.claimCount} claims, ${research.assumptionCount} assumptions`,
    );
  }
  for (const { stage, status, error } of result.stages) {
    console.log(`  ${status.padEnd(9)}  ${stage}${error ? `  ${error.message}` : ''}`);
    if (status === 'failed') process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
