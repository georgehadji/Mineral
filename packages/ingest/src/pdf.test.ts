import { describe, expect, it } from 'vitest';
import { dropFurniture, pageLines, pdfToText, printedPages, settleHyphens, type Glyphs } from './pdf.ts';

/** Helvetica is about half as wide as it is high. */
const at = (x: number, y: number, text: string, size = 10): Glyphs => ({
  text, x, y, size, width: text.length * size * 0.5,
});

describe('pageLines', () => {
  it('keeps a table row on one line with its label', () => {
    expect(
      pageLines([
        at(400, 100, '2026'), at(480, 100, '2025'),
        at(50, 114, 'Revenue'), at(390, 114, '556,512'), at(470, 114, '463,290'),
        at(50, 128, 'Loss for the year'), at(385, 128, '(12,040)'), at(480, 128, '8,114'),
      ]),
    ).toEqual(['2026 2025', 'Revenue 556,512 463,290', 'Loss for the year (12,040) 8,114']);
  });

  it('does not run a footnote mark into the figure it follows', () => {
    expect(pageLines([at(50, 100, 'Cash 166,500'), at(110.5, 97, '1', 5)])).toEqual(['Cash 166,500 1']);
  });

  it('joins a word split over two runs, and keeps two words apart', () => {
    expect(pageLines([at(50, 100, 'Rev'), at(65.2, 100, 'enue'), at(88, 100, 'rose')])).toEqual(['Revenue rose']);
  });

  it('reads two columns of prose one after the other, under the heading over both', () => {
    const left = ['The plant processed more ore than in', 'any year since it opened, and output', 'of carbonate rose in every quarter.'];
    const right = ['Demand for magnets kept growing while', 'prices stayed weak, so the board chose', 'to hold inventory under long-'];
    const lines = pageLines([
      at(50, 60, 'Review of operations across the whole of the group this year, and the outlook for the next', 14),
      ...left.map((text, i) => at(50, 100 + 12 * i, text)),
      // Columns rarely share a baseline exactly.
      ...right.map((text, i) => at(310, 103 + 12 * i, text)),
      at(310, 139, 'term agreements with its customers.'),
    ]);
    expect(lines.slice(1).map(settleHyphens)).toEqual([
      left.join(' '),
      'Demand for magnets kept growing while prices stayed weak, so the board chose to hold inventory under long-term agreements with its customers.',
    ]);
  });
});

describe('an aside', () => {
  it('reads a narrow pull quote apart from the text it stands beside', () => {
    const quote = ['Well placed', 'to capitalise', 'on demand'];
    const body = ['The average price of the oxide increased', 'by market demand and by agreements that', 'were led by governments over the year.'];
    expect(
      pageLines([
        ...quote.map((text, i) => at(50, 100 + 18 * i, text, 14)),
        ...body.map((text, i) => at(200, 102 + 12 * i, text)),
      ]),
    ).toEqual([...quote, body.join(' ')]);
  });

  it('keeps a glossary row whole', () => {
    const rows = [['Assay', 'the share of oxide in a sample of ore'], ['Gangue', 'the rock that is left when ore is taken'], ['Tailings', 'what a concentrator leaves behind it all']];
    expect(pageLines(rows.flatMap(([a, b], i) => [at(50, 100 + 20 * i, a!), at(200, 100 + 20 * i, b!)]))).toEqual(
      rows.map((row) => row.join(' ')),
    );
  });
});

describe('printedPages', () => {
  const income = [['Other income', '16,506,161'], ['Project costs expensed', '(33,936,747)'], ['Loss before income tax', '(41,086,395)']];
  const balance = [['Cash and cash equivalents', '223,241,104'], ['Trade and other receivables', '5,713,358'], ['Right-of-use assets', '1,331,015']];
  const table = (x: number, rows: string[][]) =>
    rows.flatMap(([label, value], i) => [at(x, 100 + 14 * i, label!), at(x + 250, 100 + 14 * i, value!)]);

  it('cuts two statements printed on one sheet apart at the fold', () => {
    const pages = printedPages([...table(50, income), ...table(645, balance)], 1190, 842).map(pageLines);
    expect(pages).toEqual([income, balance].map((rows) => rows.map((row) => row.join(' '))));
  });

  it('leaves a wide table with its figures', () => {
    const wide = income.flatMap(([label, value], i) => [
      at(50, 100 + 14 * i, label!), ...[650, 750, 850].map((x) => at(x, 100 + 14 * i, value!)),
    ]);
    expect(printedPages(wide, 1190, 842)).toHaveLength(1);
  });
});

