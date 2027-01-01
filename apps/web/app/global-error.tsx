'use client';

import ErrorPage from './error';
import { fonts } from './fonts';
import './globals.css';

/** For when the frame around every page fails too, which it does without a database. */
export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en" className={fonts}>
      <title>Mineral could not be shown</title>
      <body>
        <main>
          <ErrorPage retry={retry} />
        </main>
      </body>
    </html>
  );
}
