import { redirect } from 'next/navigation';
import { currentViewer } from '../../lib/session';
import { SignInForm } from './form';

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
        Reading needs no account. An account exists so that starting a run -- which spends money on
        model calls and writes rows -- is not something a passer-by can do. The operator creates
        accounts.
      </p>
      {next === 'run' && <p className="sub">Sign in first, then start the run.</p>}

      <div className="panel" style={{ maxWidth: 380 }}>
        <SignInForm />
      </div>
    </>
  );
}
