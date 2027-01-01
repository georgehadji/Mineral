import Link from 'next/link';
import { companyList, type CompanyListItem } from '@mineral/db';
import { pool } from '../lib/pool';
import { day } from '../lib/format';
import { chosenLang } from '../lib/chosen-lang';
import { sayIn, type Lang } from '../lib/lang';
import { countryName, dateLabel, verdictWords } from '../lib/plain';
import { picturesOf } from '../lib/pictures';
import { Credits, LogoPlate, Opening, Photo } from './pictures';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const nameOf = (company: CompanyListItem) => company.commonName ?? company.legalName;

function Plate({ company }: { company: CompanyListItem }) {
  return <LogoPlate company={nameOf(company)} ticker={company.listings[0]?.ticker} />;
}

function Where({ company, lang }: { company: CompanyListItem; lang: Lang }) {
  const t = sayIn(lang);
  const tickers = company.listings.map((listing) => listing.ticker).join(t(' and ', ' και '));
  const country = countryName(company.countryCode, lang);
  return (
    <span className="sub">
      {country}
      {tickers && (country ? `, ${t('traded as', 'μετοχή')} ${tickers}` : `${t('Traded as', 'Μετοχή')} ${tickers}`)}
    </span>
  );
}

/** A company with something to read: one row, with what is known at its end. */
function Row({ company, lang }: { company: CompanyListItem; lang: Lang }) {
  const t = sayIn(lang);
  return (
    <li className="company">
      <Plate company={company} />
      <div>
        <h3>
          <Link href={`/company/${company.companyId}`}>{nameOf(company)}</Link>
        </h3>
        <Where company={company} lang={lang} />
      </div>
      {company.verdict ? (
        <>
          <span className="view">{verdictWords(company.verdict, lang).title}</span>
          <span className="sub">
            {company.confidence !== null && `${t('', 'Βεβαιότητα ')}${Math.round(company.confidence * 100)}%${t(' sure', '')}. `}
            {company.thesisAt && `${t('Researched', 'Έρευνα στις')} ${dateLabel(day(company.thesisAt), lang)}.`}
          </span>
        </>
      ) : (
        <span className="view">
          {count(company.promotedFacts, t('figure', 'στοιχείο'), t('figures', 'στοιχεία'))} {t('from', 'από')}{' '}
          {count(company.documents, t('filing', 'έκθεση'), t('filings', 'εκθέσεις'))}
        </span>
      )}
    </li>
  );
}

