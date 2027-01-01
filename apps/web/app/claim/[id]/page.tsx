import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { claimDetail } from '@mineral/db';
import { chosenLang, chosenOriginal, chosenSay } from '../../../lib/chosen-lang';
import { sayIn, type Say } from '../../../lib/lang';
import { named } from '../../../lib/vocabulary';
import { pool } from '../../../lib/pool';
import { written } from '../../../lib/written';
import { isUuid, day, exact, pct, stamp } from '../../../lib/format';
import { checkWords, dateLabel, trustOf } from '../../../lib/plain';
import { Crumbs, Facts, Status, Table, Tier } from '../../ui';

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await chosenSay())('Statement', 'Διαπίστωση') });

/** What a source does for the statement. */
const roles = (t: Say): Record<string, string> => ({
  supports: t('This supports it:', 'Αυτό τη στηρίζει:'),
  contradicts: t('This speaks against it:', 'Αυτό μιλάει εναντίον της:'),
  context: t('This gives the background:', 'Αυτό δίνει το πλαίσιο:'),
});

export default async function ClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const claim = await claimDetail(pool, id);
  if (!claim) notFound();
  const lang = await chosenLang();
  const t = sayIn(lang);
  const original = await chosenOriginal();
  const words = await written([claim.statement, ...claim.otherVersions.map((other) => other.statement)]);

  return (
    <>
      <section className="opening">
        <div className="title">
          <Crumbs trail={[[`/company/${claim.companyId}`, claim.companyName]]} here={t('Statement', 'Διαπίστωση')} />
          <h1 className="statement" {...words(claim.statement)} />
          <p className="after">
            <i className={`key ${trustOf(claim.status, lang).key}`} />
            {trustOf(claim.status, lang).label}.
          </p>
          {lang === 'el' && (
            words(claim.statement).lang ? (
              <p className="sub">Η διαπίστωση δεν έχει μεταφραστεί ακόμα. Τα αποσπάσματα μένουν στη γλώσσα της έκθεσης.</p>
            ) : (
              <>
                <p className="sub">
                  Μετάφραση από AI. Το πρωτότυπο: <span lang="en">{claim.statement}</span>
                </p>
                <p className="sub">Τα αποσπάσματα μένουν στη γλώσσα της έκθεσης.</p>
              </>
            )
          )}
        </div>
      </section>

      <section className="split first">
        <h2>{claim.evidence.length === 1 ? t('The source behind it', 'Η πηγή της') : t('The sources behind it', 'Οι πηγές της')}</h2>
        {claim.evidence.length === 0 ? (
          <p className="lead">
            {t(
              'It cites none. Only a guess or an open question may stand without a source, so read it as one.',
              'Δεν αναφέρει καμία. Μόνο μια εικασία ή ένα ανοιχτό ερώτημα μπορεί να μείνει χωρίς πηγή, οπότε διάβασέ τη έτσι.',
            )}
          </p>
        ) : (
          <ul className="proofs">
            {claim.evidence.map((citation) => (
              <li key={citation.evidenceId}>
                <p>{roles(t)[citation.role] ?? citation.role}</p>
                {citation.quote && (
                  <blockquote>
                    <span lang={original}>{citation.quote}</span>
                  </blockquote>
                )}
                {citation.factVersionId && (
                  <p>
                    {t(
                      `The figure on record for ${(citation.factCode ?? 'this').replace(/_/g, ' ')} is`,
                      `Το καταχωρημένο ποσό${citation.factCode ? ` για «${named({ code: citation.factCode, name: citation.factCode.replace(/_/g, ' ') }, lang)}»` : ''} είναι`,
                    )}{' '}
                    {exact(citation.factValue, lang)} {citation.factUnit ?? ''}.
                  </p>
                )}
                {citation.documentVersionId && (
                  <p>
                    <Link
                      href={`/document/${citation.documentVersionId}?claim=${claim.claimId}${
                        citation.chunkId ? `&chunk=${citation.chunkId}#chunk-${citation.chunkId}` : ''
                      }`}
                    >
                      {t('Read it in', 'Διάβασέ το:')} {citation.documentTitle ?? t('the filing', 'στην έκθεση')}
                    </Link>
                  </p>
                )}
                <p className="sub">
                  {[
                    citation.sectionPath,
                    citation.pageNo !== null && `${t('page', 'σελίδα')} ${citation.pageNo}`,
                    citation.publishedAt && `${t('filed', 'κατατέθηκε')} ${dateLabel(day(citation.publishedAt), lang)}`,
                    citation.sourceName,
                    citation.strength !== null && `${t('strength', 'ισχύς')} ${pct(citation.strength)}`,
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
          <h2>{t('How it was checked', 'Πώς ελέγχθηκε')}</h2>
          <Table label={t('Checks', 'Έλεγχοι')} wide>
            <thead>
              <tr>
                <th scope="col">{t('Check', 'Έλεγχος')}</th>
                <th scope="col">{t('Result', 'Αποτέλεσμα')}</th>
                <th scope="col">{t('What it found', 'Τι βρήκε')}</th>
                <th scope="col">{t('When', 'Πότε')}</th>
              </tr>
            </thead>
            <tbody>
              {claim.checks.map((check, index) => (
                <tr key={`${check.checkType}-${check.checkedAt}-${index}`}>
                  <td>{checkWords(check.checkType, lang)}</td>
                  <td>
                    <Status status={check.status} />
                  </td>
                  <td lang={check.message ? original : undefined}>{check.message ?? t('Nothing to add', 'Τίποτα άλλο')}</td>
                  <td className="num">{stamp(check.checkedAt, lang)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}

      {claim.otherVersions.length > 0 && (
        <section className="split">
          <div>
            <h2>{t('What other runs said', 'Τι είπαν άλλες έρευνες')}</h2>
            <p className="lead">
              {t(
                'When two runs disagree, both answers stay readable.',
                'Όταν δύο έρευνες διαφωνούν, μένουν και οι δύο απαντήσεις.',
              )}
            </p>
          </div>
          <Table label={t('Answers from other runs', 'Απαντήσεις από άλλες έρευνες')} wide>
            <tbody>
              {claim.otherVersions.map((other) => (
                <tr key={other.claimId}>
                  <td className="num">{other.asOfDate ? dateLabel(day(other.asOfDate), lang) : t('No date', 'Χωρίς ημερομηνία')}</td>
                  <td>
                    <Status status={other.status} />
                  </td>
                  <td>
                    <Link href={`/claim/${other.claimId}`} {...words(other.statement)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}

      <details className="expert">
        <summary>{t('Details for experts', 'Λεπτομέρειες για ειδικούς')}</summary>
        <Facts
          rows={[
            [t('Status', 'Κατάσταση'), <Status key="status" status={claim.status} />],
            [t('Confidence', 'Βεβαιότητα'), claim.confidence === null ? null : pct(claim.confidence)],
            [t('Kind', 'Είδος'), claim.claimType.replace(/_/g, ' ')],
            [t('Key', 'Κλειδί'), <code key="key">{claim.claimKey}</code>],
            [t('Written by', 'Γράφτηκε από'), `${claim.createdBy === 'llm' ? 'AI' : claim.createdBy}${claim.moduleCode ? `, ${t('in', 'στο')} ${claim.moduleCode}` : ''}`],
            [t('Written on', 'Γράφτηκε στις'), stamp(claim.createdAt, lang)],
            [
              t('Research run', 'Έρευνα'),
              claim.runId && (
                <Link key="run" href={`/run/${claim.runId}`}>
                  {claim.runId.slice(0, 8)}
                  {claim.asOfDate ? `, ${t('as of', 'με στοιχεία έως')} ${dateLabel(claim.asOfDate, lang)}` : ''}
                </Link>
              ),
            ],
          ]}
        />
      </details>
    </>
  );
}
