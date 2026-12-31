import { createHash } from 'node:crypto';
import { Parser } from 'htmlparser2';

/**
 * Content address for a stored document version. Identical bytes
 * produce an identical hash, so two versions can be compared without either.
 */
export function sha256(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Which reading of a filing's HTML a stored text came from. Bump it whenever
 * `htmlToText` would return something else for the same bytes: that is how a
 * better reading of an old filing is told apart from a new filing.
 */
export const EXTRACTOR_VERSION = 'html-2';

/**
 * Elements whose text no reader sees. `ix:header` is inline XBRL's: it opens a
 * filing with every reporting context, hundreds of thousands of characters of
 * identifiers and dates, and as prose it filled the first chunks of every 10-K.
 */
const UNSEEN = new Set(['script', 'style', 'title', 'template', 'ix:header']);
const HIDDEN_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;

const BLOCKS = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'br', 'center', 'dd', 'div', 'dl', 'dt',
  'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p',
  'pre', 'section', 'table', 'ul',
]);

/** Layout marks, kept apart from the text until it is normalised. */
const CELL = '\u001f';
const ROW = '\u001e';

/**
 * SEC paginates the HTML, and every page break leaves two artefacts behind: the
 * page number and the running "Table of Contents" link. Once the tags are gone
 * those land in the middle of whatever sentence spanned the break. One Ramaco
 * 10-K spliced "the 6 Table of Contents mine contains" into a sentence no
 * reader ever saw that way, and a model that quoted the sentence faithfully was
 * then told its quote was not in the document.
 *
 * Case-sensitive on purpose: the running link reads "Table of Contents", and
 * the document's own heading reads "TABLE OF CONTENTS", which is real content.
 * The page number is only removed when it sits directly before that link, so a
 * lone number in a table stays where it is.
 */
const PAGE_FURNITURE = /^(?:\d{1,4}[ \n])?Table of Contents$/gm;

/** Invisible, survives entity decoding, and breaks a quote for no visible reason. */
const ZERO_WIDTH = /[\u200b\u200c\u200d\ufeff]/g;

/** Postgres stores no NUL, and the other control characters are the marks above. */
const CONTROL = /[\u0000-\u0008\u000e-\u001f]/g;

/**
 * The visible text with its layout: a line per block, a mark per cell and row,
 * and nothing at an inline tag, which is where a word or a figure is split
 * across two spans. Entities are decoded by the tokenizer, Windows-1252 ones
 * included, and a code point that does not exist becomes U+FFFD.
 */
function layOut(html: string): string {
  // A plain-text filing has no tags to break lines at, so its own breaks stand.
  const marked = /<(?:html|body|p|div|table|br)\b/i.test(html);
  const out: string[] = [];
  let hidden = 0;
  let preformatted = 0;

  const mark = (name: string) => {
    if (name === 'tr') out.push(ROW);
    else if (BLOCKS.has(name)) out.push('\n');
  };
  const parser = new Parser(
    {
      // Every open has its close, implied ones and void elements included, so
      // a depth is enough to know when a hidden element ends.
      onopentag(name, attributes) {
        const unseen =
          UNSEEN.has(name) || 'hidden' in attributes || HIDDEN_STYLE.test(attributes.style ?? '');
        if (hidden > 0 || unseen) {
          hidden += 1;
          return;
        }
        if (name === 'pre') preformatted += 1;
        mark(name);
      },
      onclosetag(name) {
        if (hidden > 0) {
          hidden -= 1;
          return;
        }
        if (name === 'pre') preformatted -= 1;
        if (name === 'td' || name === 'th') out.push(CELL);
        else mark(name);
      },
      ontext(text) {
        if (hidden > 0) return;
        const clean = text.replace(CONTROL, '\ufffd');
        out.push(marked && preformatted === 0 ? clean.replace(/[\r\n]+/g, ' ') : clean);
      },
    },
    { decodeEntities: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  return out.join('');
}

function normalise(text: string): string {
  return (
    text
      .replace(ZERO_WIDTH, '')
      .replace(/[ \t\r\f\v\u00a0]+/g, ' ')
      .replace(/ ?\n[ \n]*/g, '\n')
      // A row reads as one line whatever its cells are wrapped in.
      .replace(/[ \n\u001f]*\u001e[ \n\u001e\u001f]*/g, '\n')
      .replace(/[ \n]*\u001f[ \n\u001f]*/g, ' ')
      .replace(/ ?\n[ \n]*/g, '\n')
      .replace(PAGE_FURNITURE, '')
      .replace(/\n+/g, '\n')
      .trim()
  );
}

/** A filing's HTML as the text its reader sees. */
export function htmlToText(html: string): string {
  return normalise(layOut(html));
}

export interface ChunkOptions {
  /** Upper bound on characters per chunk. Paragraphs are kept whole below it. */
  targetChars?: number;
}

/**
 * Deterministic paragraph packing: the same text always yields the same chunks,
 * which is what makes a re-ingest of unchanged bytes a no-op rather than a
 * second set of rows.
 */
export function chunkText(text: string, options: ChunkOptions = {}): string[] {
  const target = options.targetChars ?? 2000;
  if (target < 1) throw new Error('targetChars must be positive');

  const chunks: string[] = [];
  let current = '';
  for (const paragraph of splitParagraphs(text, target)) {
    if (current === '') {
      current = paragraph;
    } else if (current.length + 1 + paragraph.length <= target) {
      current = `${current}\n${paragraph}`;
    } else {
      chunks.push(current);
      current = paragraph;
    }
  }
  if (current !== '') chunks.push(current);
  return chunks;
}

function splitParagraphs(text: string, target: number): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\n+/)) {
    const paragraph = raw.trim();
    if (paragraph === '') continue;
    for (let i = 0; i < paragraph.length; i += target) {
      out.push(paragraph.slice(i, i + target));
    }
  }
  return out;
}
