/** The reader's own choice of light or dark. No choice means the system decides. */
export type Theme = 'light' | 'dark';

export const THEME_COOKIE = 'theme';

/** The colour of the browser's frame, the same as --bg. */
export const FRAME: Record<Theme, string> = { light: '#e9e4f1', dark: '#211b2e' };

export const readTheme = (value: string | undefined): Theme | undefined =>
  value === 'light' || value === 'dark' ? value : undefined;

/** What one press leads to. Coming back to the system's own theme drops the choice, so
 *  that the page follows the system again when it changes at night. */
export function toggled(now: Theme, system: Theme): { show: Theme; store: Theme | undefined } {
  const show = now === 'dark' ? 'light' : 'dark';
  return { show, store: show === system ? undefined : show };
}
