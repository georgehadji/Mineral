import type { Metadata } from 'next';
import Link from 'next/link';
import { chosenLang, chosenSay } from '../../lib/chosen-lang';
import { sayIn } from '../../lib/lang';
import { trustGroups } from '../../lib/plain';
import { Glossary } from '../ui';
import { Opening } from '../pictures';

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await chosenSay())('Help', 'Βοήθεια') });

export default async function HelpPage() {
  const lang = await chosenLang();
  const t = sayIn(lang);
  return (
    <>
      <Opening
        title={t('How to read Mineral', 'Πώς διαβάζεται το Mineral')}
        beside={
          <ol className="begin">
            <li>
              {t('Pick a company from ', 'Διάλεξε μια εταιρεία από ')}<Link href="/">{t('the list', 'τη λίστα')}</Link>{t(
                '. The top of its page gives the short answer.',
                '. Η αρχή της σελίδας της δίνει τη σύντομη απάντηση.',
              )}
            </li>
            <li>
              {t(
                'Point at a year in a chart, or tap it, to see its exact figures.',
                'Δείξε ή πάτησε μια χρονιά σε ένα διάγραμμα για να δεις τα ακριβή ποσά.',
              )}
            </li>
            <li>
              {t(
                'Follow the small label after any statement to see the filing it came from.',
                'Πάτησε τη μικρή ετικέτα μετά από κάθε διαπίστωση για να δεις από ποια έκθεση βγήκε.',
              )}
            </li>
          </ol>
        }
      >
        <p>
          {t(
            'Mineral follows the companies that turn rare earths into magnets. It reads their official filings and explains them in plain words.',
            'Το Mineral παρακολουθεί τις εταιρείες που μετατρέπουν τις σπάνιες γαίες σε μαγνήτες. Διαβάζει τις επίσημες εκθέσεις τους και τις εξηγεί με απλά λόγια.',
          )}
        </p>
      </Opening>

      <section className="split">
        <h2>{t('Who wrote this', 'Ποιος τα έγραψε')}</h2>
        <div>
          {lang === 'el' && (
            <p>
              Το AI γράφει την έρευνα στα αγγλικά και ένα άλλο μοντέλο AI τη μεταφράζει. Ένα πρόγραμμα ελέγχει ότι
              οι αριθμοί έμειναν ίδιοι. Σε κάθε διαπίστωση θα βρεις και το πρωτότυπο. Τα αποσπάσματα από τις εκθέσεις
              και οι σημειώσεις των ελέγχων μένουν στα αγγλικά.
            </p>
          )}
          <p>
            {t(
              'An AI writes the research: the verdicts, the statements about a company and the reasons for and against. Other steps then check those statements against the filings. It can still be wrong. The figures in the charts are not written by the AI. They are read from what each company filed.',
              'Την έρευνα τη γράφει AI: τα συμπεράσματα, τις διαπιστώσεις για κάθε εταιρεία και τους λόγους υπέρ και κατά. Άλλα βήματα ελέγχουν μετά τις διαπιστώσεις με βάση τις εκθέσεις. Και πάλι μπορεί να έχει λάθη. Τα ποσά στα διαγράμματα δεν τα γράφει το AI. Διαβάζονται από όσα κατέθεσε η κάθε εταιρεία.',
            )}
          </p>
          <p>
            {t(
              'Nothing here is investment advice. Logos belong to their companies and only show who a page is about.',
              'Τίποτα εδώ δεν είναι επενδυτική συμβουλή. Τα λογότυπα ανήκουν στις εταιρείες τους και δείχνουν μόνο για ποια μιλάει η σελίδα.',
            )}
          </p>
        </div>
      </section>

      <section className="split">
        <h2>{t('What the labels mean', 'Τι σημαίνουν οι ετικέτες')}</h2>
        <ul className="labels">
          {trustGroups(lang).map(({ key, label }) => (
            <li key={key}>
              <i className={`key ${key}`} />
              {label}
            </li>
          ))}
        </ul>
      </section>

      <section className="split">
        <h2>{t('Words explained', 'Οι λέξεις με απλά λόγια')}</h2>
        <Glossary />
      </section>
    </>
  );
}
