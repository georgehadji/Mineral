import { getDocumentProxy } from 'unpdf';

/**
 * A company report's PDF as the text its reader sees.
 *
 * A PDF holds no paragraphs, rows or columns, only glyph runs at coordinates,
 * so the layout is worked out from where things sit: runs on one baseline are a
 * line, a table row stays one line with its label, and columns of prose are
 * read one after the other rather than across the page.
 *
 * Kept out of the package index (import `@mineral/ingest/pdf`), so that the web
 * app does not carry a PDF reader it never uses.
 */
export const PDF_EXTRACTOR_VERSION = 'pdf-3';

/** One run of text, in page space: x to the right, y down. */
export interface Glyphs {
  text: string;
  x: number;
  y: number;
  width: number;
  size: number;
}

/** What sits together on one baseline, with no gap wide enough to be a column's. */
interface Segment extends Glyphs {
  right: number;
  /** Its own baseline; `y` is that of the row it was put in. */
  baseline: number;
}

interface Line {
  text: string;
  cells: number;
  x: number;
  right: number;
  y: number;
  size: number;
}

/** A word space is a quarter of the type size, a stretched one rarely over half. */
const COLUMN_GAP = 1;
const WORD_GAP = 0.15;

function toSegments(items: readonly Glyphs[]): Segment[] {
  const rows: { y: number; size: number; items: Glyphs[] }[] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    // A footnote mark sits a little off the baseline of the figure it follows.
    const row = [...rows.slice(-4)].reverse().find((r) => Math.abs(r.y - item.y) <= 0.35 * Math.max(r.size, item.size));
    if (!row) rows.push({ y: item.y, size: item.size, items: [item] });
    else {
      row.items.push(item);
      if (item.size > row.size) [row.size, row.y] = [item.size, item.y];
    }
  }
  return rows.flatMap((row) => {
    const segments: Segment[] = [];
    for (const item of row.items.sort((a, b) => a.x - b.x)) {
      const last = segments.at(-1);
      const gap = last ? item.x - last.right : 0;
      // Far to the left of where the last one ended: printed over it, not after it.
      if (!last || gap > COLUMN_GAP * row.size || gap < -2 * row.size) {
        segments.push({ ...item, y: row.y, baseline: item.y, right: item.x + item.width });
        continue;
      }
      // "5,000" and a raised "1" are a figure and its footnote, not 50,001.
      const raised = item.size < 0.8 * last.size && /\d$/.test(last.text) && /^\d/.test(item.text);
      last.text += (gap > WORD_GAP * row.size || raised ? ' ' : '') + item.text;
      last.right = Math.max(last.right, item.x + item.width);
      last.size = Math.max(last.size, item.size);
    }
    return segments;
  });
}

const length = (segments: readonly Segment[]): number => segments.reduce((sum, s) => sum + s.text.length, 0);

/**
 * Mostly running text, rather than the labels and figures of a table. Mostly,
 * because a column of a report often has a small table in it.
 */
function isProse(segments: readonly Segment[]): boolean {
  const sentences = segments.filter(
    ({ text }) => text.length >= 25 && text.replace(/[^\p{L}]/gu, '').length > 0.7 * text.replace(/\s/g, '').length,
  );
  return sentences.length >= 3 && length(sentences) > 0.6 * length(segments);
}

/** A quote or a caption set in a type of its own beside the text, often a narrow one. */
function isAside(segments: readonly Segment[], body: readonly Segment[]): boolean {
  const size = (of: readonly Segment[]) => of.reduce((sum, s) => sum + s.size, 0) / of.length;
  const text = segments.map((s) => s.text).join('');
  return (
    segments.length >= 3 &&
    size(segments) > 1.15 * size(body) &&
    text.replace(/[^\p{L}]/gu, '').length > 0.7 * text.replace(/\s/g, '').length
  );
}

const letterShare = (segments: readonly Glyphs[]): number => {
  const text = segments.map((s) => s.text).join('').replace(/\s/g, '');
  return text.replace(/[^\p{L}]/gu, '').length / (text.length || 1);
};

/** Below this, a region is figures whose labels stand somewhere else. */
const OWN_LABELS = 0.35;

function sideBySide(left: readonly Segment[], right: readonly Segment[]): boolean {
  const [body, other] = isProse(left) ? [left, right] : [right, left];
  return isProse(body) && (isProse(other) || isAside(other, body));
}

/**
 * Two columns of prose, if the region has them: the longest run of lines that
 * leave one vertical strip empty with prose on both sides of it. A heading over
 * both columns crosses the strip and so ends the run, as does a wide break.
 */
