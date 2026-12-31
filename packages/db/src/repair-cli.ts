import { createPool } from './client.ts';
import { REPAIRS } from './repair.ts';

/**
 * Look for what earlier versions left behind, and repair what can be.
 *
 *   pnpm repair                     # report only, changes nothing
 *   pnpm repair facts ratios        # only these
 *   pnpm repair --apply             # and make the mechanical repairs
 *
 * Back the database up before --apply.
 */
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const wanted = args.filter((arg) => arg !== '--apply');
const unknown = wanted.filter((code) => !REPAIRS.some((repair) => repair.code === code));
if (unknown.length > 0) {
  console.error(`unknown: ${unknown.join(', ')}. One of: ${REPAIRS.map((r) => r.code).join(', ')}`);
  process.exit(2);
}

const SHOWN = 20;

const pool = createPool();
try {
  for (const repair of REPAIRS) {
    if (wanted.length > 0 && !wanted.includes(repair.code)) continue;
    const found = await repair.find(pool);
    console.log(`\n${repair.code}: ${found.length} ${repair.finding}`);
    if (found.length === 0) continue;
    for (const line of found.slice(0, SHOWN)) console.log(`  ${line}`);
    if (found.length > SHOWN) console.log(`  and ${found.length - SHOWN} more`);
    if (apply && repair.apply) console.log(`  done: ${await repair.apply(pool)}`);
    else console.log(`  next: ${repair.remedy}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
