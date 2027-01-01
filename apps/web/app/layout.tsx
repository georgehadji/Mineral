import type { ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { chosenLang, chosenSay } from '../lib/chosen-lang';
import { sayIn } from '../lib/lang';
import { signOut } from '../lib/actions';
import { currentViewer } from '../lib/session';
import { FRAME, readTheme, THEME_COOKIE } from '../lib/theme';
import { SubmitButton } from './controls';
import { fonts } from './fonts';
import { LanguageProvider } from './language';
import { LanguageToggle } from './language-toggle';
import { Nav } from './nav';
import { ThemeToggle } from './theme-toggle';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await chosenSay();
  return {
    title: { default: 'Mineral', template: '%s | Mineral' },
    description: t(
      'The companies behind rare-earth magnets, explained in plain words from their filings.',
      'Οι εταιρείες πίσω από τους μαγνήτες σπάνιων γαιών, με απλά λόγια, μέσα από τις εκθέσεις τους.',
    ),
  };
}

const chosenTheme = async () => readTheme((await cookies()).get(THEME_COOKIE)?.value);

/** Zooming stays allowed: nothing here sets a maximum scale. */
export async function generateViewport(): Promise<Viewport> {
  const theme = await chosenTheme();
  return {
    width: 'device-width',
    initialScale: 1,
    themeColor: theme
      ? FRAME[theme]
      : [
          { media: '(prefers-color-scheme: light)', color: FRAME.light },
          { media: '(prefers-color-scheme: dark)', color: FRAME.dark },
        ],
  };
}

/** Nothing is cached: every page is a read model over rows that a run can
 *  change at any moment, and a stale thesis is the one thing this must not
 *  show. */
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [viewer, theme, lang] = await Promise.all([currentViewer(), chosenTheme(), chosenLang()]);
  const t = sayIn(lang);
  // Browser extensions such as LastPass add attributes to <html> before React
  // starts. This accepts them on this one element, not on anything inside it.
  return (
    <html
      lang={lang}
      className={fonts}
      data-theme={theme}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body id="top">
        <LanguageProvider lang={lang}>
        <a href="#main" className="skip">
          {t('Skip to the content', 'Πήγαινε στο περιεχόμενο')}
        </a>
        <header className="top">
          <Link href="/" className="brand">
            Mineral
          </Link>
          <Nav />
          <span className="spacer" />
          {viewer ? (
            <>
              <span className="who">{viewer.email}</span>
              {/* Nothing to sign out of when the operator came from the
                  environment rather than from a session. */}
              {!viewer.local && (
                <form action={signOut} className="inline">
                  <SubmitButton className="quiet" pending={t('Signing out…', 'Αποσύνδεση…')}>
                    {t('Sign out', 'Αποσύνδεση')}
                  </SubmitButton>
                </form>
              )}
            </>
          ) : (
            <Link href="/sign-in">{t('Sign in', 'Σύνδεση')}</Link>
          )}
          <LanguageToggle />
          <ThemeToggle />
        </header>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <footer>
          <p>
            {t(
              'An AI wrote the research here from company filings, and it can be wrong. Not investment advice.',
              'Την έρευνα εδώ την έγραψε AI από εκθέσεις εταιρειών και μπορεί να έχει λάθη. Δεν είναι επενδυτική συμβουλή.',
            )}
          </p>
          <Link href="/help">{t('How to read Mineral', 'Πώς διαβάζεται το Mineral')}</Link>
          <a href="#top">{t('Back to the top', 'Πίσω στην αρχή')}</a>
        </footer>
        </LanguageProvider>
      </body>
    </html>
  );
}
