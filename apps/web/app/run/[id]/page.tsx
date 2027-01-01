import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { runStatus } from '@mineral/db';
import { chosenLang, chosenSay } from '../../../lib/chosen-lang';
import { sayIn, type Say } from '../../../lib/lang';
import { pool } from '../../../lib/pool';
import { isUuid, stamp } from '../../../lib/format';
import { retryRun } from '../../../lib/actions';
import { currentViewer } from '../../../lib/session';
import { dateLabel, moduleWords } from '../../../lib/plain';
import { KeepFresh, SubmitButton } from '../../controls';
import { Confirm, Crumbs, Facts, failureText, Refusal, Status, Table } from '../../ui';

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await chosenSay())('Research run', 'Έρευνα') });

const stageNames = (t: Say): Record<string, string> => ({
  verify: t('Check every statement', 'Έλεγχος κάθε διαπίστωσης'),
  facilities: t('Find its sites', 'Εύρεση των εγκαταστάσεων'),
  decide: t('Reach a view and a value', 'Συμπέρασμα και αξία'),
  translate: t('Put it into Greek', 'Μετάφραση στα ελληνικά'),
});
const STOPPED = new Set(['failed', 'interrupted']);

/** Where one step stands, in a word and a colour. */
function stepWords(status: string, t: Say): { tone: string; word: string } {
  if (status === 'running') return { tone: 'on', word: t('Working on it', 'Σε εξέλιξη') };
  if (status === 'waiting' || status === 'queued') return { tone: 'ahead', word: t('Not started', 'Δεν ξεκίνησε') };
  if (STOPPED.has(status)) return { tone: 'bad', word: t('Stopped', 'Σταμάτησε') };
  return status === 'completed' ? { tone: '', word: t('Done', 'Έτοιμο') } : { tone: 'ahead', word: status };
}

