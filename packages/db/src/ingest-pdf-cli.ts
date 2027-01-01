import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { sha256 } from '@mineral/ingest';
import { PDF_EXTRACTOR_VERSION, pdfToText } from '@mineral/ingest/pdf';
import { createPool } from './client.ts';
import { describeUnresolved, resolveCompany } from './identity-repository.ts';
import { ANNUAL_REPORT, describeReadings, recordReportFigures } from './statement-repository.ts';
import { COMPANY_PRESENTATIONS, COMPANY_REPORTS, ingestDocument } from './ingest-repository.ts';

/**
 * One report a person saved as a PDF, for a company that files none with the
 * SEC. Run it twice; the second run must write nothing.
 *
 *   pnpm ingest:pdf "Lynas" report.pdf --type annual-report --published 2026-08-26
 */
const SOURCES = {
  'annual-report': COMPANY_REPORTS,
  'half-year-report': COMPANY_REPORTS,
  'quarterly-report': COMPANY_REPORTS,
  presentation: COMPANY_PRESENTATIONS,
  other: COMPANY_PRESENTATIONS,
} as const;

function fail(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

const usage =
  `usage: pnpm ingest:pdf "<company>" <file.pdf> --type <${Object.keys(SOURCES).join('|')}> ` +
  '--published <YYYY-MM-DD> [--title "..."] [--url https://...]';

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        type: { type: 'string' },
        published: { type: 'string' },
        title: { type: 'string' },
        url: { type: 'string' },
      },
    });
  } catch (error) {
    return fail(`${(error as Error).message}\n${usage}`, 2);
  }
}
const { positionals, values } = readArguments();
const [query, file] = positionals;
if (!query || !file || positionals.length > 2) fail(usage, 2);

const type = values.type ?? '';
if (!Object.hasOwn(SOURCES, type)) fail(`--type takes one of ${Object.keys(SOURCES).join(', ')}\n${usage}`, 2);

const published = values.published ?? '';
const day = new Date(`${published}T00:00:00Z`);
if (!/^\d{4}-\d{2}-\d{2}$/.test(published) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== published) {
  fail(`--published takes the day the report came out, as YYYY-MM-DD\n${usage}`, 2);
}
// A run sees nothing published after its own day, so this would vanish silently.
// A day's grace, because it is already tomorrow in Sydney.
if (day.getTime() > Date.now() + 86_400_000) fail(`--published ${published} is in the future`, 2);
if (values.url !== undefined && !/^https?:\/\//i.test(values.url)) fail('--url takes a web address', 2);

const bytes = await readFile(file).catch((error: Error) => fail(`cannot read ${file}: ${error.message}`));
const read = await pdfToText(bytes).catch((error: Error) => fail(`cannot read ${file} as a PDF: ${error.message}`));
if (read.text.trim() === '') {
  fail(`${file} has no text on any of its ${read.pages} pages; it looks like a scan, which this cannot read`);
}

const pool = createPool();
try {
  const outcome = await resolveCompany(pool, query);
  if (outcome.status !== 'resolved') {
    console.error(describeUnresolved(query, outcome));
    process.exitCode = 1;
  } else {
    const { company } = outcome;
    const result = await ingestDocument(pool, {
      source: SOURCES[type as keyof typeof SOURCES],
      // The file is its own identifier: no exchange number is the same everywhere.
      externalId: `sha256:${sha256(bytes)}`,
      ...(values.url ? { canonicalUrl: values.url } : {}),
      documentType: type,
      title: values.title ?? `${company.legalName} ${type.replaceAll('-', ' ')}, ${published}`,
      publisher: company.legalName,
      publishedAt: published,
      content: bytes,
      mimeType: 'application/pdf',
      text: read.text,
      extractorVersion: PDF_EXTRACTOR_VERSION,
      subjectEntityId: company.companyId,
    });
    console.log(
      `${company.legalName}  ${type}  ${result.created ? `stored v${result.versionNo}` : 'already stored'}` +
        `  ${read.pages} pages  ${result.chunkCount} chunks  ${result.contentHash.slice(0, 12)}`,
    );
    if (type === ANNUAL_REPORT) console.log(describeReadings(await recordReportFigures(pool, company.companyId)).join('\n'));
    if (read.emptyPages > 0) console.log(`  ${read.emptyPages} pages had no text: pictures, or scans of print`);
  }
} finally {
  await pool.end();
}
