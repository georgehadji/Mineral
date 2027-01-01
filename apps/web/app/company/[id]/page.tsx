import { cache } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { companyOverview, companyPage, type FindingView, type ThesisNodeView } from '@mineral/db';
import { chosenLang, chosenSay } from '../../../lib/chosen-lang';
import { sayIn, type Say } from '../../../lib/lang';
import { named } from '../../../lib/vocabulary';
import { pool } from '../../../lib/pool';
import { written, type Written } from '../../../lib/written';
import { currentViewer } from '../../../lib/session';
import { startRun } from '../../../lib/actions';
import { day, exact, isUuid, measure, pct, ratio, stamp } from '../../../lib/format';
import {
  cash,
  countryName,
  dateLabel,
  exchangeName,
  findingQuestions,
  fourQuestions,
  headline,
  livesOnOutsideMoney,
  outputWords,
  priceAgainstValue,
  siteStatusWords,
  stageWords,
  startingYear,
  trustGroups,
  trustOf,
  verdictWords,
  yearPhrase,
} from '../../../lib/plain';
import { ChartCard, Meter, Parts, Range, Rows, YearColumns, type Series } from '../../charts';
import { picturesOf } from '../../../lib/pictures';
import { inThe, list } from '../../../lib/chain';
import { Credits, LogoPlate, Opening, Photo } from '../../pictures';
import { SubmitButton } from '../../controls';
import { Confirm, Crumbs, Facts, Glossary, Refusal, Status, statusWord, Table, Verdict } from '../../ui';

const groups = (t: Say): [string, string, string][] => [
  [
    'DRIVER',
    t('What matters most', 'Τι μετράει περισσότερο'),
    t('The things that will decide how well this company does.', 'Όσα θα κρίνουν πόσο καλά θα πάει η εταιρεία.'),
  ],
  [
    'RISK',
    t('What could go wrong', 'Τι μπορεί να πάει στραβά'),
    t('Reasons it could do worse than hoped.', 'Λόγοι να πάει χειρότερα από ό,τι ελπίζουν.'),
  ],
  [
    'CATALYST',
    t('What could change things', 'Τι μπορεί να αλλάξει τα πράγματα'),
    t('Events that could move the company up or down.', 'Γεγονότα που μπορεί να την ανεβάσουν ή να την κατεβάσουν.'),
  ],
  [
    'UNKNOWN',
    t('What nobody could tell us', 'Τι δεν μπόρεσε να μας πει κανείς'),
    t('Questions its filings leave open.', 'Ερωτήματα που οι εκθέσεις της αφήνουν ανοιχτά.'),
  ],
];

const salesSeries = (t: Say): Series[] => [{ code: 'revenue', label: t('Sales', 'Πωλήσεις'), tone: 'violet' }];
const profitSeries = (t: Say): Series[] => [
  { code: 'net_income', label: t('Profit', 'Κέρδος'), tone: 'violet', below: { tone: 'loss', label: t('Loss', 'Ζημιά') } },
];
const buildingSeries = (t: Say): Series[] => [
  { code: 'operating_cash_flow', label: t('Cash from the business', 'Μετρητά από τη δραστηριότητα'), tone: 'violet' },
  { code: 'capital_expenditure', label: t('Spent on building', 'Έξοδα για έργα'), tone: 'ochre' },
];
const leftOverSeries = (t: Say): Series[] => [
  {
    code: 'free_cash_flow',
    label: t('Left over', 'Περίσσεψαν'),
    tone: 'violet',
    below: { tone: 'loss', label: t('Shortfall', 'Έλειψαν') },
  },
];
const savingsSeries = (t: Say): Series[] => [
  { code: 'cash_and_equivalents', label: t('Cash', 'Μετρητά'), tone: 'teal' },
  { code: 'total_debt', label: t('Debt', 'Χρέος'), tone: 'brick' },
];

/** The stored photograph of the metal step is of another rare earth, so this shows neodymium. */
const photoFor = (stage: string) => (stage === 'metal' ? 'neodymium' : stage);

const NODES_GREEK: Record<string, string> = {
  DRIVER: 'παράγοντας',
  RISK: 'κίνδυνος',
  CATALYST: 'καταλύτης',
  UNKNOWN: 'άγνωστο',
  CONCLUSION: 'συμπέρασμα',
  ASSUMPTION: 'υπόθεση',
};
/** Where an input of the value estimate comes from. */
const KINDS_GREEK: Record<string, string> = {
  fact: 'στοιχείο',
  assumption: 'υπόθεση',
  calculated: 'υπολογισμένο',
};
const nodeWord = (type: string, t: Say) => t(type.toLowerCase(), NODES_GREEK[type] ?? type.toLowerCase());

/** Where a node's anchor leads. Every node has one; that is what makes it a
 *  thesis rather than an opinion (report G, and the J.8 anchoring check). */
async function Anchor({ node }: { node: ThesisNodeView }) {
  const anchor = node.anchor;
  const lang = await chosenLang();
  const t = sayIn(lang);
  if (!anchor) return <span className="sub">{t('unanchored', 'χωρίς στήριγμα')}</span>;
  if (anchor.kind === 'claim') {
    return (
      <Link href={`/claim/${anchor.claimId}`}>
        {anchor.claimKey} <span className="sub">({statusWord(anchor.status, t)})</span>
      </Link>
    );
  }
  if (anchor.kind === 'assumption') {
    return (
      <a href={`#assumption-${anchor.code}`}>
        {anchor.code} = {exact(anchor.value, lang)}
      </a>
    );
  }
  return <a href="#valuation">{t('the valuation run', 'ο υπολογισμός της αξίας')}</a>;
}

