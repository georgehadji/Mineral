import type { FailureReason } from '@mineral/db';
import type { RunRefusal } from '@mineral/research';

/** Small shared pieces. No data access, no state -- labels and colours only. */

const VERDICT_TONE: Record<string, string> = {
  bullish: 'good',
  bearish: 'bad',
  neutral: '',
  insufficient_evidence: 'warn',
};

export function Verdict({ verdict }: { verdict: string }) {
  return (
    <span className={`tag ${VERDICT_TONE[verdict] ?? ''}`}>{verdict.replace(/_/g, ' ')}</span>
  );
}

const STATUS_TONE: Record<string, string> = {
  VERIFIED: 'good',
  CALCULATED: 'good',
  DERIVED: '',
  INFERRED: 'warn',
  HYPOTHESIS: 'warn',
  UNKNOWN: 'warn',
  CONTRADICTED: 'bad',
  UNSUPPORTED: 'bad',
  STALE: 'bad',
  completed: 'good',
  passed: 'good',
  approved: 'good',
  running: 'warn',
  queued: 'warn',
  proposed: 'warn',
  warnings: 'warn',
  failed: 'bad',
  interrupted: 'bad',
  rejected: 'bad',
  cancelled: 'bad',
};

export function Status({ status }: { status: string }) {
  return <span className={`tag ${STATUS_TONE[status] ?? ''}`}>{status}</span>;
}

/** Tier 1 and 2 may back a financial fact; 4 and 5 are leads only (C.12). */
export function Tier({ tier }: { tier: number | null }) {
  if (tier === null) return <span className="tag">tier ?</span>;
  return <span className={`tag ${tier <= 2 ? 'good' : tier >= 4 ? 'warn' : ''}`}>tier {tier}</span>;
}

/** Fixed wording per code: the address bar never supplies the text. */
const REFUSED: Record<RunRefusal, string> = {
  run_active: 'You already have a run going. Start another when it finishes.',
  daily_runs: 'You have started as many runs as one person may today. The count resets at 00:00 UTC.',
  daily_budget: "Today's model budget is spent. It resets at 00:00 UTC.",
};

export function Refusal({ code }: { code: string | undefined }) {
  if (!code || !Object.hasOwn(REFUSED, code)) return null;
  return <p className="error">{REFUSED[code as RunRefusal]}</p>;
}

/** What went wrong, for a reader. The full error is in the server log. */
const FAILED: Record<FailureReason, string> = {
  spend_cap: "Today's model budget is spent. It resets at 00:00 UTC.",
  analytics: 'The analytics service did not give a usable answer.',
  interrupted: 'The process working on it stopped.',
  internal: 'Something went wrong. The server log has the details.',
};

export const failureText = (reason: string | null): string =>
  FAILED[(reason && Object.hasOwn(FAILED, reason) ? reason : 'internal') as FailureReason];
