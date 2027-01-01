import type { ReactNode } from 'react';
import Link from 'next/link';
import type { FigureView, FiscalYearView } from '@mineral/db';
import { cash, yearLabel } from '../lib/plain';
import { Table } from './ui';

/**
 * Charts as plain HTML: a bar is a box whose size is a stored figure over the
 * largest one shown. No chart library, no script. Hovering or tabbing to a
 * column shows its figures, and the table under each chart has the same ones
 * with the filing each was read from.
 */

export type Tone = 'violet' | 'ochre' | 'teal' | 'brick' | 'loss';
export interface Series {
  code: keyof FiscalYearView['figures'];
  label: string;
  tone: Tone;
  /** The colour and the word for a value below zero, such as a loss. */
  below?: { tone: Tone; label: string };
}

const said = (series: Series, figure: FigureView) =>
  figure.value < 0 && series.below
    ? `${series.below.label} ${cash(Math.abs(figure.value), figure.currency)}`
    : `${series.label} ${cash(figure.value, figure.currency)}`;

/** The frame every chart sits in: what it shows, what that means, the chart, the numbers. */
export function ChartCard({
  title,
  meaning,
  children,
}: {
  title: string;
  meaning: string;
  children: ReactNode;
}) {
  return (
    <figure className="chart">
      <figcaption>
        <h3>{title}</h3>
        <p className="sub">{meaning}</p>
      </figcaption>
      {children}
    </figure>
  );
}

/** The largest round number (1, 2 or 5 and zeros) a chart reaches, for its one gridline. */
function roundMark(top: number): number {
  const power = 10 ** Math.floor(Math.log10(top));
  return ([5, 2, 1].find((step) => step * power <= top) ?? 1) * power;
}

