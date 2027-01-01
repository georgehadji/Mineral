import type { ReactNode } from 'react';
import Link from 'next/link';
import type { FailureReason } from '@mineral/db';
import type { RunRefusal } from '@mineral/research';
import { GLOSSARY } from '../lib/plain';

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
  return <span className={`tag ${STATUS_TONE[status] ?? ''}`}>{status.charAt(0).toUpperCase() + status.slice(1).toLowerCase()}</span>;
}

/** Tier 1 and 2 may back a financial fact; 4 and 5 are leads only (C.12). */
export function Tier({ tier }: { tier: number | null }) {
  if (tier === null) return <span className="tag">Source not graded</span>;
  return <span className={`tag ${tier <= 2 ? 'good' : tier >= 4 ? 'warn' : ''}`}>Tier {tier} source</span>;
}

/** Fixed wording per code: the address bar never supplies the text. */
const REFUSED: Record<RunRefusal, string> = {
  run_active: 'You already have a run going. Start another when it finishes.',
  daily_runs: 'You have started as many runs as one person may today. The count resets at 00:00 UTC.',
  daily_budget: "Today's model budget is spent. It resets at 00:00 UTC.",
};

export function Refusal({ code }: { code: string | undefined }) {
  if (!code || !Object.hasOwn(REFUSED, code)) return null;
  return <p className="error" role="alert">{REFUSED[code as RunRefusal]}</p>;
}

export function Glossary() {
  return (
    <dl className="words">
      {GLOSSARY.map(([word, meaning]) => (
        <div key={word}>
          <dt>{word}</dt>
          <dd>{meaning}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The way back up, from the list of companies to where this page sits. */
export function Crumbs({ trail = [], here }: { trail?: readonly [string, string][]; here: string }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <ol>
        {[['/', 'Companies'] as const, ...trail].map(([href, label]) => (
          <li key={href}>
            <Link href={href}>{label}</Link>
          </li>
        ))}
        <li aria-current="page">{here}</li>
      </ol>
    </nav>
  );
}

/** A table that slides inside its own box on a narrow screen. `wide` is for one
 *  whose columns hold sentences and need room to stay readable. */
export function Table({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`scroll${wide ? ' wide' : ''}`} role="region" aria-label={label} tabIndex={0}>
      <table>{children}</table>
    </div>
  );
}

/** Names and values that belong to one thing. A value nobody has is left out. */
export function Facts({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="facts">
      {rows
        .filter(([, value]) => value !== null && value !== undefined && value !== false && value !== '')
        .map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** A button that explains what it is about to spend before it does. */
export function Confirm({ ask, why, children }: { ask: string; why: string; children: ReactNode }) {
  return (
    <details className="confirm">
      <summary>{ask}</summary>
      <div className="why">
        <p>{why}</p>
        {children}
      </div>
    </details>
  );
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
