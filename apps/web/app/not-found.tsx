import Link from 'next/link';
import { chosenSay } from '../lib/chosen-lang';

export default async function NotFound() {
  const t = await chosenSay();
  return (
    <div className="alone">
      <h1>{t('There is nothing at this address', 'Δεν υπάρχει τίποτα σε αυτή τη διεύθυνση')}</h1>
      <p>
        {t(
          'The link may be old, or part of it may be missing.',
          'Ο σύνδεσμος ίσως είναι παλιός ή λείπει ένα κομμάτι του.',
        )}
      </p>
      <p className="actions">
        <Link className="press" href="/">
          {t('See all companies', 'Δες όλες τις εταιρείες')}
        </Link>
      </p>
    </div>
  );
}
