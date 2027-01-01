import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { documentPage } from '@mineral/db';
import { chosenLang, chosenOriginal, chosenSay } from '../../../lib/chosen-lang';
import { sayIn } from '../../../lib/lang';
import { pool } from '../../../lib/pool';
import { isUuid, bytes, count, day, stamp } from '../../../lib/format';
import { dateLabel } from '../../../lib/plain';
import { Crumbs, Facts, Tier } from '../../ui';

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await chosenSay())('Filing', 'Έκθεση') });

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
  const lang = await chosenLang();
  const t = sayIn(lang);
  const original = await chosenOriginal();

  const filed = filing.publishedAt && dateLabel(day(filing.publishedAt), lang);
  const cited = filing.chunks.find((chunk) => chunk.chunkId === citedChunkId);

  return (
    <>
      <section className="opening">
        <div className="title">
          <Crumbs
            trail={claim && isUuid(claim) ? [[`/claim/${claim}`, t('The statement it backs', 'Η διαπίστωση που στηρίζει')]] : []}
            here={t('Filing', 'Έκθεση')}
          />
          <h1 className="filing-title" lang={original}>{filing.title}</h1>
          <p className="after">
            {t(
              `A ${filing.documentType} from ${filing.sourceName}, filed ${filed ? `on ${filed}` : 'on an unknown date'}. This is the copy Mineral read, word for word.`,
              `Έγγραφο ${filing.documentType} από ${filing.sourceName}, ${filed ? `με ημερομηνία ${filed}` : 'με άγνωστη ημερομηνία'}. Αυτό είναι το αντίγραφο που διάβασε το Mineral, λέξη προς λέξη, στη γλώσσα του.`,
            )}
          </p>
          <p className="after actions">
            {cited && (
              <a className="press" href={`#chunk-${cited.chunkId}`}>
                {t('Go to the quoted passage', 'Πήγαινε στο απόσπασμα')}
              </a>
            )}
            {filing.canonicalUrl && (
              /* The stored copy is what the claims cite; the original is context. */
              <a href={filing.canonicalUrl} rel="noreferrer noopener nofollow" target="_blank">
                {t('Open the original (in a new tab)', 'Άνοιξε το πρωτότυπο (σε νέα καρτέλα)')}
              </a>
            )}
          </p>
          <details className="after">
            <summary>{t('About this copy', 'Για αυτό το αντίγραφο')}</summary>
            <Facts
              rows={[
                [t('Version', 'Έκδοση'), String(filing.versionNo)],
                [t('Saved', 'Αποθηκεύτηκε'), stamp(filing.capturedAt, lang)],
                [t('Size', 'Μέγεθος'), filing.byteSize === null ? null : bytes(filing.byteSize, lang)],
                [t('Text', 'Κείμενο'), `${count(filing.rawTextLength, lang)} ${t('characters', 'χαρακτήρες')}`],
                [t('Quoted', 'Αναφέρθηκε'), `${count(filing.citations, lang)} ${filing.citations === 1 ? t('time', 'φορά') : t('times', 'φορές')}`],
                [t('Source', 'Πηγή'), <Tier key="tier" tier={filing.sourceTier} />],
                [t('Publisher', 'Εκδότης'), filing.publisher],
                [t('Number', 'Αριθμός'), filing.externalId],
                [t('Fingerprint', 'Αποτύπωμα'), <code key="hash">{filing.contentHash}</code>],
              ]}
            />
            <p className="sub after">
              {t(
                'A stored copy never changes. A correction arrives as a new version.',
                'Ένα αποθηκευμένο αντίγραφο δεν αλλάζει ποτέ. Κάθε διόρθωση έρχεται ως νέα έκδοση.',
              )}
            </p>
          </details>
        </div>
      </section>

      <section className="first">
        <h2>{t('Text of the filing', 'Το κείμενο της έκθεσης')}</h2>
        {filing.chunks.length === 0 ? (
          <p className="lead">
            {t(
              'No text is stored for this version. Open the original instead.',
              'Δεν υπάρχει κείμενο για αυτή την έκδοση. Άνοιξε το πρωτότυπο.',
            )}
          </p>
        ) : (
          <div className="after">
            {filing.chunks.map((chunk, index) => {
              const before = filing.chunks[index - 1];
              const quoted = chunk.chunkId === citedChunkId;
              // Where it is, said once and not again until it changes.
              const where = [
                chunk.sectionPath !== before?.sectionPath && chunk.sectionPath,
                chunk.pageNo !== null && chunk.pageNo !== before?.pageNo && `${t('page', 'σελίδα')} ${chunk.pageNo}`,
              ].filter(Boolean);
              return (
                <div
                  key={chunk.chunkId}
                  id={`chunk-${chunk.chunkId}`}
                  className={`chunk${quoted ? ' cited' : ''}`}
                >
                  <span className="sub">
                    {quoted ? `${t('Quoted passage', 'Το απόσπασμα')}${where.length > 0 ? ': ' : ''}` : ''}
                    {quoted ? where.join(', ') : where.join(', ').replace(/^(page|σελίδα)/, t('Page', 'Σελίδα'))}
                  </span>
                  <div lang={original}>{chunk.text}</div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