export function YearColumns({ years, series: asked }: { years: readonly FiscalYearView[]; series: readonly Series[] }) {
  // A legend entry with no bar reads as zero, so a series nobody has on record is named below instead.
  const series = asked.filter(({ code }) => years.some((year) => year.figures[code]));
  const absent = asked.filter((one) => !series.includes(one));
  const shown = years.filter((year) => series.some(({ code }) => year.figures[code]));
  const values = shown.flatMap((year) => series.map(({ code }) => year.figures[code]?.value ?? 0));
  const top = Math.max(0, ...values);
  const span = top - Math.min(0, ...values) || 1;
  const share = (value: number) => `${(Math.abs(value) / span) * 100}%`;
  const zero = `${((span - top) / span) * 100}%`;
  // One bar a year carries its own figure. Two do not fit theirs, so they get a scale.
  // It marks the longer side of zero, where the bars are.
  const under = span - top;
  const mark = series.length < 2 || !values.some(Boolean) ? null : top >= under ? roundMark(top) : -roundMark(under);
  const currency = shown[0] && series.map(({ code }) => shown[0]!.figures[code]?.currency).find(Boolean);
  const legend = series.flatMap((one) =>
    [
      { tone: one.tone, label: one.label, used: shown.some((y) => (y.figures[one.code]?.value ?? -1) >= 0) },
      ...(one.below
        ? [{ tone: one.below.tone, label: one.below.label, used: shown.some((y) => (y.figures[one.code]?.value ?? 0) < 0) }]
        : []),
    ].filter(({ used }) => used || !one.below),
  );

  return (
    <>
      {legend.length > 1 && (
        <ul className="legend">
          {legend.map(({ tone, label }) => (
            <li key={label}>
              <i className={`key ${tone}`} />{label}
            </li>
          ))}
        </ul>
      )}
      <div className={`columns${mark === null ? '' : ' scaled'}${top < span ? ' dips' : ''}`}>
        {mark !== null && (
          <div className="mark" style={{ bottom: `calc(var(--under) + var(--plot) * ${(mark + span - top) / span})` }}>
            {cash(mark, currency ?? null)}
          </div>
        )}
        {shown.map((year) => {
          const figures = series.flatMap((one) => {
            const figure = year.figures[one.code];
            return figure ? [{ one, figure }] : [];
          });
          const lacking = series.filter(({ code }) => !year.figures[code]);
          const label = yearLabel(year.periodEnd);
          return (
            <div
              key={year.periodEnd}
              className="column"
              tabIndex={0}
              role="img"
              aria-label={`${label}: ${figures.map(({ one, figure }) => said(one, figure)).concat(lacking.map((one) => `no figure for ${one.label}`)).join(', ')}`}
            >
              <div className="plot">
                <div className="zero" style={{ bottom: zero }} />
                {series.map((one) => {
                  const figure = year.figures[one.code];
                  const below = figure !== undefined && figure.value < 0;
                  return (
                    <div key={one.code} className="slot">
                      {figure ? (
                        <div
                          className={`bar ${below ? `below ${one.below?.tone ?? one.tone}` : one.tone}`}
                          style={{ height: share(figure.value), [below ? 'top' : 'bottom']: below ? share(top) : zero }}
                        >
                          <span className="value">{cash(figure.value, figure.currency)}</span>
                        </div>
                      ) : (
                        <span className="gap" style={{ bottom: zero }}>
                          {series.length > 1 ? '?' : 'no figure'}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="year">{label}</div>
              <div className="tip" aria-hidden="true">
                <span>{label}</span>
                {figures.map(({ one, figure }) => (
                  <span key={one.code}>
                    <i className={`key line ${figure.value < 0 && one.below ? one.below.tone : one.tone}`} />{' '}
                    <strong>{cash(figure.value, figure.currency)}</strong>{' '}
                    {figure.value < 0 && one.below ? one.below.label.toLowerCase() : one.label.toLowerCase()}
                  </span>
                ))}
                {lacking.map(({ code, label: what }) => (
                  <span key={code}>no figure for {what.toLowerCase()}</span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {series.length > 1 && shown.some((year) => series.some(({ code }) => !year.figures[code])) && (
        <p className="sub">A ? means we have no figure for that year. It does not mean zero.</p>
      )}
      {absent.length > 0 && (
        <p className="sub">Not on record: {absent.map(({ label }) => label.toLowerCase()).join(', ')}.</p>
      )}
      <details className="numbers">
        <summary>Show the numbers and their filings</summary>
        <Table label={`${series.map((one) => one.label).join(' and ')} by financial year`}>
            <thead>
              <tr>
                <th scope="col">Financial year</th>
                {series.map((one) => (
                  <th key={one.code} scope="col">{one.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((year) => (
                <tr key={year.periodEnd}>
                  <td className="num">{yearLabel(year.periodEnd)}</td>
                  {series.map(({ code }) => (
                    <td key={code} className="num">
                      <Sourced figure={year.figures[code]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
      </details>
    </>
  );
}

const FULL = new Intl.NumberFormat('en-US');

function Sourced({ figure }: { figure: FigureView | undefined }) {
  if (!figure) return <span className="sub">no figure</span>;
  const text = `${FULL.format(figure.value)}${figure.currency ? ` ${figure.currency}` : ''}`;
  return figure.sourceDocumentVersionId ? (
    <Link href={`/document/${figure.sourceDocumentVersionId}`}>{text}</Link>
  ) : (
    <>{text}</>
  );
}

export function Rows({
  rows,
}: {
  rows: readonly { label: string; note: string; tone: Tone; figure: FigureView }[];
}) {
  const most = Math.max(1, ...rows.map(({ figure }) => figure.value));
  return (
    <dl className="rows">
      {rows.map(({ label, note, tone, figure }) => (
        <div key={label}>
          <dt>
            {label} <span className="sub">{note}</span>
          </dt>
          <dd>
            <div className="track">
              <div className={`bar ${tone}`} style={{ width: `${(Math.max(0, figure.value) / most) * 100}%` }} />
            </div>
            {figure.sourceDocumentVersionId ? (
              <Link href={`/document/${figure.sourceDocumentVersionId}`} title="Open the filing">
                {cash(figure.value, figure.currency)}
              </Link>
            ) : (
              cash(figure.value, figure.currency)
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A share of certainty, 0 to 1. The number is always written beside it. */
export function Meter({ value, label }: { value: number | null; label: string }) {
  if (value === null) return null;
  const percent = Math.round(value * 100);
  return (
    <div className="sure">
      <span>
        {label} {percent}%
      </span>
      <div className="meter" aria-hidden="true">
        <div style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** One whole split into named parts. The legend carries the counts. */
export function Parts({ parts }: { parts: readonly { key: string; label: string; count: number }[] }) {
  const shown = parts.filter(({ count }) => count > 0);
  return (
    <>
      <div className="parts" aria-hidden="true">
        {shown.map(({ key, label, count }) => (
          <div key={key} className={`part ${key}`} style={{ flexGrow: count }} title={`${label}: ${count}`} />
        ))}
      </div>
      <ul className="legend">
        {shown.map(({ key, label, count }) => (
          <li key={key}>
            <i className={`key ${key}`} /><strong>{count}</strong> {label}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Where a value sits between the lowest and the highest scenario. */
export function Range({ low, value, high, format }: { low: number; value: number; high: number; format: (n: number) => string }) {
  const at = high > low ? ((value - low) / (high - low)) * 100 : 50;
  return (
    <div className="range">
      <div className="track">
        <div className="dot" style={{ left: `${at}%` }} />
      </div>
      <div className="ends">
        <span>lowest case {format(low)}</span>
        <span>highest case {format(high)}</span>
      </div>
    </div>
  );
}
