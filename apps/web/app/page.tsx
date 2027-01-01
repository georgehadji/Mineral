import Link from 'next/link';
import { companyList, type CompanyListItem } from '@mineral/db';
import { pool } from '../lib/pool';
import { day } from '../lib/format';
import { countryName, dateLabel, verdictWords } from '../lib/plain';
import { picturesOf } from '../lib/pictures';
import { Meter } from './charts';
import { Gallery, LogoPlate } from './pictures';

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function Card({ company }: { company: CompanyListItem }) {
  const has = company.documents + company.promotedFacts > 0;
  return (
    <Link href={`/company/${company.companyId}`} className="panel card">
      <LogoPlate company={company.commonName ?? company.legalName} ticker={company.listings[0]?.ticker} />
      <h3>{company.commonName ?? company.legalName}</h3>
      <span className="sub">
        {[countryName(company.countryCode), company.listings.map((l) => l.ticker).join(', ')]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {company.verdict ? (
        <>
          <span className="answer">{verdictWords(company.verdict).title}</span>
          <Meter value={company.confidence} label="How sure:" />
          {company.thesisAt && <span className="sub">Researched {dateLabel(day(company.thesisAt))}</span>}
        </>
      ) : has ? (
        <span>
          {company.promotedFacts > 0
            ? `${count(company.promotedFacts, 'reported figure')} from ${count(company.documents, 'filing')}`
            : `${count(company.documents, 'report')} loaded, no figures yet`}
        </span>
      ) : (
        <span className="sub">
          {company.hasCik ? 'Nothing loaded yet' : 'Needs its reports added as PDFs'}
        </span>
      )}
    </Link>
  );
}

export default async function Home() {
  const companies = await companyList(pool);
  const groups: [string, string, CompanyListItem[]][] = [
    ['Researched', 'We read the filings, weighed the good and the bad, and reached a view.', []],
    ['Figures only', 'You can see their sales, profit and debt. Nobody has weighed them up yet.', []],
    ['Little to show yet', 'No figures for these yet. Companies that do not report in the US need their reports added as PDFs.', []],
  ];
  for (const company of companies) {
    const at = company.verdict ? 0 : company.promotedFacts > 0 ? 1 : 2;
    groups[at]![2].push(company);
  }

  return (
    <>
      <h1>Who makes the magnets?</h1>
      <p className="lead">
        Electric cars, wind turbines and phones need strong magnets, and those need rare earths. These
        companies dig them up, refine them or turn them into magnets. Pick one to see how it is doing, in
        plain words.
      </p>
      <Gallery
        pictures={picturesOf(['mining', 'rare-earth-oxides', 'neodymium', 'neodymium-magnet'])}
        notes={{ neodymium: 'is the rare earth that matters most in these magnets.' }}
      />
      {companies.length === 0 && (
        <div className="panel">
          <p>
            <strong>No companies yet.</strong> The database has none loaded. The README says how to add
            them, then reload this page.
          </p>
        </div>
      )}
      {groups.map(
        ([title, hint, list]) =>
          list.length > 0 && (
            <section key={title}>
              <h2>{title}</h2>
              <p className="sub">{hint}</p>
              <div className="cards">
                {list.map((company) => (
                  <Card key={company.companyId} company={company} />
                ))}
              </div>
            </section>
          ),
      )}

      <h2>The whole chain</h2>
      <p>
        <Link href="/supply-chain/ndpr_oxide">See every step from ore to motor</Link>, and which company
        works at each.
      </p>
    </>
  );
}
