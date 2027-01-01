import Link from 'next/link';
import { companyList, type CompanyListItem } from '@mineral/db';
import { pool } from '../lib/pool';
import { day } from '../lib/format';
import { countryName, dateLabel, verdictWords } from '../lib/plain';
import { picturesOf } from '../lib/pictures';
import { Credits, LogoPlate, Opening, Photo } from './pictures';

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const nameOf = (company: CompanyListItem) => company.commonName ?? company.legalName;

function Plate({ company }: { company: CompanyListItem }) {
  return <LogoPlate company={nameOf(company)} ticker={company.listings[0]?.ticker} />;
}

function Where({ company }: { company: CompanyListItem }) {
  const tickers = company.listings.map((listing) => listing.ticker).join(' and ');
  const country = countryName(company.countryCode);
  return (
    <span className="sub">
      {country}
      {tickers && (country ? `, traded as ${tickers}` : `Traded as ${tickers}`)}
    </span>
  );
}

/** A company with something to read: one row, with what is known at its end. */
function Row({ company }: { company: CompanyListItem }) {
  return (
    <li className="company">
      <Plate company={company} />
      <div>
        <h3>
          <Link href={`/company/${company.companyId}`}>{nameOf(company)}</Link>
        </h3>
        <Where company={company} />
      </div>
      {company.verdict ? (
        <>
          <span className="view">{verdictWords(company.verdict).title}</span>
          <span className="sub">
            {company.confidence !== null && `${Math.round(company.confidence * 100)}% sure. `}
            {company.thesisAt && `Researched ${dateLabel(day(company.thesisAt))}.`}
          </span>
        </>
      ) : (
        <span className="view">
          {count(company.promotedFacts, 'figure')} from {count(company.documents, 'filing')}
        </span>
      )}
    </li>
  );
}

export default async function Home() {
  const companies = await companyList(pool);
  const researched = companies.filter((company) => company.verdict);
  const figures = companies.filter((company) => !company.verdict && company.promotedFacts > 0);
  const others = companies.filter((company) => !company.verdict && company.promotedFacts === 0);
  const [hero, ...making] = picturesOf(['neodymium-magnet', 'mining', 'rare-earth-oxides', 'neodymium']);
  const steps = ['It starts as rock in the ground.', 'Plants split the rock into powders.', 'The right powders become metal.'];

  return (
    <>
      <Opening title="Who makes the magnets?" picture={hero}>
        <p>
          Electric cars, wind turbines and phones need strong magnets, and those need rare earths. These
          companies dig them up, refine them or turn them into magnets.
        </p>
        <p>Pick one to see how it is doing, in plain words.</p>
      </Opening>

      {companies.length === 0 && (
        <section>
          <h2>No companies yet</h2>
          <p className="lead">
            The database has none loaded. The README says how to add them. Reload this page when you have.
          </p>
        </section>
      )}
      {researched.length > 0 && (
        <section>
          <h2>Researched companies</h2>
          <p className="lead">An AI read their filings, weighed the good and the bad, and reached a view.</p>
          <ul className="companies">
            {researched.map((company) => (
              <Row key={company.companyId} company={company} />
            ))}
          </ul>
        </section>
      )}
      {figures.length > 0 && (
        <section>
          <h2>Figures, but no view yet</h2>
          <p className="lead">You can see their sales, profit and debt. Nobody has weighed them up yet.</p>
          <ul className="companies">
            {figures.map((company) => (
              <Row key={company.companyId} company={company} />
            ))}
          </ul>
        </section>
      )}
      {others.length > 0 && (
        <section>
          <h2>Little to show yet</h2>
          <p className="lead">
            There are no figures for these. Companies that do not report in the US need their reports
            added as PDFs.
          </p>
          <ul className="others">
            {others.map((company) => (
              <li key={company.companyId}>
                <Plate company={company} />
                <h3>
                  <Link href={`/company/${company.companyId}`}>{nameOf(company)}</Link>
                </h3>
                <Where company={company} />
                {company.documents > 0 && (
                  <div className="sub">{count(company.documents, 'report')} loaded, no figures yet</div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2>How a magnet gets made</h2>
        <ol className="three">
          {making.map((picture, index) => (
            <li key={picture.name}>
              <Photo picture={picture} sizes="(max-width: 560px) 100vw, 40vw" />
              <p>{steps[index]}</p>
            </li>
          ))}
        </ol>
        <p>
          <Link href="/supply-chain/ndpr_oxide">Follow the whole chain</Link>, from ore to motor, and see
          which company works at each step.
        </p>
      </section>

      <Credits pictures={hero ? [hero, ...making] : making} />
    </>
  );
}
