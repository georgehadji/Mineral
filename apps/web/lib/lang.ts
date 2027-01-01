/** The two languages of the interface. What the AI wrote is translated and stored; what the companies wrote stays as written. */
export type Lang = 'en' | 'el';

export const LANG_COOKIE = 'lang';

export const readLang = (value: string | undefined): Lang => (value === 'el' ? 'el' : 'en');

/** Picks one of two wordings. They are written side by side, so neither can be forgotten. */
export type Say = <T>(en: T, el: T) => T;
export const sayIn =
  (lang: Lang): Say =>
  (en, el) =>
    lang === 'el' ? el : en;
