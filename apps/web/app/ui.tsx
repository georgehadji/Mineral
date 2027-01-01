import type { ReactNode } from 'react';
import Link from 'next/link';
import type { FailureReason } from '@mineral/db';
import type { RunRefusal } from '@mineral/research';
import { chosenLang, chosenSay } from '../lib/chosen-lang';
import type { Say } from '../lib/lang';
import { glossary } from '../lib/plain';

/** Small shared pieces. No data access, no state -- labels and colours only. */

const VERDICT_TONE: Record<string, string> = {
  bullish: 'good',
  bearish: 'bad',
  neutral: '',
  insufficient_evidence: 'warn',
};

const VERDICT_GREEK: Record<string, string> = {
  bullish: 'θετική',
  bearish: 'αρνητική',
  neutral: 'ουδέτερη',
  insufficient_evidence: 'ανεπαρκή στοιχεία',
};

export async function Verdict({ verdict }: { verdict: string }) {
  const t = await chosenSay();
  const word = verdict.replace(/_/g, ' ');
  return (
    <span className={`tag ${VERDICT_TONE[verdict] ?? ''}`}>{t(word, VERDICT_GREEK[verdict] ?? word)}</span>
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

const STATUS_GREEK: Record<string, string> = {
  VERIFIED: 'Επαληθευμένο',
  CALCULATED: 'Υπολογισμένο',
  DERIVED: 'Από έκθεση',
  INFERRED: 'Συμπέρασμα',
  HYPOTHESIS: 'Υπόθεση',
  UNKNOWN: 'Άγνωστο',
  CONTRADICTED: 'Αντιφατικό',
  UNSUPPORTED: 'Ατεκμηρίωτο',
  STALE: 'Ξεπερασμένο',
  completed: 'Ολοκληρώθηκε',
  passed: 'Πέρασε',
  approved: 'Εγκρίθηκε',
  running: 'Σε εξέλιξη',
  queued: 'Σε αναμονή',
  proposed: 'Προτάθηκε',
  warnings: 'Με παρατηρήσεις',
  failed: 'Απέτυχε',
  interrupted: 'Διακόπηκε',
  rejected: 'Απορρίφθηκε',
  cancelled: 'Ακυρώθηκε',
  skipped: 'Δεν χρειάστηκε',
};

export const statusWord = (status: string, t: Say): string => {
  const word = status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
  return t(word, STATUS_GREEK[status] ?? word);
};

export async function Status({ status }: { status: string }) {
  return <span className={`tag ${STATUS_TONE[status] ?? ''}`}>{statusWord(status, await chosenSay())}</span>;
}

/** Tier 1 and 2 may back a financial fact; 4 and 5 are leads only (C.12). */
export async function Tier({ tier }: { tier: number | null }) {
  const t = await chosenSay();
  if (tier === null) return <span className="tag">{t('Source not graded', 'Χωρίς βαθμολογία πηγής')}</span>;
  return <span className={`tag ${tier <= 2 ? 'good' : tier >= 4 ? 'warn' : ''}`}>{t(`Tier ${tier} source`, `Πηγή βαθμίδας ${tier}`)}</span>;
}

/** Fixed wording per code: the address bar never supplies the text. */
const refused = (t: Say): Record<RunRefusal, string> => ({
  run_active: t(
    'You already have a run going. Start another when it finishes.',
    'Έχεις ήδη μια έρευνα σε εξέλιξη. Ξεκίνα άλλη όταν τελειώσει.',
  ),
  daily_runs: t(
    'You have started as many runs as one person may today. The count resets at 00:00 UTC.',
    'Ξεκίνησες όσες έρευνες επιτρέπονται σε ένα άτομο για σήμερα. Ο μετρητής μηδενίζεται στις 00:00 UTC.',
  ),
  daily_budget: t(
    "Today's model budget is spent. It resets at 00:00 UTC.",
    'Ο σημερινός προϋπολογισμός για το AI τελείωσε. Ανανεώνεται στις 00:00 UTC.',
  ),
});

export async function Refusal({ code }: { code: string | undefined }) {
  const words = refused(await chosenSay());
  if (!code || !Object.hasOwn(words, code)) return null;
  return <p className="error" role="alert">{words[code as RunRefusal]}</p>;
}

export async function Glossary() {
  const words = glossary(await chosenLang());
  return (
    <dl className="words">
      {words.map(([word, meaning]) => (
        <div key={word}>
          <dt>{word}</dt>
          <dd>{meaning}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The way back up, from the list of companies to where this page sits. */
export async function Crumbs({ trail = [], here }: { trail?: readonly [string, string][]; here: string }) {
  const t = await chosenSay();
  return (
    <nav className="crumbs" aria-label={t('Breadcrumb', 'Διαδρομή')}>
      <ol>
        {[['/', t('Companies', 'Εταιρείες')] as const, ...trail].map(([href, label]) => (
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
const failed = (t: Say): Record<FailureReason, string> => ({
  spend_cap: t(
    "Today's model budget is spent. It resets at 00:00 UTC.",
    'Ο σημερινός προϋπολογισμός για το AI τελείωσε. Ανανεώνεται στις 00:00 UTC.',
  ),
  analytics: t(
    'The analytics service did not give a usable answer.',
    'Η υπηρεσία υπολογισμών δεν έδωσε απάντηση που να χρησιμεύει.',
  ),
  interrupted: t('The process working on it stopped.', 'Η διεργασία που το δούλευε σταμάτησε.'),
  internal: t(
    'Something went wrong. The server log has the details.',
    'Κάτι πήγε στραβά. Το αρχείο καταγραφής του διακομιστή έχει τις λεπτομέρειες.',
  ),
});

export const failureText = (reason: string | null, t: Say): string => {
  const words = failed(t);
  return words[(reason && Object.hasOwn(words, reason) ? reason : 'internal') as FailureReason];
};
