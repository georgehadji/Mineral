import { describe, expect, it } from 'vitest';
import { refuseRun } from './admission.ts';

const quiet = { activeRuns: 0, runsToday: 0, spentTodayUsd: 0, dailyCapUsd: 1 };

describe('run admission', () => {
  it('admits a run under every limit', () => {
    expect(refuseRun({ ...quiet, runsToday: 9, spentTodayUsd: 0.99 })).toBeNull();
  });
  it('names the limit that was reached', () => {
    expect(refuseRun({ ...quiet, activeRuns: 1 })).toBe('run_active');
    expect(refuseRun({ ...quiet, runsToday: 10 })).toBe('daily_runs');
    expect(refuseRun({ ...quiet, spentTodayUsd: 1 })).toBe('daily_budget');
  });
  it('treats a zero budget as no runs', () => {
    expect(refuseRun({ ...quiet, dailyCapUsd: 0 })).toBe('daily_budget');
  });
});
