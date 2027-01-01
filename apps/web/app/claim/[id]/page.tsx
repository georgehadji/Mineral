import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { claimDetail } from '@mineral/db';
import { pool } from '../../../lib/pool';
import { isUuid, day, exact, pct, stamp } from '../../../lib/format';
import { checkWords, dateLabel, trustOf } from '../../../lib/plain';
import { Crumbs, Facts, Status, Table, Tier } from '../../ui';

export const metadata: Metadata = { title: 'Statement' };

/** What a source does for the statement. */
const ROLES: Record<string, string> = {
  supports: 'This supports it:',
  contradicts: 'This speaks against it:',
  context: 'This gives the background:',
};

export default async function ClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const claim = await claimDetail(pool, id);
  if (!claim) notFound();

  return (
    <>
      <section className="opening">
        <div className="title">
          <Crumbs trail={[[`/company/${claim.companyId}`, claim.companyName]]} here="Statement" />
          <h1 className="statement">{claim.statement}</h1>
          <p className="after">
            <i className={`key ${trustOf(claim.status).key}`} />
            {trustOf(claim.status).label}.
          </p>
        </div>
      </section>

      <section className="split first">
        <h2>{claim.evidence.length === 1 ? 'The source behind it' : 'The sources behind it'}</h2>
        {claim.evidence.length === 0 ? (
          <p className="lead">
            It cites none. Only a guess or an open question may stand without a source, so read it as one.
          </p>
        ) : (
          <ul className="proofs">
            {claim.evidence.map((citation) => (
              <li key={citation.evidenceId}>
                <p>{ROLES[citation.role] ?? citation.role}</p>
                {citation.quote && (
                  <blockquote>
                    <span>{citation.quote}</span>
                  </blockquote>
                )}
                {citation.factVersionId && (
                  <p>
                    The figure on record for {(citation.factCode ?? 'this').replace(/_/g, ' ')} is{' '}
                    {exact(citation.factValue)} {citation.factUnit ?? ''}.
                  </p>
                )}
                {citation.documentVersionId && (
                  <p>
                    <Link
                      href={`/document/${citation.documentVersionId}?claim=${claim.claimId}${
                        citation.chunkId ? `&chunk=${citation.chunkId}#chunk-${citation.chunkId}` : ''
                      }`}
                    >
                      Read it in {citation.documentTitle ?? 'the filing'}
                    </Link>
                  </p>
                )}
                <p className="sub">
                  {[
                    citation.sectionPath,
                    citation.pageNo !== null && `page ${citation.pageNo}`,
                    citation.publishedAt && `filed ${dateLabel(day(citation.publishedAt))}`,
                    citation.sourceName,
                    citation.strength !== null && `strength ${pct(citation.strength)}`,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  {'. '}
                  {citation.sourceTier !== null && <Tier tier={citation.sourceTier} />}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {claim.checks.length > 0 && (
        <section className="split">
          <h2>How it was checked</h2>
          <Table label="Checks" wide>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col">Result</th>
                <th scope="col">What it found</th>
                <th scope="col">When</th>
              </tr>
            </thead>
            <tbody>
              {claim.checks.map((check, index) => (
                <tr key={`${check.checkType}-${check.checkedAt}-${index}`}>
                  <td>{checkWords(check.checkType)}</td>
                  <td>
                    <Status status={check.status} />
                  </td>
                  <td>{check.message ?? 'Nothing to add'}</td>
                  <td className="num">{stamp(check.checkedAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}

      {claim.otherVersions.length > 0 && (
        <section className="split">
          <div>
            <h2>What other runs said</h2>
            <p className="lead">When two runs disagree, both answers stay readable.</p>
          </div>
          <Table label="Answers from other runs" wide>
            <tbody>
              {claim.otherVersions.map((other) => (
                <tr key={other.claimId}>
                  <td className="num">{other.asOfDate ? dateLabel(day(other.asOfDate)) : 'No date'}</td>
                  <td>
                    <Status status={other.status} />
                  </td>
                  <td>
                    <Link href={`/claim/${other.claimId}`}>{other.statement}</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}

      <details className="expert">
        <summary>Details for experts</summary>
        <Facts
          rows={[
            ['Status', <Status key="status" status={claim.status} />],
            ['Confidence', claim.confidence === null ? null : pct(claim.confidence)],
            ['Kind', claim.claimType.replace(/_/g, ' ')],
            ['Key', <code key="key">{claim.claimKey}</code>],
            ['Written by', `${claim.createdBy === 'llm' ? 'AI' : claim.createdBy}${claim.moduleCode ? `, in ${claim.moduleCode}` : ''}`],
            ['Written on', stamp(claim.createdAt)],
            [
              'Research run',
              claim.runId && (
                <Link key="run" href={`/run/${claim.runId}`}>
                  {claim.runId.slice(0, 8)}
                  {claim.asOfDate ? `, as of ${dateLabel(claim.asOfDate)}` : ''}
                </Link>
              ),
            ],
          ]}
        />
      </details>
    </>
  );
}
