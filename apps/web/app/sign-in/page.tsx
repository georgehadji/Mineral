import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { currentViewer } from '../../lib/session';
import { Opening } from '../pictures';
import { SignInForm } from './form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  if (await currentViewer()) redirect('/');
  const { next } = await searchParams;

  return (
    <Opening
      title={next === 'run' ? 'Sign in to start the run' : 'Sign in to start research'}
      beside={
        <div className="form">
          <SignInForm />
        </div>
      }
    >
      <p>You can read everything without an account.</p>
      <p>
        You need one only to start new research, because that spends money. The person who runs Mineral
        creates accounts.
      </p>
    </Opening>
  );
}
