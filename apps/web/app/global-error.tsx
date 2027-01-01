'use client';

import { useSyncExternalStore } from 'react';
import { LANG_COOKIE, readLang, sayIn, type Lang } from '../lib/lang';
import ErrorPage from './error';
import { fonts } from './fonts';
import { LanguageProvider } from './language';
import './globals.css';

const never = () => () => {};
/** The layout is what failed, so the choice is read from the cookie here. */
const cookieLang = () => readLang(document.cookie.match(new RegExp(`(?:^|; )${LANG_COOKIE}=(\\w+)`))?.[1]);

/** For when the frame around every page fails too, which it does without a database. */
export default function GlobalError({ retry }: { retry: () => void }) {
  const lang = useSyncExternalStore<Lang>(never, cookieLang, () => 'en');
  return (
    <html lang={lang} className={fonts}>
      <title>{sayIn(lang)('Mineral could not be shown', 'Το Mineral δεν μπόρεσε να εμφανιστεί')}</title>
      <body>
        <LanguageProvider lang={lang}>
          <main>
            <ErrorPage retry={retry} />
          </main>
        </LanguageProvider>
      </body>
    </html>
  );
}
