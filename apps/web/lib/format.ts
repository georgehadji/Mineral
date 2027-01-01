import { sayIn, type Lang } from './lang';

/** Presentation only. Nothing here changes a value; it chooses how to show one. */

const LOCALE: Record<Lang, string> = { en: 'en-US', el: 'el-GR' };
const inBoth = (options: Intl.NumberFormatOptions): Record<Lang, Intl.NumberFormat> => ({
  en: new Intl.NumberFormat(LOCALE.en, options),
  el: new Intl.NumberFormat(LOCALE.el, options),
});
const COMPACT = inBoth({ notation: 'compact', maximumFractionDigits: 2 });
const PLAIN = inBoth({ maximumFractionDigits: 4 });

export function money(value: number | null, currency: string | null, lang: Lang): string {
  if (value === null) return '--';
  return `${COMPACT[lang].format(value)}${currency ? ` ${currency}` : ''}`;
}

export function exact(value: number | null, lang: Lang): string {
  return value === null ? '--' : PLAIN[lang].format(value);
}

/** A ratio as a percentage, for the assumptions that are one. */
export function ratio(value: number | null, unit: string | null, lang: Lang): string {
  if (value === null) return '--';
  if (unit === 'ratio') return `${PLAIN[lang].format(value * 100)}%`;
  return `${PLAIN[lang].format(value)}${unit === 'years' ? sayIn(lang)(' years', ' έτη') : unit ? ` ${unit}` : ''}`;
}

/** A stored figure in the unit it was stored with. Only money reads as money. */
export function measure(value: number | null, unit: string | null, currency: string | null, lang: Lang): string {
  if (value === null) return '--';
  if (unit !== null && unit === currency) return money(value, currency, lang);
  if (unit === 'x') return `${PLAIN[lang].format(value)}x`;
  if (unit === 'shares') return `${COMPACT[lang].format(value)} ${sayIn(lang)('shares', 'μετοχές')}`;
  return ratio(value, unit, lang);
}

/** A route parameter that is not a uuid names nothing, so the page is a 404. */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function pct(value: number | null): string {
  return value === null ? '--' : `${Math.round(value * 100)}%`;
}

export function day(value: string | null): string {
  if (!value) return '--';
  return value.slice(0, 10);
}

const STAMP_OPTIONS = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
} as const;
const STAMP: Record<Lang, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat('en-GB', STAMP_OPTIONS),
  el: new Intl.DateTimeFormat('el-GR', STAMP_OPTIONS),
};

/** "1 Jan 2027, 14:42 UTC". The database writes "2027-01-01 16:42:49.1+02" in
 *  whatever zone it runs in, so the zone is read rather than dropped. */
export function stamp(value: string | null, lang: Lang): string {
  if (!value) return '--';
  const at = new Date(value.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
  return Number.isNaN(at.getTime()) ? value : `${STAMP[lang].format(at)} UTC`;
}

/** "1,204,311" */
export const count = (value: number, lang: Lang): string => PLAIN[lang].format(value);

export function bytes(value: number | null, lang: Lang): string {
  if (value === null) return '--';
  return `${COMPACT[lang].format(value)} B`;
}
