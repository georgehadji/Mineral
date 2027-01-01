import Link from 'next/link';
import { notFound } from 'next/navigation';
import { runStatus } from '@mineral/db';
import { pool } from '../../../lib/pool';
import { isUuid, day, stamp } from '../../../lib/format';
import { retryRun } from '../../../lib/actions';
import { currentViewer } from '../../../lib/session';
import { failureText, Refusal, Status } from '../../ui';

const STAGE_NAMES: Record<string, string> = {
  verify: 'Verification',
  facilities: 'Sites',
  decide: 'Thesis and valuation',
};
const STOPPED = new Set(['failed', 'interrupted']);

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
  const viewer = stopped && !running ? await currentViewer() : null;

  return (
    <>
      {/* A running pipeline writes module rows as it goes, so the cheapest
          honest progress indicator is to fetch the page again. */}
      {running && <meta httpEquiv="refresh" content="4" />}
      <p className="crumbs">
        <Link href={`/company/${run.companyId}`}>back to the company</Link> · run
      </p>
      <h1>Run {run.runId.slice(0, 8)}</h1>
      <p className="sub">
        <Status status={run.status} /> · as of {day(run.asOfDate)} · {run.depthMode} ·{' '}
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
      {running && <p className="sub">Refreshing every few seconds.</p>}

      {run.thesisVersionId && (
        <p>
          <Link href={`/company/${run.companyId}`}>This run has a thesis. Read it.</Link>
        </p>
      )}

      {STOPPED.has(run.status) && (
        <p className="error">
          The research did not finish. {failureText(run.status === 'interrupted' ? 'interrupted' : run.failure)}
        </p>
      )}
      <Refusal code={refused} />
      {viewer && (
        <form action={retryRun} className="inline">
          <input type="hidden" name="runId" value={run.runId} />
          <button type="submit">Try again from where it stopped</button>
        </form>
      )}

      {run.stages.length > 0 && (
        <>
          <h2>After the research</h2>
          <table>
            <thead>
              <tr>
                <th>Stage</th>
                <th>Status</th>
                <th>Attempt</th>
                <th>Problem</th>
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
          </table>
        </>
      )}

      <h2>Modules</h2>
      <table>
        <thead>
          <tr>
            <th>Module</th>
            <th>Status</th>
            <th>Attempt</th>
            <th>Started</th>
          </tr>
        </thead>
        <tbody>
          {run.modules.map((module) => (
            <tr key={`${module.code}-${module.attempt}`}>
              <td>{module.code}</td>
              <td>
                <Status status={module.status} />
              </td>
              <td className="num">{module.attempt}</td>
              <td className="num sub">{stamp(module.startedAt)}</td>
            </tr>
          ))}
          {run.modules.length === 0 && (
            <tr>
              <td colSpan={4} className="sub">
                No module has started yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}