/** The same lead, in words for a newcomer. */
async function Proof({ node }: { node: ThesisNodeView }) {
  const { anchor } = node;
  const lang = await chosenLang();
  const t = sayIn(lang);
  if (!anchor) return null;
  if (anchor.kind === 'claim') {
    const trust = trustOf(anchor.status, lang);
    return (
      <Link href={`/claim/${anchor.claimId}`} className="proof">
        <i className={`key ${trust.key}`} />{trust.label}
      </Link>
    );
  }
  return (
    <a href={anchor.kind === 'assumption' ? `#assumption-${anchor.code}` : '#valuation'} className="proof">
      {anchor.kind === 'assumption' ? t('Rests on an assumption', 'Στηρίζεται σε υπόθεση') : t(
        'Rests on the value estimate',
        'Στηρίζεται στην εκτίμηση αξίας',
      )}
    </a>
  );
}

/** A statement from the research, how far to trust it, and the way to its source. */
async function Finding({ finding, words }: { finding: FindingView; words: Written }) {
  const trust = trustOf(finding.status, await chosenLang());
  return (
    <li>
      <span {...words(finding.statement)} />{' '}
      <Link href={`/claim/${finding.claimId}`} className="proof">
        <i className={`key ${trust.key}`} />{trust.label}
      </Link>
    </li>
  );
}

const load = cache((id: string) => companyPage(pool, id));

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const company = isUuid(id) ? (await load(id))?.company : undefined;
  return { title: company ? (company.commonName ?? company.legalName) : (await chosenSay())('Not found', 'Δεν βρέθηκε') };
}

