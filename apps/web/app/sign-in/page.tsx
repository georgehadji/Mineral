import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { chosenSay } from '../../lib/chosen-lang';
import { currentViewer } from '../../lib/session';
import { Opening } from '../pictures';
import { SignInForm } from './form';

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await chosenSay())('Sign in', 'Σύνδεση') });

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  if (await currentViewer()) redirect('/');
  const { next } = await searchParams;
  const t = await chosenSay();

  return (
    <Opening
      title={next === 'run' ? t(
        'Sign in to start the run',
        'Συνδέσου για να ξεκινήσει η έρευνα',
      ) : t(
        'Sign in to start research',
        'Συνδέσου για να ξεκινήσεις έρευνα',
      )}
      beside={
        <div className="form">
          <SignInForm />
        </div>
      }
    >
      <p>{t('You can read everything without an account.', 'Μπορείς να διαβάσεις τα πάντα χωρίς λογαριασμό.')}</p>
      <p>
        {t(
          'You need one only to start new research, because that spends money. The person who runs Mineral creates accounts.',
          'Χρειάζεσαι λογαριασμό μόνο για να ξεκινήσεις νέα έρευνα, γιατί αυτή κοστίζει χρήματα. Τους λογαριασμούς τους φτιάχνει όποιος διαχειρίζεται το Mineral.',
        )}
      </p>
    </Opening>
  );
}