export default async function Home() {
  const lang = await chosenLang();
  const t = sayIn(lang);
  const companies = await companyList(pool);
  const researched = companies.filter((company) => company.verdict);
  const figures = companies.filter((company) => !company.verdict && company.promotedFacts > 0);
  const others = companies.filter((company) => !company.verdict && company.promotedFacts === 0);
  const [hero, ...making] = picturesOf(['neodymium-magnet', 'mining', 'rare-earth-oxides', 'neodymium'], lang);
  const steps = [t(
    'It starts as rock in the ground.',
    'Ξεκινάει ως πέτρα μέσα στη γη.',
  ), t(
    'Plants split the rock into powders.',
    'Τα εργοστάσια χωρίζουν την πέτρα σε σκόνες.',
  ), t(
    'The right powders become metal.',
    'Οι σωστές σκόνες γίνονται μέταλλο.',
  )];

  return (
    <>
      <Opening title={t('Who makes the magnets?', 'Ποιοι φτιάχνουν τους μαγνήτες;')} picture={hero}>
        <p>
          {t(
            'Electric cars, wind turbines and phones need strong magnets, and those need rare earths. These companies dig them up, refine them or turn them into magnets.',
            'Τα ηλεκτρικά αυτοκίνητα, οι ανεμογεννήτριες και τα τηλέφωνα χρειάζονται ισχυρούς μαγνήτες, και αυτοί χρειάζονται σπάνιες γαίες. Οι εταιρείες εδώ τις βγάζουν από τη γη, τις καθαρίζουν ή τις κάνουν μαγνήτες.',
          )}
        </p>
        <p>
          {t(
            'Pick one to see how it is doing, in plain words.',
            'Διάλεξε μία για να δεις πώς τα πάει, με απλά λόγια.',
          )}
        </p>
      </Opening>

      {companies.length === 0 && (
        <section>
          <h2>{t('No companies yet', 'Καμία εταιρεία ακόμα')}</h2>
          <p className="lead">
            {t(
              'The database has none loaded. The README says how to add them. Reload this page when you have.',
              'Η βάση δεδομένων είναι άδεια. Το README λέει πώς να τις προσθέσεις. Μετά φόρτωσε ξανά αυτή τη σελίδα.',
            )}
          </p>
        </section>
      )}
      {researched.length > 0 && (
        <section>
          <h2>{t('Researched companies', 'Εταιρείες με έρευνα')}</h2>
          <p className="lead">
            {t(
              'An AI read their filings, weighed the good and the bad, and reached a view.',
              'Ένα AI διάβασε τις εκθέσεις τους, ζύγισε τα καλά και τα κακά και έβγαλε συμπέρασμα.',
            )}
          </p>
          <ul className="companies">
            {researched.map((company) => (
              <Row key={company.companyId} company={company} lang={lang} />
            ))}
          </ul>
        </section>
      )}
      {figures.length > 0 && (
        <section>
          <h2>{t('Figures, but no view yet', 'Στοιχεία, αλλά όχι συμπέρασμα ακόμα')}</h2>
          <p className="lead">
            {t(
              'You can see their sales, profit and debt. Nobody has weighed them up yet.',
              'Μπορείς να δεις πωλήσεις, κέρδη και χρέη. Κανείς δεν τις έχει αξιολογήσει ακόμα.',
            )}
          </p>
          <ul className="companies">
            {figures.map((company) => (
              <Row key={company.companyId} company={company} lang={lang} />
            ))}
          </ul>
        </section>
      )}
      {others.length > 0 && (
        <section>
          <h2>{t('Little to show yet', 'Λίγα πράγματα ακόμα')}</h2>
          <p className="lead">
            {t(
              'There are no figures for these. Companies that do not report in the US need their reports added as PDFs.',
              'Για αυτές δεν υπάρχουν ποσά. Όσες δεν καταθέτουν εκθέσεις στις ΗΠΑ χρειάζονται τις εκθέσεις τους σε PDF.',
            )}
          </p>
          <ul className="others">
            {others.map((company) => (
              <li key={company.companyId}>
                <Plate company={company} />
                <h3>
                  <Link href={`/company/${company.companyId}`}>{nameOf(company)}</Link>
                </h3>
                <Where company={company} lang={lang} />
                {company.documents > 0 && (
                  <div className="sub">
                    {count(company.documents, t('report', 'έκθεση'), t('reports', 'εκθέσεις'))}
                    {t(' loaded, no figures yet', ', χωρίς ποσά ακόμα')}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2>{t('How a magnet gets made', 'Πώς φτιάχνεται ένας μαγνήτης')}</h2>
        <ol className="three">
          {making.map((picture, index) => (
            <li key={picture.name}>
              <Photo picture={picture} sizes="(max-width: 560px) 100vw, 40vw" />
              <p>{steps[index]}</p>
            </li>
          ))}
        </ol>
        <p>
          <Link href="/supply-chain/ndpr_oxide">{t('Follow the whole chain', 'Ακολούθησε όλη την αλυσίδα')}</Link>{t(
            ', from ore to motor, and see which company works at each step.',
            ', από το μετάλλευμα ως τον κινητήρα, και δες ποια εταιρεία δουλεύει σε κάθε βήμα.',
          )}
        </p>
      </section>

      <Credits pictures={hero ? [hero, ...making] : making} />
    </>
  );
}
