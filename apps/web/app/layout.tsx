import type { ReactNode } from 'react';
import type { Viewport } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { signOut } from '../lib/actions';
import { currentViewer } from '../lib/session';
import { FRAME, readTheme, THEME_COOKIE } from '../lib/theme';
import { SubmitButton } from './controls';
import { fonts } from './fonts';
import { Nav } from './nav';
import { ThemeToggle } from './theme-toggle';
import './globals.css';

export const metadata = {
  title: { default: 'Mineral', template: '%s | Mineral' },
  description: 'The companies behind rare-earth magnets, explained in plain words from their filings.',
};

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
  const [viewer, theme] = await Promise.all([currentViewer(), chosenTheme()]);
  // Browser extensions such as LastPass add attributes to <html> before React
  // starts. This accepts them on this one element, not on anything inside it.
  return (
    <html
      lang="en"
      className={fonts}
      data-theme={theme}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body id="top">
        <a href="#main" className="skip">
          Skip to the content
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
                  <SubmitButton className="quiet" pending="Signing out…">
                    Sign out
                  </SubmitButton>
                </form>
              )}
            </>
          ) : (
            <Link href="/sign-in">Sign in</Link>
          )}
          <ThemeToggle />
        </header>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <footer>
          <p>
            An AI wrote the research here from company filings, and it can be wrong. Not investment
            advice.
          </p>
          <Link href="/help">How to read Mineral</Link>
          <a href="#top">Back to the top</a>
        </footer>
      </body>
    </html>
  );
}
