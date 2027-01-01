'use client';

import Link from 'next/link';

export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <div role="alert" className="alone">
      <h1>This page could not be shown</h1>
      <p>
        Something went wrong on our side, often because the database is not running. Nothing you did is
        lost.
      </p>
      <p className="actions">
        <button type="button" onClick={retry}>
          Try again
        </button>
      </p>
      <p>
        Still stuck? Go back to <Link href="/">all companies</Link>.
      </p>
    </div>
  );
}