function columns(region: readonly Segment[]) {
  const sorted = [...region].sort((a, b) => a.y - b.y);
  let best: { left: Segment[]; right: Segment[]; top: number; bottom: number } | undefined;
  for (const gutter of new Set(region.map((s) => Math.floor(s.x)))) {
    let run: Segment[] = [];
    const close = () => {
      const left = run.filter((s) => s.x < gutter);
      const right = run.filter((s) => s.x >= gutter);
      if (run.length > (best ? best.left.length + best.right.length : 0) && sideBySide(left, right)) {
        best = { left, right, top: run[0]!.y, bottom: run.at(-1)!.y };
      }
      run = [];
    };
    for (const segment of sorted) {
      if (segment.x < gutter && segment.right > gutter - 2) close();
      else {
        if (run.length > 0 && segment.y - run.at(-1)!.y > 3 * segment.size) close();
        run.push(segment);
      }
    }
    close();
  }
  return best;
}

// ponytail: a small table beside text, or beside another, comes out line by line
// across both. Telling that from a table with long labels needs the ruling lines.
function readingOrder(region: readonly Segment[]): Line[] {
  const split = columns(region);
  if (split) {
    const inside = new Set([...split.left, ...split.right]);
    const rest = region.filter((s) => !inside.has(s));
    return [
      ...readingOrder(rest.filter((s) => s.y <= split.top)),
      ...readingOrder(split.left),
      ...readingOrder(split.right),
      ...readingOrder(rest.filter((s) => s.y > split.top)),
    ];
  }
  const rows = new Map<number, Segment[]>();
  for (const segment of region) rows.set(segment.y, [...(rows.get(segment.y) ?? []), segment]);
  return [...rows]
    .sort(([a], [b]) => a - b)
    .map(([, cells]) => {
      const ordered = cells.sort((a, b) => a.x - b.x);
      return {
        text: ordered.map((s) => s.text.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' '),
        cells: ordered.length,
        x: ordered[0]!.x,
        right: ordered.at(-1)!.right,
        y: ordered[0]!.baseline,
        size: Math.max(...ordered.map((s) => s.size)),
      };
    })
    .filter((line) => line.text !== '');
}

/** A hyphen at the end of a line, until the rest of the document says what it is. */
const LINE_HYPHEN = '\u00ad';

const joinLines = (before: string, after: string): string =>
  /\p{L}-$/u.test(before) ? before.slice(0, -1) + LINE_HYPHEN + after : `${before} ${after}`;

/** "deprecia-tion" was broken to fit and "long-term" was not: the unbroken word is used elsewhere. */
export function settleHyphens(text: string): string {
  const words = new Set(text.toLowerCase().match(/\p{L}+/gu));
  return text.replace(/(\p{L}+)\u00ad(\p{L}*)/gu, (_, before: string, after: string) =>
    words.has((before + after).toLowerCase()) ? before + after : `${before}-${after}`,
  );
}

/** Lines a sentence was wrapped over, back in one paragraph. */
function unwrap(lines: readonly Line[]): string[] {
  const out: string[] = [];
  let previous: Line | undefined;
  for (const line of lines) {
    const wrapped =
      previous !== undefined &&
      previous.cells === 1 &&
      line.cells === 1 &&
      Math.abs(previous.size - line.size) < 0.5 &&
      line.y > previous.y &&
      line.y - previous.y < 1.7 * line.size &&
      // A line that stops short of the next one's width ended there on purpose.
      previous.right >= line.x + 0.7 * (line.right - line.x) &&
      previous.text.length >= 25 &&
      !/^[\u2022\u25cf\u25aa\u2013-]\s/.test(line.text);
    if (wrapped) out[out.length - 1] = joinLines(out.at(-1)!, line.text);
    else out.push(line.text);
    previous = line;
  }
  return out;
}

/**
 * Two printed pages on one sheet, cut apart: a wide sheet with a fold nothing
 * is printed across, and words of its own on either side. A wide table leaves
 * its middle empty too, but right of it there are only figures.
 */
export function printedPages(items: readonly Glyphs[], width: number, height: number): Glyphs[][] {
  const shown = items.filter((item) => item.text.trim() !== '');
  const fold = width / 2;
  const left = shown.filter((item) => item.x < fold);
  const right = shown.filter((item) => item.x >= fold);
  const across = left.filter((item) => item.x + item.width > fold).length;
  const isSpread =
    width > 1.2 * height &&
    across <= Math.max(2, 0.03 * shown.length) &&
    [left, right].every((half) => half.length >= 5 && letterShare(half) > OWN_LABELS);
  return isSpread ? [left, right] : [shown];
}

