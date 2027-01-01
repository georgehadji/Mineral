import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { documentPage } from '@mineral/db';
import { pool } from '../../../lib/pool';
import { isUuid, bytes, count, day, stamp } from '../../../lib/format';
import { dateLabel } from '../../../lib/plain';
import { Crumbs, Facts, Tier } from '../../ui';

export const metadata: Metadata = { title: 'Filing' };

/**
 * The filing, as stored. This is where a number ends up: the chunks are the
 * exact segmentation every citation points into, so the text here is the text
 * a claim quoted, not a re-fetch of the page it came from.
 */
export default async function DocumentVersionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ chunk?: string; claim?: string }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { chunk: citedChunkId, claim } = await searchParams;
  const filing = await documentPage(pool, id);
  if (!filing) notFound();

  const cited = filing.chunks.find((chunk) => chunk.chunkId === citedChunkId);

  return (
    <>
      <section className="opening">
        <div className="title">
          <Crumbs
            trail={claim && isUuid(claim) ? [[`/claim/${claim}`, 'The statement it backs']] : []}
            here="Filing"
          />
          <h1 className="filing-title">{filing.title}</h1>
          <p className="after">
            A {filing.documentType} from {filing.sourceName}, filed{' '}
            {filing.publishedAt ? `on ${dateLabel(day(filing.publishedAt))}` : 'on an unknown date'}. This is
            the copy Mineral read, word for word.
          </p>
          <p className="after actions">
            {cited && (
              <a className="press" href={`#chunk-${cited.chunkId}`}>
                Go to the quoted passage
              </a>
            )}
            {filing.canonicalUrl && (
              /* The stored copy is what the claims cite; the original is context. */
              <a href={filing.canonicalUrl} rel="noreferrer noopener nofollow" target="_blank">
                Open the original (in a new tab)
              </a>
            )}
          </p>
          <details className="after">
            <summary>About this copy</summary>
            <Facts
              rows={[
                ['Version', String(filing.versionNo)],
                ['Saved', stamp(filing.capturedAt)],
                ['Size', filing.byteSize === null ? null : bytes(filing.byteSize)],
                ['Text', `${count(filing.rawTextLength)} characters`],
                ['Quoted', `${count(filing.citations)} ${filing.citations === 1 ? 'time' : 'times'}`],
                ['Source', <Tier key="tier" tier={filing.sourceTier} />],
                ['Publisher', filing.publisher],
                ['Number', filing.externalId],
                ['Fingerprint', <code key="hash">{filing.contentHash}</code>],
              ]}
            />
            <p className="sub after">A stored copy never changes. A correction arrives as a new version.</p>
          </details>
        </div>
      </section>

      <section className="first">
        <h2>Text of the filing</h2>
        {filing.chunks.length === 0 ? (
          <p className="lead">No text is stored for this version. Open the original instead.</p>
        ) : (
          <div className="after">
            {filing.chunks.map((chunk, index) => {
              const before = filing.chunks[index - 1];
              const quoted = chunk.chunkId === citedChunkId;
              // Where it is, said once and not again until it changes.
              const where = [
                chunk.sectionPath !== before?.sectionPath && chunk.sectionPath,
                chunk.pageNo !== null && chunk.pageNo !== before?.pageNo && `page ${chunk.pageNo}`,
              ].filter(Boolean);
              return (
                <div
                  key={chunk.chunkId}
                  id={`chunk-${chunk.chunkId}`}
                  className={`chunk${quoted ? ' cited' : ''}`}
                >
                  <span className="sub">
                    {quoted ? `Quoted passage${where.length > 0 ? ': ' : ''}` : ''}
                    {quoted ? where.join(', ') : where.join(', ').replace(/^page/, 'Page')}
                  </span>
                  <div>{chunk.text}</div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
