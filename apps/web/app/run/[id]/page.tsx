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
import { Confirm, Crumbs, failureText, Refusal, Status, Table } from '../../ui';

export const metadata: Metadata = { title: 'Research run' };

const STAGE_NAMES: Record<string, string> = {
  verify: 'Check every statement',
  facilities: 'Find its sites',
  decide: 'Reach a view and a value',
};
const STOPPED = new Set(['failed', 'interrupted']);

/** Where one step stands, in a word and a colour. */
function stepWords(status: string): { tone: string; word: string } {
  if (status === 'running') return { tone: 'now', word: 'Working on it' };
  if (status === 'waiting' || status === 'queued') return { tone: '', word: 'Not started' };
  if (STOPPED.has(status)) return { tone: 'bad', word: '✕ Stopped' };
  return status === 'completed' ? { tone: 'done', word: '✓ Done' } : { tone: '', word: status };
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
  const now = steps.find(({ tone }) => tone === 'now');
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
      <Crumbs trail={[[`/company/${run.companyId}`, 'The company']]} here="Research run" />
      <h1>Research run</h1>
      {/* One sentence, replaced whole, so a screen reader hears each change once. */}
      <p role="status" aria-atomic="true" className="lead">
        {running
          ? `Working on it${now ? `: ${now.name.toLowerCase()}` : ''}${
              now === steps[0] && reading ? `, now on "${moduleWords(reading.code)}"` : ''
            }. This page updates itself.`
          : stopped
            ? 'The research stopped before it was finished.'
            : due
              ? 'One step is done and the next is about to start.'
              : run.stages.length > 0
                ? 'The research is finished.'
                : 'The filings are read. The later steps have not run yet.'}
      </p>
      <ol className="steps">
        {steps.map(({ name, tone, word }) => (
          <li key={name} className={tone} aria-current={tone === 'now' ? 'step' : undefined}>
            {name}
            <span className="sub">{word}</span>
          </li>
        ))}
      </ol>
      <p className="sub">
        Run {run.runId.slice(0, 8)} · <Status status={run.status} /> · as of {dateLabel(run.asOfDate)} · {run.depthMode} ·{' '}
        {run.claims} claim{run.claims === 1 ? '' : 's'}
      </p>
      <p className="sub">
        Requested {stamp(run.requestedAt)}
        {run.startedAt ? ` · started ${stamp(run.startedAt)}` : ''}
        {run.completedAt ? ` · finished ${stamp(run.completedAt)}` : ''}
      </p>
      {run.undated.documents + run.undated.facts > 0 && (
        <p className="sub">
          Left out because their date is unknown: {run.undated.documents} documents and{' '}
          {run.undated.facts} figures.
        </p>
      )}

      {run.thesisVersionId && (
        <p>
          <Link href={`/company/${run.companyId}`}>Read what the research found</Link>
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
        <>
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
        </>
      )}

      <h2>What it reads for</h2>
      {run.modules.length === 0 ? (
        <p className="sub">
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
    </>
  );
}