/** The lines of one page, in the order a person reads them. */
export function pageLines(items: readonly Glyphs[]): string[] {
  return unwrap(readingOrder(toSegments(items.filter((item) => item.text.trim() !== ''))));
}

const EDGE = 3;
/**
 * A header or footer as it repeats: the same words round another page number.
 * Null for a line that holds a figure or says what the figures are in, which is
 * worth its place on every page: a statement without its currency, or without
 * the years over its columns, is misread.
 */
const furnitureKey = (line: string): string | null =>
  /^(?:20\d\d\s*){2,}$/.test(line) ||
  /[$%\u20ac\u00a3]|\d[.,]\d|'000|million|thousand|dollar|euros|sterling/i.test(line)
    ? null
    : (line.match(/\d+/g) ?? []).length > 2
      ? line
      : line.replace(/\d+/g, '#');

/**
 * Drops what a report prints at the edge of every page. Left in, it lands in
 * the middle of any sentence that runs over the break. Its first appearance
 * stays, since it may say what currency a report is in. A lone number goes only
 * where it counts the pages, since it could be the last cell of a table. Some
 * reports print it twice in one place, and page 69 then reads 6969.
 */
export function dropFurniture(pages: readonly string[][]): string[][] {
  const seen = new Map<string, number>();
  const keyOf = (line: string, page: number): string | null =>
    /^\d{1,4}$|^(\d{2,3})\1$/.test(line)
      ? `page ${Number(line.replace(/^(\d{2,3})\1$/, '$1')) - page}`
      : furnitureKey(line);
  const edges = (lines: readonly string[]) =>
    lines.map((_, i) => i).filter((i) => i < EDGE || i >= lines.length - EDGE);

  pages.forEach((lines, page) => {
    for (const key of new Set(edges(lines).map((i) => keyOf(lines[i]!, page)))) {
      if (key !== null) seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  });
  // "Consolidated Statement" opens three pages of a long report and is a title on each.
  const often = Math.max(3, pages.length / 20);
  const kept = new Set<string>();
  return pages.map((lines, page) => {
    const drop = new Set(
      edges(lines).filter((i) => {
        const key = keyOf(lines[i]!, page);
        if (key === null || (seen.get(key) ?? 0) < often) return false;
        if (key.startsWith('page ') || kept.has(key)) return true;
        kept.add(key);
        return false;
      }),
    );
    return lines.filter((_, i) => !drop.has(i));
  });
}

export interface PdfText {
  text: string;
  pages: number;
  /** Pages with nothing to read: pictures, or scans of print. */
  emptyPages: number;
}

export async function pdfToText(bytes: Uint8Array): Promise<PdfText> {
  // The reader takes the buffer over, so it gets a copy.
  const document = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  try {
    const pages: string[][] = [];
    let emptyPages = 0;
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const { transform, width, height } = page.getViewport({ scale: 1 });
      const [a, b, c, d, e, f] = transform as number[];
      const { items } = await page.getTextContent();
      const level: Glyphs[] = [];
      const turned: string[] = [];
      for (const item of items) {
        if (!('str' in item) || item.str.trim() === '') continue;
        const [ia, ib, , , ie, iff] = item.transform as number[];
        const across = a! * ia! + c! * ib!;
        const down = b! * ia! + d! * ib!;
        // Text up the side of a page shares a baseline with nothing on it.
        if (Math.abs(down) > Math.abs(across)) turned.push(item.str);
        else {
          level.push({
            text: item.str,
            x: a! * ie! + c! * iff! + e!,
            y: b! * ie! + d! * iff! + f!,
            width: item.width,
            size: item.height || Math.hypot(ia!, ib!),
          });
        }
      }
      const printed = printedPages(level, width, height).map(pageLines);
      printed.at(-1)!.push(...turned);
      if (printed.every((lines) => lines.length === 0)) emptyPages += 1;
      pages.push(...printed);
      page.cleanup();
    }
    const text = settleHyphens(
      dropFurniture(pages)
        .map((lines) => lines.join('\n'))
        .filter(Boolean)
        .join('\n'),
    )
      // Postgres stores no NUL, and no reader sees the rest.
      .replace(/[\u0000-\u0008\u000b-\u001f\u200b-\u200d\ufeff]/g, '');
    return { text, pages: document.numPages, emptyPages };
  } finally {
    await document.loadingTask.destroy();
  }
}
