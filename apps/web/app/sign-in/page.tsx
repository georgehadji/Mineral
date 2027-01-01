import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { currentViewer } from '../../lib/session';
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
    <>
      <h1>Sign in</h1>
      <p className="sub">
        You can read everything without an account. You need one only to start new research, because
        that spends money. The person who runs Mineral creates accounts.
      </p>
      {next === 'run' && <p role="status">Sign in first, then start the run.</p>}

      <div className="panel form">
        <SignInForm />
      </div>
    </>
  );
}
