/**
 * Whether one more run may start (see docs/architecture/02-access-and-spend.md).
 *
 * Pure: the repository counts, this decides. The counts have to be taken in the
 * transaction that creates the run, or two requests at the limit both pass.
 */
export interface RunLimits {
  /** Runs one person may have going at the same time. */
  active: number;
  /** Runs one person may start in a UTC day. */
  perDay: number;
}

export const DEFAULT_RUN_LIMITS: RunLimits = { active: 1, perDay: 10 };

export interface RunUsage {
  activeRuns: number;
  runsToday: number;
  spentTodayUsd: number;
  dailyCapUsd: number;
}

export type RunRefusal = 'run_active' | 'daily_runs' | 'daily_budget';

export function refuseRun(usage: RunUsage, limits: RunLimits = DEFAULT_RUN_LIMITS): RunRefusal | null {
  if (usage.activeRuns >= limits.active) return 'run_active';
  if (usage.runsToday >= limits.perDay) return 'daily_runs';
  if (usage.spentTodayUsd >= usage.dailyCapUsd) return 'daily_budget';
  return null;
}