export default async function RunPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ refused?: string }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const run = await runStatus(pool, id);
  if (!run) notFound();

  const lang = await chosenLang();
  const t = sayIn(lang);
  const names = stageNames(t);
  const { refused } = await searchParams;
  const running = [run, ...run.stages].some(({ status }) => status === 'running' || status === 'queued');
  const stopped = [run, ...run.stages].some(({ status }) => STOPPED.has(status));
  // Between two steps nothing is running for a moment, and the next one is still to come.
  // When nothing has followed for a while, nothing will: the run is from before that step existed,
  // or was started without it.
  const lastEnd = Math.max(...[run, ...run.stages].map(({ completedAt }) => (completedAt ? Date.parse(completedAt) : 0)));
  const due =
    !running &&
    !stopped &&
    run.stages.length < Object.keys(names).length &&
    Date.now() - lastEnd < 60_000;
  const viewer = stopped && !running ? await currentViewer() : null;

  const steps = [
    { name: t('Read the filings', 'Ανάγνωση των εκθέσεων'), status: run.status },
    ...Object.entries(names)
      .filter(([code]) => code !== 'translate' || running || due || run.stages.some(({ stage }) => stage === code))
      .map(([code, name]) => ({
      name,
      status: run.stages.find(({ stage }) => stage === code)?.status ?? 'waiting',
    })),
  ].map(({ name, status }) => ({ name, ...stepWords(status, t) }));
  const now = steps.find(({ tone }) => tone === 'on');
  const reading = run.modules.find(({ status }) => status === 'running');

  return (
    <>
      {/* A running pipeline writes module rows as it goes, so the cheapest
          honest progress indicator is to read them again. */}
      {(running || due) && (
        <>
          <KeepFresh seconds={4} />
          <noscript>
            <meta httpEquiv="refresh" content="10" />
          </noscript>
        </>
      )}
      <section className="opening">
        <div className="title">
          <Crumbs trail={[[`/company/${run.companyId}`, t('The company', 'Η εταιρεία')]]} here={t('Research run', 'Έρευνα')} />
          {/* One sentence, replaced whole, so a screen reader hears each change once. */}
          <h1>
            <span role="status" aria-atomic="true">
              {running
                ? t('The research is under way', 'Η έρευνα είναι σε εξέλιξη')
                : stopped
                  ? t('The research stopped before it was finished', 'Η έρευνα σταμάτησε πριν τελειώσει')
                  : due
                    ? t('The next step is about to start', 'Το επόμενο βήμα ξεκινάει σε λίγο')
                    : run.stages.length > 0
                      ? t('The research is finished', 'Η έρευνα τελείωσε')
                      : t(
                        'The filings are read, and the later steps have not run',
                        'Οι εκθέσεις διαβάστηκαν, αλλά τα επόμενα βήματα δεν έτρεξαν',
                      )}
            </span>
          </h1>
          {(running || due) && (
            <p className="lead after">
              {now === steps[0] && reading ? t(
                `It is now on the question “${moduleWords(reading.code, lang)}” `,
                `Τώρα δουλεύει την ερώτηση «${moduleWords(reading.code, lang)}» `,
              ) : ''}
              {t('This page updates itself.', 'Η σελίδα ανανεώνεται μόνη της.')}
            </p>
          )}
        </div>
      </section>
      <ol className="stops first">
        {steps.map(({ name, tone, word }) => (
          <li key={name} className={tone} aria-current={tone === 'on' ? 'step' : undefined}>
            <h2>{name}</h2>
            <span className="sub">{word}</span>
          </li>
        ))}
      </ol>

      {run.thesisVersionId && (
        <p className="after actions">
          <Link className="press" href={`/company/${run.companyId}`}>{t(
            'Read what the research found',
            'Διάβασε τι βρήκε η έρευνα',
          )}</Link>
        </p>
      )}

      {STOPPED.has(run.status) && (
        <p className="error" role="alert">
          {failureText(run.status === 'interrupted' ? 'interrupted' : run.failure, t)}
        </p>
      )}
      <Refusal code={refused} />
      {viewer && (
        <Confirm
          ask={t('Try again from where it stopped', 'Δοκίμασε ξανά από εκεί που σταμάτησε')}
          why={t(
            'This keeps what is already done and pays for AI model calls only for the rest. It cannot be undone.',
            'Κρατάει ό,τι έχει γίνει και πληρώνει κλήσεις σε μοντέλα AI μόνο για το υπόλοιπο. Δεν αναιρείται.',
          )}
        >
          <form action={retryRun} className="inline">
            <input type="hidden" name="runId" value={run.runId} />
            <SubmitButton pending={t('Starting…', 'Ξεκινάει…')}>{t('Yes, try again', 'Ναι, δοκίμασε ξανά')}</SubmitButton>
          </form>
        </Confirm>
      )}

      {run.stages.length > 0 && (
        <section className="split">
          <h2>{t('After the research', 'Μετά την έρευνα')}</h2>
          <Table label={t('Steps after the research', 'Βήματα μετά την έρευνα')} wide>
            <thead>
              <tr>
                <th scope="col">{t('Stage', 'Βήμα')}</th>
                <th scope="col">{t('Status', 'Κατάσταση')}</th>
                <th scope="col">{t('Attempt', 'Προσπάθεια')}</th>
                <th scope="col">{t('Problem', 'Πρόβλημα')}</th>
              </tr>
            </thead>
            <tbody>
              {run.stages.map((stage) => (
                <tr key={stage.stage}>
                  <td>{names[stage.stage] ?? stage.stage}</td>
                  <td>
                    <Status status={stage.status} />
                  </td>
                  <td className="num">{stage.attempt}</td>
                  <td className="sub">
                    {STOPPED.has(stage.status) &&
                      failureText(stage.status === 'interrupted' ? 'interrupted' : stage.failure, t)}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}

      <section className="split">
      <h2>{t('The questions it asks', 'Οι ερωτήσεις που κάνει')}</h2>
      {run.modules.length === 0 ? (
        <p className="lead">
          {running
            ? t(
              'Nothing has started yet. The first question appears here within a few seconds.',
              'Δεν ξεκίνησε κάτι ακόμα. Η πρώτη ερώτηση θα εμφανιστεί εδώ σε λίγα δευτερόλεπτα.',
            )
            : t('It stopped before the first question.', 'Σταμάτησε πριν από την πρώτη ερώτηση.')}
        </p>
      ) : (
      <Table label={t('Research modules', 'Ερωτήσεις της έρευνας')} wide>
        <thead>
          <tr>
            <th scope="col">{t('Question', 'Ερώτηση')}</th>
            <th scope="col">{t('Status', 'Κατάσταση')}</th>
            <th scope="col">{t('Attempt', 'Προσπάθεια')}</th>
            <th scope="col">{t('Started', 'Ξεκίνησε')}</th>
          </tr>
        </thead>
        <tbody>
          {run.modules.map((module) => (
            <tr key={`${module.code}-${module.attempt}`}>
              <td>{moduleWords(module.code, lang)}</td>
              <td>
                <Status status={module.status} />
              </td>
              <td className="num">{module.attempt}</td>
              <td className="num sub">{stamp(module.startedAt, lang)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      )}
      </section>

      <details className="expert">
        <summary>{t('Details for experts', 'Λεπτομέρειες για ειδικούς')}</summary>
        <Facts
          rows={[
            [t('Run', 'Έρευνα'), <code key="run">{run.runId.slice(0, 8)}</code>],
            [t('Status', 'Κατάσταση'), <Status key="status" status={run.status} />],
            [t('As of', 'Με στοιχεία έως'), dateLabel(run.asOfDate, lang)],
            [t('Depth', 'Βάθος'), run.depthMode],
            [t('Statements', 'Διαπιστώσεις'), String(run.claims)],
            [t('Asked for', 'Ζητήθηκε'), stamp(run.requestedAt, lang)],
            [t('Started', 'Ξεκίνησε'), run.startedAt && stamp(run.startedAt, lang)],
            [t('Finished', 'Τελείωσε'), run.completedAt && stamp(run.completedAt, lang)],
            [
              t('Left out, date unknown', 'Έμειναν έξω, άγνωστη ημερομηνία'),
              run.undated.documents + run.undated.facts > 0 &&
                t(
                  `${run.undated.documents} documents and ${run.undated.facts} figures`,
                  `${run.undated.documents} έγγραφα και ${run.undated.facts} στοιχεία`,
                ),
            ],
          ]}
        />
      </details>
    </>
  );
}
