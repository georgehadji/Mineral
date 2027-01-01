'use client';

import { FRAME, readTheme, THEME_COOKIE, toggled } from '../lib/theme';
import { useSay } from './language';

function toggle() {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const { show, store } = toggled(readTheme(root.dataset.theme) ?? system, system);
  if (store) root.dataset.theme = store;
  else delete root.dataset.theme;
  // A cookie, so that the server draws the next page in the right colours from the start.
  document.cookie = `${THEME_COOKIE}=${store ?? ''}; path=/; samesite=lax; max-age=${store ? 31536000 : 0}`;
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute('content', FRAME[show]));
}

/** Shows where a press leads: a moon in the light, a sun in the dark. The style sheet picks
 *  which one, because the server cannot know the system's theme. */
export function ThemeToggle() {
  const t = useSay();
  return (
    <button type="button" className="theme" onClick={toggle}>
      <span className="to-dark" title={t('Switch to dark', 'Σκούρο θέμα')}>
        <svg viewBox="0 0 24 24" width="24" height="24" role="img" aria-label={t('Switch to dark', 'Σκούρο θέμα')}>
          <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" fill="currentColor" />
        </svg>
      </span>
      <span className="to-light" title={t('Switch to light', 'Ανοιχτό θέμα')}>
        <svg viewBox="0 0 24 24" width="24" height="24" role="img" aria-label={t('Switch to light', 'Ανοιχτό θέμα')}>
          <circle cx="12" cy="12" r="4.5" fill="currentColor" />
          <path
            d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1"
            stroke="currentColor"
            strokeWidth="2.25"
          />
        </svg>
      </span>
    </button>
  );
}