export default async function CompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ refused?: string }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { refused } = await searchParams;
  const page = await load(id);
  if (!page) notFound();

  const viewer = await currentViewer();
  const lang = await chosenLang();
  const t = sayIn(lang);
  const { company, thesis, nodes, assumptions, valuation, evidence, changed, runs } = page;
  const { years, balance, stages, facilities, findings } = await companyOverview(
    pool,
    id,
    thesis?.researchRunId ?? null,
  );

  const words = await written([
    thesis?.summary,
    ...nodes.map((node) => node.statement),
    ...findings.map((finding) => finding.statement),
    ...(changed?.nodes ?? []).flatMap((node) => [node.statement, node.previousStatement]),
    ...assumptions.map((assumption) => assumption.rationale),
  ]);

  const name = company.commonName ?? company.legalName;
  const country = countryName(company.countryCode, lang);
  const ranged = valuation?.outputs.some((output) => output.scenarios > 1) ?? false;
  const market = valuation?.check?.market ?? null;
  const against = market && priceAgainstValue(market, lang);
  const assumedGrowth = assumptions.find(({ code, inScenario }) => code === 'growth_rate' && inScenario)?.value ?? null;
  const past = valuation?.check?.pastYears ?? null;
  const typical = past && startingYear(past, valuation!.currency, lang);
  const shortYear = livesOnOutsideMoney(years, lang);
  const reasons = groups(t).map(([type, label, hint]) => ({
    label,
    hint,
    list: nodes.filter((node) => node.nodeType === type),
  })).filter(({ list }) => list.length > 0);
  const conclusions = nodes.filter((node) => node.nodeType === 'CONCLUSION');
  const leaned = nodes.filter((node) => node.nodeType === 'ASSUMPTION');
  const sound = findings.filter((finding) => trustOf(finding.status, lang).key !== 'failed');
  const answers = findingQuestions(lang).map(([code, question]) => ({
    question,
    list: sound.filter((finding) => finding.moduleCode === code),
  })).filter(({ list }) => list.length > 0);
  const trust = trustGroups(lang).map((group) => ({
    ...group,
    count: evidence.claimsByStatus
      .filter((row) => trustOf(row.status, lang).key === group.key)
      .reduce((total, row) => total + row.count, 0),
  }));
  const hasMoney = years.length > 0 || balance !== null;
  const { total_assets: owns, total_liabilities: owes } = balance?.figures ?? {};
  const preferred = balance?.figures.preferred_equity;
  // The total first: it counts the part of subsidiaries others own, as what the company owns does.
  const equity = balance?.figures.total_equity ?? balance?.figures.stockholders_equity;
  const unexplained =
    owns && owes && equity
      ? Math.abs(owns.value - owes.value - equity.value - (preferred?.value ?? 0)) > owns.value / 100
      : false;
  const titles = {
    sales: headline('sales', years, lang),
    profit: headline('profit', years, lang),
    building: headline('building', years, lang),
    cash: headline('cash', years, lang),
  };
  const traded = company.listings.map((l) =>
    t(`${exchangeName(l.mic, lang)} as ${l.ticker}`, `${l.ticker} (${exchangeName(l.mic, lang)})`),
  );
  const sitePhotos = picturesOf(
    stages.filter((stage) => facilities.some((site) => site.stageCode === stage.code)).map((stage) => photoFor(stage.code)),
    lang,
  );
  const sections = [
    answers.length > 0 && ['about', t('What it does', 'Τι κάνει')],
    ['chain', t('From mine to magnet', 'Από το ορυχείο στον μαγνήτη')],
    hasMoney && ['money', t('Its money', 'Τα χρήματά της')],
    reasons.length > 0 && ['reasons', t('For and against', 'Υπέρ και κατά')],
    ['valuation', t('What it is worth', 'Πόσο αξίζει')],
    thesis && ['proof', t('How solid is this', 'Πόσο στέκουν αυτά')],
    ['words', t('Words explained', 'Οι λέξεις με απλά λόγια')],
  ].filter((section): section is [string, string] => Array.isArray(section));

  return (
    <>
      <Opening
        title={`${t('', 'Η ')}${name} ${thesis ? verdictWords(thesis.verdict, lang).says : t(
          'has not been researched yet',
          'δεν έχει ερευνηθεί ακόμα',
        )}`}
        crumbs={<Crumbs here={name} />}
        beside={
          thesis ? (
            <>
              <p className="summary" {...words(thesis.summary)} />
              {conclusions.map((node) => (
                <p key={node.nodeId} className="after">
                  <span {...words(node.statement)} /> <Proof node={node} />
                </p>
              ))}
              <p className="sub after">{verdictWords(thesis.verdict, lang).meaning}</p>
              {lang === 'el' && (
                <p className="sub">
                  {words(thesis.summary).lang
                    ? 'Η έρευνα δεν έχει μεταφραστεί ακόμα. Τα κείμενά της είναι στα αγγλικά, όπως τα έγραψε το AI.'
                    : 'Το AI έγραψε την έρευνα στα αγγλικά και τη μετέφρασε άλλο μοντέλο AI.'}
                </p>
              )}
            </>
          ) : (
            <p className="summary">
              {hasMoney
                ? t(
                  'The charts below come straight from its official filings. Nobody has weighed up the good and the bad so far.',
                  'Τα διαγράμματα πιο κάτω βγαίνουν κατευθείαν από τις επίσημες εκθέσεις της. Κανείς δεν έχει ζυγίσει ακόμα τα καλά και τα κακά.',
                )
                : evidence.documents > 0
                  ? t(
                    'Its filings are on record, but they gave us no yearly figures to draw.',
                    'Έχουμε τις εκθέσεις της, αλλά δεν μας έδωσαν ετήσια ποσά για διάγραμμα.',
                  )
                  : t(
                    'We have no filings for this company, so there are no figures to show. A company that does not report in the US needs its reports added as PDFs.',
                    'Δεν έχουμε εκθέσεις για αυτή την εταιρεία, άρα ούτε ποσά. Μια εταιρεία που δεν καταθέτει εκθέσεις στις ΗΠΑ χρειάζεται τις εκθέσεις της σε PDF.',
                  )}
            </p>
          )
        }
      >
        <LogoPlate company={name} />
        {/* The legal name stands in when neither a country nor an exchange is on record. */}
        <p>
          {country || traded.length > 0
            ? t(
                [country && `Based in ${inThe(country)}`, traded.length > 0 && `traded on ${list(traded, lang)}`]
                  .filter(Boolean)
                  .join(', ')
                  .replace(/^t/, 'T'),
                [country && `Έδρα: ${country}`, traded.length > 0 && `Μετοχή: ${list(traded, lang)}`]
                  .filter(Boolean)
                  .join('. '),
              )
            : company.legalName}
          .
        </p>
        {thesis && (
          <>
            <Meter value={thesis.confidence} label={t(
              'How sure the research is of this:',
              'Πόσο σίγουρη είναι η έρευνα για αυτό:',
            )} />
            <p className="sub">
              {t(
                `That is not the chance of the share price going up. An AI wrote this on ${dateLabel(day(thesis.createdAt), lang)}. Not investment advice.`,
                `Δεν είναι η πιθανότητα να ανέβει η μετοχή. Το έγραψε AI στις ${dateLabel(day(thesis.createdAt), lang)}. Δεν είναι επενδυτική συμβουλή.`,
              )}
            </p>
          </>
        )}
      </Opening>
      <nav className="jump" aria-label={t('On this page', 'Σε αυτή τη σελίδα')}>
        {sections.map(([anchor, label]) => (
          <a key={anchor} href={`#${anchor}`}>
            {label}
          </a>
        ))}
      </nav>

      {hasMoney && (
        <section>
          <h2>{t('Four quick questions', 'Τέσσερις γρήγορες ερωτήσεις')}</h2>
          <div className="questions">
            {fourQuestions(years, balance, lang).map(({ question, tone, answer, detail }) => (
              <div key={question}>
                <p>{question}</p>
                <p className={`answer ${tone}`}>{answer}</p>
                <p>{detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {answers.length > 0 && (
        <section className="split">
          <div>
            <h2 id="about">{t('What it does', 'Τι κάνει')}</h2>
            <p className="lead">
              {t(
                'An AI wrote these from the filings. Open a question to read its answer.',
                'Τα έγραψε AI από τις εκθέσεις. Άνοιξε μια ερώτηση για να διαβάσεις την απάντηση.',
              )}
            </p>
          </div>
          <div>
            {answers.map(({ question, list: found }, index) => (
              <details key={question} className="ask" open={index < 2}>
                <summary>{question}</summary>
                <ul className="findings">
                  {found.map((finding) => (
                    <Finding key={finding.claimId} finding={finding} words={words} />
                  ))}
                </ul>
              </details>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 id="chain">{t('From mine to magnet', 'Από το ορυχείο στον μαγνήτη')}</h2>
        <p className="lead">
          {t(
            'Rare earths pass through these steps before they end up in a car or a wind turbine.',
            'Οι σπάνιες γαίες περνούν από αυτά τα βήματα πριν φτάσουν σε ένα αυτοκίνητο ή μια ανεμογεννήτρια.',
          )}{' '}
          {facilities.length > 0
            ? t(
              `The large stops are where ${name} has a site.`,
              `Οι μεγάλες στάσεις είναι εκεί όπου η ${name} έχει εγκατάσταση.`,
            )
            : t(
                `We have no record yet of where ${name} has a site.`,
                `Δεν έχουμε ακόμα στοιχεία για το πού έχει εγκαταστάσεις η ${name}.`,
              )}{' '}
          <Link href="/supply-chain/ndpr_oxide">{t(
            'See every company along this chain',
            'Δες όλες τις εταιρείες αυτής της αλυσίδας',
          )}</Link>
        </p>
        <ol className="stops">
          {stages.map((stage) => {
            const sites = facilities.filter((site) => site.stageCode === stage.code);
            const [photo] = sites.length > 0 ? picturesOf([photoFor(stage.code)], lang) : [];
            return (
              <li key={stage.code} className={sites.length > 0 ? 'on' : ''}>
                <h3>{named(stage, lang)}</h3>
                <span className="sub">{stageWords(stage.code, lang)}</span>
                {sites.map((site) => (
                  <span key={site.facilityId} className="site">
                    <strong>{site.name}</strong>,{' '}
                    {[countryName(site.countryCode, lang), siteStatusWords(site.status, lang)].filter(Boolean).join(', ')}
                  </span>
                ))}
                {photo && <Photo picture={photo} sizes="260px" />}
              </li>
            );
          })}
        </ol>
        {sitePhotos.length > 0 && (
          <p className="sub after">
            {t(
              'The photographs show what each step looks like, not necessarily at this company or with this ore.',
              'Οι φωτογραφίες δείχνουν πώς είναι το κάθε βήμα, όχι απαραίτητα σε αυτή την εταιρεία ή με αυτό το μετάλλευμα.',
            )}
          </p>
        )}
      </section>

      {hasMoney && (
        <section>
          <h2 id="money">{t('Its money', 'Τα χρήματά της')}</h2>
          <p className="lead">
            {t(
              'Every bar is a figure from the company’s own official reports. Point at a year, or tap it, for details.',
              'Κάθε στήλη είναι ένα ποσό από τις επίσημες εκθέσεις της εταιρείας. Δείξε ή πάτησε μια χρονιά για λεπτομέρειες.',
            )}
            {thesis &&
              years.length > 0 &&
              t(
                ` The newest full year here is ${yearPhrase(years.at(-1)!.periodEnd, lang)}. The research above may quote newer reports.`,
                ` Η πιο πρόσφατη πλήρης χρονιά εδώ είναι ${yearPhrase(years.at(-1)!.periodEnd, lang)}. Η έρευνα πιο πάνω μπορεί να αναφέρει νεότερες εκθέσεις.`,
              )}
          </p>
          <div className="charts">
            {titles.sales && (
              <ChartCard title={titles.sales} meaning={t(
                'Sales are what customers paid, before any costs.',
                'Πωλήσεις είναι όσα πλήρωσαν οι πελάτες, πριν από κάθε έξοδο.',
              )}>
                <YearColumns years={years} series={salesSeries(t)} />
              </ChartCard>
            )}
            {titles.profit && (
              <ChartCard title={titles.profit} meaning={t(
                'What is left of sales after every cost. Bars below the line are losses.',
                'Ό,τι μένει από τις πωλήσεις μετά από κάθε έξοδο. Στήλες κάτω από τη γραμμή είναι ζημιές.',
              )}>
                <YearColumns years={years} series={profitSeries(t)} />
              </ChartCard>
            )}
            {titles.building && (
              <ChartCard title={titles.building} meaning={t(
                'Cash that came in from day-to-day business, next to what it spent on mines, plants and machines. Any shortfall comes from savings, loans or new shares.',
                'Τα μετρητά που έφερε η καθημερινή δραστηριότητα, δίπλα σε όσα ξόδεψε για ορυχεία, εργοστάσια και μηχανήματα. Ό,τι λείπει καλύπτεται από αποταμιεύσεις, δάνεια ή νέες μετοχές.',
              )}>
                <YearColumns years={years} series={buildingSeries(t)} />
              </ChartCard>
            )}
            {titles.cash && (
              <ChartCard title={titles.cash} meaning={t(
                'Cash it can use at once, next to total debt, on the last day of each financial year. Money in term deposits and other short-term investments is not in these bars.',
                'Μετρητά που μπορεί να χρησιμοποιήσει αμέσως, δίπλα στο συνολικό χρέος, την τελευταία ημέρα κάθε οικονομικού έτους. Οι προθεσμιακές καταθέσεις και άλλες βραχυπρόθεσμες επενδύσεις δεν είναι μέσα σε αυτές τις στήλες.',
              )}>
                <YearColumns years={years} series={savingsSeries(t)} />
              </ChartCard>
            )}
            {balance && owns && (
              <ChartCard
                title={
                  t(
                    `It owns ${cash(owns.value, owns.currency, lang)} of things`,
                    `Έχει περιουσία ${cash(owns.value, owns.currency, lang)}`,
                  ) +
                  (owes ? `${t(' and owes ', ' και χρωστάει ')}${cash(owes.value, owes.currency, lang)}` : '')
                }
                meaning={t(
                  `Values in its own books on ${dateLabel(balance.asOfDate, lang)}. The stock market may value it very differently.`,
                  `Αξίες από τα βιβλία της στις ${dateLabel(balance.asOfDate, lang)}. Το χρηματιστήριο μπορεί να την αποτιμά πολύ διαφορετικά.`,
                )}
              >
                <Rows
                  rows={[
                    { label: t('Owns', 'Έχει'), note: t(
                      'plants, land, cash, stock',
                      'εργοστάσια, γη, μετρητά, εμπορεύματα',
                    ), tone: 'violet' as const, figure: owns },
                    ...(owes ? [{ label: t('Owes', 'Χρωστάει'), note: t(
                      'loans, bills, other duties',
                      'δάνεια, λογαριασμοί, άλλες υποχρεώσεις',
                    ), tone: 'ochre' as const, figure: owes }] : []),
                    ...(equity ? [{ label: t("Shareholders' part", 'Μερίδιο των μετόχων'), note: t(
                      'the owners’ share in its books',
                      'το μερίδιο των ιδιοκτητών στα βιβλία της',
                    ), tone: 'teal' as const, figure: equity }] : []),
                    ...(preferred ? [{ label: t('Preferred shares', 'Προνομιούχες μετοχές'), note: t(
                      'paid before ordinary shares',
                      'πληρώνονται πριν από τις κοινές',
                    ), tone: 'brick' as const, figure: preferred }] : []),
                  ]}
                />
                {unexplained && (
                  <p className="sub">
                    {t(
                      'The parts do not add up to what it owns. The rest is something we have no figure for, such as special shares that are listed apart from both.',
                      'Τα μέρη δεν βγάζουν όλα μαζί όσα έχει. Το υπόλοιπο είναι κάτι για το οποίο δεν έχουμε ποσό, όπως ειδικές μετοχές που γράφονται χωριστά και από τα δύο.',
                    )}
                  </p>
                )}
              </ChartCard>
            )}
          </div>
        </section>
      )}

      {reasons.length > 0 && (
        <section>
          <h2 id="reasons">{t('For and against', 'Υπέρ και κατά')}</h2>
          <div className="after">
            {reasons.map(({ label, hint, list: reasonsFound }) => (
              <div key={label} className="split">
                <div>
                  <h3>{label}</h3>
                  <p>{hint}</p>
                </div>
                <ul className="reasons">
                  {reasonsFound.map((node) => (
                    <li key={node.nodeId}>
                      <p {...words(node.statement)} />
                      <div className="sub">
                        {node.confidence !== null && <span>{t(
                          `${pct(node.confidence)} sure`,
                          `Βεβαιότητα ${pct(node.confidence)}`,
                        )}</span>}
                        <Proof node={node} />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 id="valuation">{t('What it is worth', 'Πόσο αξίζει')}</h2>
        {valuation ? (
          <>
            <p className="lead">
              {t(
                'An estimate, made by adding up the cash the company might bring in over the coming years. It depends heavily on the guesses listed under “Details for experts”. It is not what its shares cost today.',
                'Μια εκτίμηση που αθροίζει τα μετρητά που μπορεί να φέρει η εταιρεία τα επόμενα χρόνια. Εξαρτάται πολύ από τις υποθέσεις που θα βρεις στις «Λεπτομέρειες για ειδικούς». Δεν είναι η σημερινή τιμή των μετοχών της.',
              )}
            </p>
            <div className="worth">
              {valuation.outputs.map((output) => {
                const show = (value: number) =>
                  output.unit === valuation.currency
                    ? cash(value, valuation.currency, lang)
                    : measure(value, output.unit, valuation.currency, lang);
                return (
                  <div key={output.code}>
                    <p>{outputWords(output.code, output.name, lang)}</p>
                    <p className="answer">{show(output.value)}</p>
                    {output.scenarios > 1 && (
                      <Range low={output.low} value={output.value} high={output.high} format={show} />
                    )}
                  </div>
                );
              })}
            </div>
            {ranged && (
              <p className="sub">
                {t(
                  'The lowest case puts every one of those guesses at the worse end of what the research found reasonable, and the highest case puts each at the better end. The wider the gap, the less the middle figure means.',
                  'Το χαμηλότερο σενάριο βάζει κάθε υπόθεση στο χειρότερο άκρο από όσα η έρευνα βρήκε λογικά, και το υψηλότερο στο καλύτερο. Όσο πιο μεγάλη η απόσταση, τόσο λιγότερα λέει το μεσαίο ποσό.',
                )}
              </p>
            )}
            {valuation.check?.laterYearsShare != null && (
              <p className="sub">
                {t(
                  `${pct(valuation.check.laterYearsShare)} of the middle figure comes from the years after the ones it projects one by one. That part is the hardest to know.`,
                  `Το ${pct(valuation.check.laterYearsShare)} του μεσαίου ποσού προέρχεται από τα χρόνια μετά από εκείνα που προβλέπει ένα προς ένα. Αυτό το κομμάτι είναι το πιο δύσκολο να το ξέρει κανείς.`,
                )}
              </p>
            )}
            {past && typical && (
              <>
                <h3 className="apart">{t('Was the starting year a normal one?', 'Ήταν συνηθισμένη η χρονιά από την οποία ξεκινάει;')}</h3>
                <p className="lead">
                  {t('The estimate starts from one year:', 'Η εκτίμηση ξεκινάει από μία χρονιά:')}{' '}
                  {yearPhrase(past.years.at(-1)!.periodEnd, lang)}. {typical.detail}
                </p>
                <div className="charts">
                  <ChartCard
                    title={typical.title}
                    meaning={t(
                      'Cash from day-to-day business, less what it spent on mines, plants and machines.',
                      'Μετρητά από την καθημερινή δραστηριότητα, μείον όσα ξόδεψε για ορυχεία, εργοστάσια και μηχανήματα.',
                    )}
                  >
                    <YearColumns
                      years={past.years.map(({ periodEnd, value }) => ({
                        periodStart: periodEnd,
                        periodEnd,
                        figures: { free_cash_flow: { value, currency: valuation.currency, sourceDocumentVersionId: null } },
                      }))}
                      series={leftOverSeries(t)}
                    />
                  </ChartCard>
                </div>
              </>
            )}
            <h3 className="apart">{t('Is the price below the value?', 'Είναι η τιμή κάτω από την αξία;')}</h3>
            {market ? (
              <>
                <div className="worth">
                  <div>
                    <p>
                      {t(
                        'What the whole business costs at its share price',
                        'Πόσο κοστίζει όλη η επιχείρηση με την τιμή της μετοχής',
                      )}
                    </p>
                    <p className="answer">
                      {market.wholeBusiness === null ? '--' : cash(market.wholeBusiness, valuation.currency, lang)}
                    </p>
                    <p className="sub">
                      {t(
                        `All its shares at ${exact(market.price, lang)} ${valuation.currency} each, plus its debt${market.countsMinority ? ' and the part of its subsidiaries that others own' : ''}, less its cash. Price of ${dateLabel(market.priceDate, lang)}, from`,
                        `Όλες οι μετοχές της προς ${exact(market.price, lang)} ${valuation.currency}, συν το χρέος${market.countsMinority ? ' και το μερίδιο που έχουν άλλοι στις θυγατρικές της' : ''}, μείον τα μετρητά της. Τιμή στις ${dateLabel(market.priceDate, lang)}, από`,
                      )}{' '}
                      <a href={market.source} rel="noreferrer">{new URL(market.source).hostname}</a>.
                    </p>
                  </div>
                  {against && (
                    <div>
                      <p>{t('Where that leaves a buyer', 'Τι σημαίνει αυτό για έναν αγοραστή')}</p>
                      <p className={`answer ${against.tone}`}>{against.answer}</p>
                      <p className="sub">{against.detail}</p>
                    </div>
                  )}
                  {market.impliedGrowth !== null && (
                    <div>
                      <p>{t('What the price takes for granted', 'Τι θεωρεί δεδομένο η τιμή')}</p>
                      <p className="answer">{pct(market.impliedGrowth)} {t('a year', 'τον χρόνο')}</p>
                      <p className="sub">
                        {t(
                          'How fast its spare cash would have to grow, in the years projected one by one, to be worth this price.',
                          'Πόσο γρήγορα πρέπει να μεγαλώνουν τα μετρητά που της περισσεύουν, στα χρόνια που προβλέπονται ένα προς ένα, για να αξίζει αυτή την τιμή.',
                        )}
                        {assumedGrowth !== null &&
                          t(` The research assumed ${pct(assumedGrowth)}.`, ` Η έρευνα υπέθεσε ${pct(assumedGrowth)}.`)}
                      </p>
                    </div>
                  )}
                </div>
                <p className="sub">
                  {t(
                    'The price only shows what people pay. It does not say what will happen next, so Mineral draws no price chart and makes no price forecast.',
                    'Η τιμή δείχνει μόνο τι πληρώνει ο κόσμος. Δεν λέει τι θα γίνει μετά, γι’ αυτό το Mineral δεν έχει διάγραμμα τιμής και δεν κάνει προβλέψεις τιμής.',
                  )}
                </p>
              </>
            ) : (
              <p className="lead">
                {t(
                  'No share price has been entered for this company, so there is nothing to compare yet.',
                  'Δεν έχει καταχωρηθεί τιμή μετοχής για αυτή την εταιρεία, άρα δεν υπάρχει ακόμα κάτι να συγκριθεί.',
                )}
              </p>
            )}
          </>
        ) : (
          <>
          <p className="lead">
            {thesis
              ? t(
                'There is no estimate: this research came without one. ',
                'Δεν υπάρχει εκτίμηση: αυτή η έρευνα δεν έδωσε. ',
              )
              : t(
                  'There is no estimate yet, because Mineral has not finished any research on this company. ',
                  'Δεν υπάρχει εκτίμηση ακόμα, γιατί το Mineral δεν έχει ολοκληρώσει έρευνα για αυτή την εταιρεία. ',
                )}
            {t(
              'It gives one only when a company had a year in which the business brought in more cash than it spent on building. Without such a year, any number would be a guess dressed up as a fact.',
              'Δίνει εκτίμηση μόνο όταν η εταιρεία είχε μια χρονιά που η δραστηριότητά της έφερε περισσότερα μετρητά από όσα ξόδεψε σε έργα. Χωρίς τέτοια χρονιά, κάθε αριθμός θα ήταν εικασία που παριστάνει το γεγονός.',
            )}
          </p>
          {shortYear && (
            <p className="lead">
              {t(
                `In ${shortYear} it spent more on building than the business brought in. Buying its shares is a bet on what it may become, which the investor Benjamin Graham called speculation rather than investment. That does not make it a bad company.`,
                `Ξόδεψε σε έργα περισσότερα από όσα έφερε η δραστηριότητά της ${shortYear}. Όποιος αγοράζει τη μετοχή της στοιχηματίζει σε αυτό που μπορεί να γίνει, κάτι που ο επενδυτής Benjamin Graham ονόμαζε κερδοσκοπία και όχι επένδυση. Αυτό δεν την κάνει κακή εταιρεία.`,
              )}
            </p>
          )}
          </>
        )}
      </section>

      {thesis && (
        <section>
          <h2 id="proof">{t('How solid is this', 'Πόσο στέκουν αυτά')}</h2>
          <p className="lead">
            {t(
              `The research made ${evidence.claims} statements about ${name} and backed them with ${evidence.citations} references. This is how far each can be trusted.`,
              `Η έρευνα έκανε ${evidence.claims} διαπιστώσεις για την ${name} και τις στήριξε σε ${evidence.citations} παραπομπές. Να πόσο μπορείς να εμπιστευτείς την καθεμία.`,
            )}
          </p>
          <Parts parts={trust} />
          <p className="sub after">
            {t(
              'Statements that failed a check are left out of “What it does”. Every label next to a statement opens its source.',
              'Όσες διαπιστώσεις δεν πέρασαν έναν έλεγχο δεν εμφανίζονται στο «Τι κάνει». Κάθε ετικέτα δίπλα σε μια διαπίστωση ανοίγει την πηγή της.',
            )}
          </p>
        </section>
      )}

      <section>
        <h2 id="words">{t('Words explained', 'Οι λέξεις με απλά λόγια')}</h2>
        <div className="after">
          <Glossary />
        </div>
      </section>

      <details className="expert">
        <summary>{t('Details for experts', 'Λεπτομέρειες για ειδικούς')}</summary>
      {changed && (
        <>
          <h2>{t('What changed since', 'Τι άλλαξε από την έκδοση')} {t('v', '')}{changed.previousVersionNo}</h2>
          <div>
            {changed.verdictFrom !== changed.verdictTo && (
              <p>
                {t('Verdict', 'Συμπέρασμα: από')} <Verdict verdict={changed.verdictFrom} /> {t('to', 'σε')}{' '}
                <Verdict verdict={changed.verdictTo} />
              </p>
            )}
            <p className="sub">
              {t('Confidence', 'Βεβαιότητα: από')} {pct(changed.confidenceFrom)} {t('to', 'σε')} {pct(changed.confidenceTo)}
            </p>
            {changed.assumptions.map((assumption) => (
              <p key={assumption.code} className="sub">
                {assumption.code}: {exact(assumption.from, lang)} {t('to', 'σε')} {exact(assumption.to, lang)}
              </p>
            ))}
            {changed.nodes.length === 0 && changed.assumptions.length === 0 && (
              <p className="sub">
                {t(
                  'The thesis restated itself without changing what it rests on.',
                  'Το συμπέρασμα διατυπώθηκε ξανά, χωρίς να αλλάξει αυτό στο οποίο στηρίζεται.',
                )}
              </p>
            )}
            <ul className="changes">
              {changed.nodes.map((node) => (
                <li key={`${node.change}-${node.nodeType}-${node.key}-${node.statement}`}>
                  <span className={`tag ${node.change === 'removed' ? 'bad' : 'warn'}`}>
                    {node.change === 'added' ? t('Added', 'Νέο') : node.change === 'removed' ? t('Removed', 'Αφαιρέθηκε') : t('Reworded', 'Νέα διατύπωση')}
                  </span>{' '}
                  {nodeWord(node.nodeType, t)}: <span {...words(node.statement)} />
                  {node.previousStatement && node.change === 'restated' && (
                    <span className="sub"> ({t('was', 'πριν')}: <span {...words(node.previousStatement)} />)</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}

      {leaned.length > 0 && (
        <>
          <h2>{t('Assumptions the thesis names', 'Υποθέσεις που αναφέρει το συμπέρασμα')}</h2>
          <Table label={t('Assumptions the thesis names', 'Υποθέσεις που αναφέρει το συμπέρασμα')} wide>
            <tbody>
              {leaned.map((node) => (
                <tr key={node.nodeId}>
                  <td {...words(node.statement)} />
                  <td className="num">{pct(node.confidence)}</td>
                  <td>
                    <Anchor node={node} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}

      {valuation && (
        <>
          <h2>{t('How the value was worked out', 'Πώς υπολογίστηκε η αξία')}</h2>
          <p className="sub">
            {t('Method', 'Μέθοδος')} {valuation.method}, {t('engine', 'μηχανή')} {valuation.engine} {valuation.engineVersion},{' '}
            {t('scenario', 'σενάριο')} {valuation.scenarioName ?? t('not named', 'χωρίς όνομα')}, {t('on', 'στις')}{' '}
            {stamp(valuation.calculatedAt, lang)}.
          </p>
          <Table label={t('Value estimate', 'Εκτίμηση αξίας')}>
            <thead>
              <tr>
                <th scope="col">{t('Output', 'Αποτέλεσμα')}</th>
                <th scope="col">{t('Value', 'Ποσό')}</th>
                {ranged && <th scope="col">{t('Range across scenarios', 'Εύρος στα σενάρια')}</th>}
              </tr>
            </thead>
            <tbody>
              {valuation.outputs.map((output) => (
                <tr key={output.code}>
                  <td>{named(output, lang)}</td>
                  <td className="num">{measure(output.value, output.unit, valuation.currency, lang)}</td>
                  {ranged && (
                    <td className="num sub">
                      {measure(output.low, output.unit, valuation.currency, lang)} {t('to', 'έως')}{' '}
                      {measure(output.high, output.unit, valuation.currency, lang)}
                      {` (${output.scenarios} ${t('scenarios', 'σενάρια')})`}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>

          <h3>{t('What went in', 'Τι μπήκε στον υπολογισμό')}</h3>
          <Table label={t('What went into the value estimate', 'Τι μπήκε στην εκτίμηση αξίας')} wide>
            <thead>
              <tr>
                <th scope="col">{t('Input', 'Στοιχείο')}</th>
                <th scope="col">{t('Value', 'Ποσό')}</th>
                <th scope="col">{t('Kind', 'Είδος')}</th>
                <th scope="col">{t('Source', 'Πηγή')}</th>
              </tr>
            </thead>
            <tbody>
              {valuation.inputs.map((input) => (
                <tr key={`${input.kind}-${input.role ?? input.code}`}>
                  <td>{named(input, lang)}</td>
                  <td className="num">
                    {measure(input.value, input.unit, valuation.currency, lang)}
                  </td>
                  <td>
                    <span className="tag">{t(input.kind, KINDS_GREEK[input.kind] ?? input.kind)}</span>
                  </td>
                  <td>
                    {input.sourceDocumentVersionId ? (
                      <Link href={`/document/${input.sourceDocumentVersionId}`}>
                        {t('the filing it was read from', 'η έκθεση από όπου διαβάστηκε')}
                      </Link>
                    ) : input.kind === 'assumption' ? (
                      <a href={`#assumption-${input.code}`}>{t('approved assumption', 'εγκεκριμένη υπόθεση')}</a>
                    ) : (
                      <span className="sub">{t(
                        'calculated from the filed figures listed here',
                        'υπολογισμένο από τα ποσά των εκθέσεων που βλέπεις εδώ',
                      )}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}

      <h2>{t('Assumptions', 'Υποθέσεις')}</h2>
      {assumptions.length === 0 ? (
        <p className="sub">
          {t(
            'No assumptions proposed for this company yet.',
            'Δεν έχουν προταθεί ακόμα υποθέσεις για αυτή την εταιρεία.',
          )}
        </p>
      ) : (
        <Table label={t('Assumptions', 'Υποθέσεις')} wide>
          <thead>
            <tr>
              <th scope="col">{t('Code', 'Κωδικός')}</th>
              <th scope="col">{t('Value', 'Ποσό')}</th>
              <th scope="col">{t('Range', 'Εύρος')}</th>
              <th scope="col">{t('Status', 'Κατάσταση')}</th>
              <th scope="col">{t('Basis', 'Βάση')}</th>
            </tr>
          </thead>
          <tbody>
            {assumptions.map((assumption) => (
              <tr key={assumption.assumptionVersionId} id={`assumption-${assumption.code}`}>
                <td>
                  {assumption.code}
                  <div className="sub">
                    {t('Version', 'Έκδοση')} {assumption.versionNo}, {t('proposed by', 'πρόταση:')} {assumption.proposedBy}
                    {assumption.approvedBy ? `, ${t('approved by', 'έγκριση:')} ${assumption.approvedBy}` : ''}
                  </div>
                </td>
                <td className="num">{ratio(assumption.value, assumption.unit, lang)}</td>
                <td className="num sub">
                  {assumption.minValue === null && assumption.maxValue === null
                    ? '--'
                    : `${exact(assumption.minValue, lang)} ${t('to', 'έως')} ${exact(assumption.maxValue, lang)}`}
                </td>
                <td>
                  <Status status={assumption.status} />{' '}
                  {assumption.inScenario && <span className="tag good">{t('in scenario', 'στο σενάριο')}</span>}
                </td>
                <td>
                  {assumption.sourceClaimId ? (
                    <Link href={`/claim/${assumption.sourceClaimId}`}>
                      {assumption.sourceClaimKey}
                    </Link>
                  ) : (
                    <span className="sub">--</span>
                  )}
                  {assumption.rationale && <div className="sub" {...words(assumption.rationale)} />}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <h2>{t('Evidence', 'Τεκμήρια')}</h2>
      <Facts
        rows={[
          [t('Claims in this run', 'Διαπιστώσεις σε αυτή την έρευνα'), String(evidence.claims)],
          [t('Citations', 'Παραπομπές'), String(evidence.citations)],
          [t('Documents', 'Έγγραφα'), String(evidence.documents)],
          [t('Chunks', 'Αποσπάσματα κειμένου'), String(evidence.chunks)],
          [t('Promoted facts', 'Καταχωρημένα στοιχεία'), String(evidence.promotedFacts)],
        ]}
      />
      {evidence.promotedFacts === 0 && (
        <p className="sub">
          {t(
            'No financial figures on record. They are read from the data a company files with the SEC, or from the statements in its annual report once that is added as a PDF.',
            'Δεν έχουμε οικονομικά στοιχεία. Διαβάζονται από όσα καταθέτει μια εταιρεία στην SEC ή από τις καταστάσεις στην ετήσια έκθεσή της, όταν προστεθεί σε PDF.',
          )}
        </p>
      )}
      {evidence.claimsByStatus.length > 0 && (
        <p className="sub">
          {t('Claims by status:', 'Διαπιστώσεις ανά κατάσταση:')}{' '}
          {evidence.claimsByStatus.map((row) => `${row.count} ${statusWord(row.status, t).toLowerCase()}`).join(', ')}.
        </p>
      )}

      </details>

      <section>
      <h2 id="runs">{t('Research runs', 'Έρευνες')}</h2>
      <p className="lead">
        {t(
          'A run reads the filings on record and writes the research above from scratch.',
          'Κάθε έρευνα διαβάζει τις εκθέσεις που έχουμε και γράφει από την αρχή όσα είδες πιο πάνω.',
        )}
      </p>
      <Refusal code={refused} />
      {viewer ? (
        <Confirm
          ask={t('Start a run', 'Ξεκίνα έρευνα')}
          why={t(
            'This pays for AI model calls, takes several minutes and cannot be undone. The result replaces the research at the top of this page. Earlier runs stay listed below.',
            'Αυτό πληρώνει κλήσεις σε μοντέλα AI, κρατάει αρκετά λεπτά και δεν αναιρείται. Το αποτέλεσμα αντικαθιστά την έρευνα στην αρχή αυτής της σελίδας. Οι παλιότερες μένουν στη λίστα πιο κάτω.',
          )}
        >
          <form action={startRun} className="inline">
            <input type="hidden" name="companyId" value={company.companyId} />
            <SubmitButton pending={t('Starting…', 'Ξεκινάει…')}>{t('Yes, start it', 'Ναι, ξεκίνα')}</SubmitButton>
          </form>
        </Confirm>
      ) : (
        <p className="after">
          <Link href="/sign-in">{t('Sign in', 'Συνδέσου')}</Link>{t(
            ' to start a run. Reading needs no account; starting one spends money on model calls, so it does.',
            ' για να ξεκινήσεις έρευνα. Το διάβασμα δεν θέλει λογαριασμό. Η έρευνα θέλει, γιατί ξοδεύει χρήματα σε μοντέλα AI.',
          )}
        </p>
      )}
      <Table label={t('Research runs', 'Έρευνες')} wide>
        <thead>
          <tr>
            <th scope="col">{t('Run', 'Έρευνα')}</th>
            <th scope="col">{t('As of', 'Με στοιχεία έως')}</th>
            <th scope="col">{t('Status', 'Κατάσταση')}</th>
            <th scope="col">{t('Claims', 'Διαπιστώσεις')}</th>
            <th scope="col">{t('Requested', 'Ζητήθηκε')}</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.runId}>
              <td>
                <Link href={`/run/${run.runId}`}>{run.runId.slice(0, 8)}</Link>
              </td>
              <td className="num">{dateLabel(run.asOfDate, lang)}</td>
              <td>
                <Status status={run.status} />
              </td>
              <td className="num">{run.claims}</td>
              <td className="num sub">{stamp(run.requestedAt, lang)}</td>
            </tr>
          ))}
          {runs.length === 0 && (
            <tr>
              <td colSpan={5} className="sub">
                {t('No runs yet.', 'Καμία έρευνα ακόμα.')}{' '}
                {viewer
                  ? t('Start the first one above.', 'Ξεκίνα την πρώτη πιο πάνω.')
                  : t('Sign in to start the first one.', 'Συνδέσου για να ξεκινήσεις την πρώτη.')}
              </td>
            </tr>
          )}
        </tbody>
      </Table>
      </section>

      <Credits pictures={sitePhotos} />
    </>
  );
}
