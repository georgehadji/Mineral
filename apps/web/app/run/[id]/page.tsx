import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { runStatus } from '@mineral/db';
import { pool } from '../../../lib/pool';
import { isUuid, stamp } from '../../../lib/format';
import { retryRun } from '../../../lib/actions';
import { currentViewer } from '../../../lib/session';
import { dateLabel, moduleWords } from '../../../lib/plain';
import { KeepFresh, SubmitButton } from '../../controls';
import { Confirm, Crumbs, Facts, failureText, Refusal, Status, Table } from '../../ui';

export const metadata: Metadata = { title: 'Research run' };

const STAGE_NAMES: Record<string, string> = {
  verify: 'Check every statement',
  facilities: 'Find its sites',
  decide: 'Reach a view and a value',
};
const STOPPED = new Set(['failed', 'interrupted']);

/** Where one step stands, in a word and a colour. */
function stepWords(status: string): { tone: string; word: string } {
  if (status === 'running') return { tone: 'on', word: 'Working on it' };
  if (status === 'waiting' || status === 'queued') return { tone: 'ahead', word: 'Not started' };
  if (STOPPED.has(status)) return { tone: 'bad', word: 'Stopped' };
  return status === 'completed' ? { tone: '', word: 'Done' } : { tone: 'ahead', word: status };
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

  const { refused } = await searchParams;
  const running = [run, ...run.stages].some(({ status }) => status === 'running' || status === 'queued');
  const stopped = [run, ...run.stages].some(({ status }) => STOPPED.has(status));
  // Between two steps nothing is running for a moment, and the next one is still to come.
  // A run with no step after it is one that was started without them, unless it only just ended.
  const justRead = run.completedAt !== null && Date.now() - Date.parse(run.completedAt) < 60_000;
  const due =
    !running &&
    !stopped &&
    run.stages.length < Object.keys(STAGE_NAMES).length &&
    (run.stages.length > 0 || justRead);
  const viewer = stopped && !running ? await currentViewer() : null;

  const steps = [
    { name: 'Read the filings', status: run.status },
    ...Object.entries(STAGE_NAMES).map(([code, name]) => ({
      name,
      status: run.stages.find(({ stage }) => stage === code)?.status ?? 'waiting',
    })),
  ].map(({ name, status }) => ({ name, ...stepWords(status) }));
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
          <Crumbs trail={[[`/company/${run.companyId}`, 'The company']]} here="Research run" />
          {/* One sentence, replaced whole, so a screen reader hears each change once. */}
          <h1>
            <span role="status" aria-atomic="true">
              {running
                ? 'The research is under way'
                : stopped
                  ? 'The research stopped before it was finished'
                  : due
                    ? 'The next step is about to start'
                    : run.stages.length > 0
                      ? 'The research is finished'
                      : 'The filings are read, and the later steps have not run'}
            </span>
          </h1>
          {(running || due) && (
            <p className="lead after">
              {now === steps[0] && reading ? `It is now on the question “${moduleWords(reading.code)}” ` : ''}
              This page updates itself.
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
          <Link className="press" href={`/company/${run.companyId}`}>Read what the research found</Link>
        </p>
      )}

      {STOPPED.has(run.status) && (
        <p className="error" role="alert">
          {failureText(run.status === 'interrupted' ? 'interrupted' : run.failure)}
        </p>
      )}
      <Refusal code={refused} />
      {viewer && (
        <Confirm
          ask="Try again from where it stopped"
          why="This keeps what is already done and pays for AI model calls only for the rest. It cannot be undone."
        >
          <form action={retryRun} className="inline">
            <input type="hidden" name="runId" value={run.runId} />
            <SubmitButton pending="Starting…">Yes, try again</SubmitButton>
          </form>
        </Confirm>
      )}

      {run.stages.length > 0 && (
        <section className="split">
          <h2>After the research</h2>
          <Table label="Steps after the research" wide>
            <thead>
              <tr>
                <th scope="col">Stage</th>
                <th scope="col">Status</th>
                <th scope="col">Attempt</th>
                <th scope="col">Problem</th>
              </tr>
            </thead>
            <tbody>
              {run.stages.map((stage) => (
                <tr key={stage.stage}>
                  <td>{STAGE_NAMES[stage.stage] ?? stage.stage}</td>
                  <td>
                    <Status status={stage.status} />
                  </td>
                  <td className="num">{stage.attempt}</td>
                  <td className="sub">
                    {STOPPED.has(stage.status) &&
                      failureText(stage.status === 'interrupted' ? 'interrupted' : stage.failure)}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}

      <section className="split">
      <h2>The questions it asks</h2>
      {run.modules.length === 0 ? (
        <p className="lead">
          {running
            ? 'Nothing has started yet. The first question appears here within a few seconds.'
            : 'It stopped before the first question.'}
        </p>
      ) : (
      <Table label="Research modules" wide>
        <thead>
          <tr>
            <th scope="col">Question</th>
            <th scope="col">Status</th>
            <th scope="col">Attempt</th>
            <th scope="col">Started</th>
          </tr>
        </thead>
        <tbody>
          {run.modules.map((module) => (
            <tr key={`${module.code}-${module.attempt}`}>
              <td>{moduleWords(module.code)}</td>
              <td>
                <Status status={module.status} />
              </td>
              <td className="num">{module.attempt}</td>
              <td className="num sub">{stamp(module.startedAt)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      )}
      </section>

      <details className="expert">
        <summary>Details for experts</summary>
        <Facts
          rows={[
            ['Run', <code key="run">{run.runId.slice(0, 8)}</code>],
            ['Status', <Status key="status" status={run.status} />],
            ['As of', dateLabel(run.asOfDate)],
            ['Depth', run.depthMode],
            ['Statements', String(run.claims)],
            ['Asked for', stamp(run.requestedAt)],
            ['Started', run.startedAt && stamp(run.startedAt)],
            ['Finished', run.completedAt && stamp(run.completedAt)],
            [
              'Left out, date unknown',
              run.undated.documents + run.undated.facts > 0 &&
                `${run.undated.documents} documents and ${run.undated.facts} figures`,
            ],
          ]}
        />
      </details>
    </>
  );
}
