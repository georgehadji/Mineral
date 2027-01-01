import type { Metadata } from 'next';
import Link from 'next/link';
import { TRUST } from '../../lib/plain';
import { Glossary } from '../ui';
import { Opening } from '../pictures';

export const metadata: Metadata = { title: 'Help' };

export default function HelpPage() {
  return (
    <>
      <Opening
        title="How to read Mineral"
        beside={
          <ol className="begin">
            <li>
              Pick a company from <Link href="/">the list</Link>. The top of its page gives the short answer.
            </li>
            <li>Point at a year in a chart, or tap it, to see its exact figures.</li>
            <li>Follow the small label after any statement to see the filing it came from.</li>
          </ol>
        }
      >
        <p>
          Mineral follows the companies that turn rare earths into magnets. It reads their official
          filings and explains them in plain words.
        </p>
      </Opening>

      <section className="split">
        <h2>Who wrote this</h2>
        <div>
          <p>
            An AI writes the research: the verdicts, the statements about a company and the reasons for
            and against. Other steps then check those statements against the filings. It can still be
            wrong. The figures in the charts are not written by the AI. They are read from what each
            company filed.
          </p>
          <p>
            Nothing here is investment advice. Logos belong to their companies and only show who a page
            is about.
          </p>
        </div>
      </section>

      <section className="split">
        <h2>What the labels mean</h2>
        <ul className="labels">
          {TRUST.map(({ key, label }) => (
            <li key={key}>
              <i className={`key ${key}`} />
              {label}
            </li>
          ))}
        </ul>
      </section>

      <section className="split">
        <h2>Words explained</h2>
        <Glossary />
      </section>
    </>
  );
}