it('keeps a heading apart from one printed over it', () => {
  expect(pageLines([at(50, 100, 'As at 31 December 2025'), at(52, 100, 'BALANCE SHEET')])).toEqual([
    'As at 31 December 2025 BALANCE SHEET',
  ]);
});

describe('settleHyphens', () => {
  it('mends a word broken to fit a line, and leaves a compound alone', () => {
    expect(settleHyphens('Depreciation rose. Net of deprecia\u00adtion, under long\u00adterm contracts.')).toBe(
      'Depreciation rose. Net of depreciation, under long-term contracts.',
    );
  });
});

describe('dropFurniture', () => {
  it('keeps a title that opens a few pages of a long report', () => {
    const pages = Array.from({ length: 80 }, (_, i) => [i < 3 ? 'Consolidated Statement' : `Page ${'x'.repeat(i)}`, 'a', 'b', 'c', 'd']);
    expect(dropFurniture(pages)[0]![0]).toBe('Consolidated Statement');
  });

  it('drops running headers and page numbers, and keeps figures at a page edge', () => {
    const page = (n: number, last: string) => ['Annual Report 2026', `Body ${'abcd'[n]}`, `More ${'efgh'[n]}`, `And ${'ijkl'[n]}`, last, String(n + 11)];
    const pages = [page(0, 'Total $ 5,000'), page(1, 'Total $ 6,000'), page(2, 'Total $ 7,000'), ['Annual Report 2026', 'Mines owned', '45']];
    expect(dropFurniture(pages)).toEqual([
      ['Annual Report 2026', 'Body a', 'More e', 'And i', 'Total $ 5,000'],
      ['Body b', 'More f', 'And j', 'Total $ 6,000'],
      ['Body c', 'More g', 'And k', 'Total $ 7,000'],
      ['Mines owned', '45'],
    ]);
  });

  it('keeps the years over the columns of every statement', () => {
    const pages = ['Loss', 'Cash flows', 'Equity', 'Notes'].map((title, i) => [title, '2025 2024', `Body ${'abcd'[i]}`, 'More', 'And']);
    expect(dropFurniture(pages).every((lines) => lines.includes('2025 2024'))).toBe(true);
  });

  it('keeps the currency line on every page, and drops a page number printed twice', () => {
    const currency = 'Expressed in US dollars';
    const pages = ['Loss', 'Cash flows', 'Equity', 'Notes'].map((title, i) => [
      title, currency, `Body ${'abcd'[i]}`, `More ${'efgh'[i]}`, `And ${'ijkl'[i]}`, `${i + 69}${i + 69}`,
    ]);
    const kept = dropFurniture(pages);
    expect(kept.every((lines) => lines[1] === currency)).toBe(true);
    expect(kept.flat().filter((line) => /^\d+$/.test(line))).toEqual([]);
  });
});

/** The least that is a PDF. The reader rebuilds the missing cross-reference table. */
function pdf(...contents: string[]): Uint8Array {
  const kids = contents.map((_, i) => `${10 + 2 * i} 0 R`).join(' ');
  return new TextEncoder().encode(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
      `2 0 obj<</Type/Pages/Count ${contents.length}/Kids[${kids}]/MediaBox[0 0 595 842]>>endobj\n` +
      '3 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n' +
      contents
        .map(
          (content, i) =>
            `${10 + 2 * i} 0 obj<</Type/Page/Parent 2 0 R/Resources<</Font<</F 3 0 R>>>>/Contents ${11 + 2 * i} 0 R>>endobj\n` +
            `${11 + 2 * i} 0 obj<</Length ${content.length}>>stream\n${content}\nendstream endobj\n`,
        )
        .join('') +
      'trailer<</Root 1 0 R>>\n%%EOF',
  );
}

describe('pdfToText', () => {
  it('reads the text top to bottom and counts the pages without any', async () => {
    const show = (x: number, y: number, text: string) => `BT /F 10 Tf ${x} ${y} Td (${text}) Tj ET`;
    const bytes = pdf([show(400, 700, '556,512'), show(50, 700, 'Revenue'), show(50, 760, 'Income')].join('\n'), '');
    expect(await pdfToText(bytes)).toEqual({ text: 'Income\nRevenue 556,512', pages: 2, emptyPages: 1 });
    // The caller still holds its bytes: they are hashed after this.
    expect(bytes.length).toBeGreaterThan(0);
  });

  it('refuses what is not a PDF', async () => {
    await expect(pdfToText(new TextEncoder().encode('<html>not here</html>'))).rejects.toThrow();
  });
});
