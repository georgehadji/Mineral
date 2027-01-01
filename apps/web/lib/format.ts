/** Presentation only. Nothing here changes a value; it chooses how to show one. */

const COMPACT = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 2,
});
const PLAIN = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });

export function money(value: number | null, currency: string | null): string {
  if (value === null) return '--';
  return `${COMPACT.format(value)}${currency ? ` ${currency}` : ''}`;
}

export function exact(value: number | null): string {
  return value === null ? '--' : PLAIN.format(value);
}

/** A ratio as a percentage, for the assumptions that are one. */
export function ratio(value: number | null, unit: string | null): string {
  if (value === null) return '--';
  if (unit === 'ratio') return `${PLAIN.format(value * 100)}%`;
  return `${PLAIN.format(value)}${unit && unit !== 'years' ? ` ${unit}` : unit === 'years' ? ' years' : ''}`;
}

/** A stored figure in the unit it was stored with. Only money reads as money. */
export function measure(value: number | null, unit: string | null, currency: string | null): string {
  if (value === null) return '--';
  if (unit !== null && unit === currency) return money(value, currency);
  if (unit === 'x') return `${PLAIN.format(value)}x`;
  if (unit === 'shares') return `${COMPACT.format(value)} shares`;
  return ratio(value, unit);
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

const STAMP = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

/** "1 Jan 2027, 14:42 UTC". The database writes "2027-01-01 16:42:49.1+02" in
 *  whatever zone it runs in, so the zone is read rather than dropped. */
export function stamp(value: string | null): string {
  if (!value) return '--';
  const at = new Date(value.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
  return Number.isNaN(at.getTime()) ? value : `${STAMP.format(at)} UTC`;
}

/** "1,204,311" */
export const count = (value: number): string => PLAIN.format(value);

export function bytes(value: number | null): string {
  if (value === null) return '--';
  return `${COMPACT.format(value)} B`;
}
