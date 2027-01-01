import type { Pool, PoolClient } from 'pg';
import { chunkText, sha256, EDGAR_SOURCE, FACT_DEFINITIONS, type XbrlFactCandidate } from '@mineral/ingest';
import { factEpistemicStatus, type EpistemicStatus } from '@mineral/schemas';
import type { UUID } from '@mineral/domain';
import { inTransaction } from './client.ts';
import {
  currentFactVersion,
  ensureFactDefinitions,
  upsertFact,
} from './facts.ts';

/**
 * Ingestion writes. Documents and their versions are immutable: a second
 * ingest of a filing that reads the same adds nothing, and one that reads
 * differently from the latest version adds a version rather than overwriting.
 */

/** Who published a document, and how far its word goes (tiers: docs/spec). */
export interface DocumentSource {
  sourceName: string;
  sourceType: string;
  sourceTier: 1 | 2 | 3 | 4 | 5;
  publisher: string | null;
  baseUrl: string | null;
}

/** What a company itself publishes, whichever exchange it is listed on. */
export const COMPANY_REPORTS: DocumentSource = {
  sourceName: 'Company reports',
  sourceType: 'company_report',
  sourceTier: 1,
  publisher: null,
  baseUrl: null,
};
/** Official too, but not audited, and written to persuade. */
export const COMPANY_PRESENTATIONS: DocumentSource = {
  sourceName: 'Company presentations',
  sourceType: 'company_presentation',
  sourceTier: 2,
  publisher: null,
  baseUrl: null,
};

type SubjectRole = 'subject' | 'issuer' | 'mentioned' | 'counterparty';

export interface IngestDocumentInput {
  /** Stable provider identifier, e.g. an EDGAR accession number. */
  externalId: string;
  /** Absent for a file that came from a disk rather than an address. */
  canonicalUrl?: string;
  /** EDGAR unless said otherwise. */
  source?: DocumentSource;
  /** Who published this one, where the source is not itself the publisher. */
  publisher?: string;
  documentType: string;
  title: string;
  /** The day it was published. Stored as midnight UTC, whatever zone this runs in. */
  publishedAt?: string;
  /** Bytes exactly as fetched. Hashed unmodified. */
  content: string | Uint8Array;
  mimeType: string;
  /** Searchable text, when it differs from the fetched bytes (HTML -> text). */
  text?: string;
  /** What read that text out of the bytes, `EXTRACTOR_VERSION` for HTML. */
  extractorVersion?: string;
  subjectEntityId?: UUID;
  subjectRole?: SubjectRole;
  chunkTargetChars?: number;
  /** Structured payloads (JSON) hold no prose to quote, so they skip chunking. */
  chunk?: boolean;
}

export interface IngestDocumentResult {
  documentId: UUID;
  documentVersionId: UUID;
  versionNo: number;
  contentHash: string;
  /** False when these exact bytes were already stored. */
  created: boolean;
  chunkCount: number;
}

/** Registers a source once; the unique source name makes repeat calls no-ops. */
export async function ensureSource(
  client: PoolClient | Pool,
  source: DocumentSource = EDGAR_SOURCE,
): Promise<UUID> {
  await client.query(
    `insert into evidence.sources (source_name, source_type, source_tier, publisher, base_url)
     values ($1, $2, $3, $4, $5)
     on conflict (source_name) do nothing`,
    [
      source.sourceName,
      source.sourceType,
      source.sourceTier,
      source.publisher,
      source.baseUrl,
    ],
  );
  const { rows } = await client.query<{ id: string }>(
    `select id from evidence.sources where source_name = $1`,
    [source.sourceName],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`failed to register the source ${source.sourceName}`);
  return id;
}

export async function ingestDocument(
  pool: Pool,
  input: IngestDocumentInput,
): Promise<IngestDocumentResult> {
  const source = input.source ?? EDGAR_SOURCE;
  const text = input.text ?? input.content;
  if (typeof text !== 'string') throw new Error(`${input.title}: a binary document needs its text read first`);
  const contentHash = sha256(input.content);
  return inTransaction(pool, async (client) => {
    const sourceId = await ensureSource(client, source);

    const documentId = await firstOrExisting(
      client,
      `insert into evidence.documents
         (source_id, canonical_url, external_id, document_type, title, publisher, published_at)
       values ($1, $2, $3, $4, $5, $6, $7::date::timestamp at time zone 'UTC')
       on conflict (source_id, external_id) do nothing
       returning id`,
      [
        sourceId,
        input.canonicalUrl ?? null,
        input.externalId,
        input.documentType,
        input.title,
        input.publisher ?? source.publisher,
        input.publishedAt ?? null,
      ],
      `select id from evidence.documents where source_id = $1 and external_id = $2`,
      [sourceId, input.externalId],
    );

    if (input.subjectEntityId) {
      await client.query(
        `insert into evidence.document_subjects (document_id, entity_id, role)
         values ($1, $2, $3) on conflict do nothing`,
        [documentId, input.subjectEntityId, input.subjectRole ?? 'issuer'],
      );
    }

    // SEC re-renders a filing's HTML between fetches without changing a word:
    // Energy Fuels' 10-Qs came back an hour apart as new bytes and identical
    // text. A version per fetch would double every chunk a module can cite, so
    // when the latest version already reads exactly this, it stands.
    //
    // Read under a lock on the document, so that two ingests of one filing
    // cannot both find the latest version out of date.
    await client.query(`select 1 from evidence.documents where id = $1 for update`, [documentId]);
    const latest = await client.query<{
      id: string;
      version_no: number;
      content_hash: string;
      extractor_version: string | null;
      same_text: boolean;
      chunk_count: string;
    }>(
      `select dv.id, dv.version_no, dv.content_hash, dv.extractor_version,
              dv.raw_text is not distinct from $2 as same_text,
              (select count(*) from evidence.document_chunks dc
                where dc.document_version_id = dv.id)::text as chunk_count
         from evidence.document_versions dv
        where dv.document_id = $1
        order by dv.version_no desc
        limit 1`,
      [documentId, text],
    );
    const standing = latest.rows[0];
    if (standing?.same_text) {
      return {
        documentId,
        documentVersionId: standing.id,
        versionNo: standing.version_no,
        contentHash: standing.content_hash,
        created: false,
        chunkCount: Number(standing.chunk_count),
      };
    }

    // SEC does not change an accepted filing, so a text that differs under a
    // newer extractor is the extractor's doing. The bytes cannot settle it:
    // they differ between any two fetches.
    const extractor = input.extractorVersion ?? null;
    const changeKind = standing && standing.extractor_version !== extractor ? 're_extracted' : 'new_content';
    const inserted = await client.query<{ id: string; version_no: number }>(
      `insert into evidence.document_versions
         (document_id, content_hash, storage_uri, mime_type, byte_size, raw_text,
          extractor_version, change_kind)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id, version_no`,
      [
        documentId,
        contentHash,
        input.canonicalUrl ?? null,
        input.mimeType,
        Buffer.byteLength(input.content),
        text,
        extractor,
        changeKind,
      ],
    );
    const fresh = inserted.rows[0]!;
    const chunks =
      input.chunk === false ? [] : chunkText(text, { targetChars: input.chunkTargetChars ?? 2000 });
    if (chunks.length > 0) {
      await client.query(
        `insert into evidence.document_chunks (document_version_id, chunk_index, text_content)
         select $1, ordinality - 1, value
           from unnest($2::text[]) with ordinality as t(value, ordinality)`,
        [fresh.id, chunks],
      );
    }
    return {
      documentId,
      documentVersionId: fresh.id,
      versionNo: fresh.version_no,
      contentHash,
      created: true,
      chunkCount: chunks.length,
    };
  });
}

/** `insert ... on conflict do nothing returning id` yields no row on conflict. */
async function firstOrExisting(
  client: PoolClient,
  insertSql: string,
  insertParams: unknown[],
  selectSql: string,
  selectParams: unknown[],
): Promise<UUID> {
  const inserted = await client.query<{ id: string }>(insertSql, insertParams);
  const id = inserted.rows[0]?.id ?? (await client.query<{ id: string }>(selectSql, selectParams)).rows[0]?.id;
  if (!id) throw new Error('row could not be inserted or found');
  return id;
}

export interface IngestXbrlFactsInput {
  /** core.entities id of the company the filing reports on. */
  companyEntityId: UUID;
  candidates: readonly XbrlFactCandidate[];
  /**
   * Provenance for a value whose reporting filing is not stored yet: the
   * companyfacts document version it was actually read from.
   */
  fallbackDocumentVersionId: UUID;
}

export interface IngestXbrlFactsResult {
  /** New revisions written and promoted. */
  promoted: number;
  /** Values already current, so nothing was written. */
  unchanged: number;
  /** Previously current revisions displaced by a restatement. */
  superseded: number;
  /** Earlier values recorded as history, never having been current here. */
  historical: number;
  /** What the promoted revisions are entitled to be called. */
  epistemicStatus: EpistemicStatus;
}

/**
 * XBRL numbers go straight to promoted: they are the filer's own structured
 * submission, read deterministically, so no model proposes and no validator
 * is needed. A value that is already on record writes nothing, which is what
 * makes re-ingestion idempotent; a value that differs supersedes rather than
 * overwrites.
 *
 * Candidates for one observable are its history, in the order the filings came
 * out. The last becomes current. The ones before it are what a run dated
 * between two filings has to see, so they are kept as superseded revisions.
 */
export async function ingestXbrlFacts(
  pool: Pool,
  input: IngestXbrlFactsInput,
): Promise<IngestXbrlFactsResult> {
  return inTransaction(pool, async (client) => {
    const sourceId = await ensureSource(client);
    const definitionIds = await ensureFactDefinitions(client, FACT_DEFINITIONS);
    const filingVersions = await filingVersionsByAccession(
      client,
      sourceId,
      input.candidates.map((c) => c.accession),
    );

    let promoted = 0;
    let unchanged = 0;
    let superseded = 0;
    let historical = 0;

    const histories = new Map<string, XbrlFactCandidate[]>();
    for (const candidate of input.candidates) {
      const { code, periodStart = '', periodEnd = '', asOfDate = '' } = candidate;
      const key = [code, periodStart, periodEnd, asOfDate].join('|');
      histories.set(key, [...(histories.get(key) ?? []), candidate]);
    }

    for (const history of histories.values()) {
      history.sort((a, b) => a.filedAt.localeCompare(b.filedAt));
      const { code } = history[0]!;
      const definitionId = definitionIds.get(code);
      if (!definitionId) throw new Error(`no fact definition for code ${code}`);

      const factId = await upsertFact(client, input.companyEntityId, definitionId, history[0]!);
      const latest = history.at(-1)!;
      const current = await currentFactVersion(client, factId, {
        value: latest.value,
        unit: latest.unit,
        currency: latest.currency ?? null,
      });
      // The current revision answers only for the last entry. A value may have
      // been current twice, so every other revision answers for one entry too.
      const spoken: UUID[] = current ? [current.id] : [];

      for (const [index, candidate] of history.entries()) {
        const last = index === history.length - 1;
        const found = last
          ? current?.same && current.id
          : await supersededVersion(client, factId, candidate, spoken);
        if (found) {
          spoken.push(found);
          // A revision recorded before its first filing was known carries a
          // later date, or none.
          await client.query(
            `update evidence.fact_versions set known_at = $2::date
              where id = $1 and known_at is distinct from $2::date`,
            [found, candidate.filedAt],
          );
          unchanged += 1;
          continue;
        }

        const { rows } = await client.query<{ id: string }>(
          `insert into evidence.fact_versions
             (fact_id, numeric_value, unit, currency, observed_at,
              source_document_version_id, extraction_method, known_at, status)
           values ($1, $2::numeric, $3, $4, now(), $5, 'xbrl', $6::date, $7)
           returning id`,
          [
            factId,
            String(candidate.value),
            candidate.unit,
            candidate.currency ?? null,
            filingVersions.get(candidate.accession) ?? input.fallbackDocumentVersionId,
            candidate.filedAt,
            last ? 'candidate' : 'superseded',
          ],
        );
        const versionId = rows[0]?.id;
        if (!versionId) throw new Error(`could not write a revision for fact ${factId}`);
        if (!last) {
          spoken.push(versionId);
          historical += 1;
          continue;
        }
        await client.query(`select evidence.promote_fact_version($1, 'system')`, [versionId]);
        promoted += 1;
        if (current) superseded += 1;
      }
    }

    return {
      promoted,
      unchanged,
      superseded,
      historical,
      epistemicStatus: factEpistemicStatus({
        extractionMethod: 'xbrl',
        sourceTier: EDGAR_SOURCE.sourceTier,
        status: 'promoted',
      }),
    };
  });
}

/** The stored revision that already records an earlier value, if there is one. */
async function supersededVersion(
  client: PoolClient,
  factId: UUID,
  candidate: XbrlFactCandidate,
  except: readonly UUID[],
): Promise<UUID | undefined> {
  const { rows } = await client.query<{ id: string }>(
    `select id from evidence.fact_versions
      where fact_id = $1 and numeric_value = $2::numeric(38,12) and status = 'superseded'
        and unit is not distinct from $5 and currency is not distinct from $6
        and id <> all($3::uuid[])
      order by (known_at is not distinct from $4::date) desc, version_no
      limit 1`,
    [
      factId,
      String(candidate.value),
      except,
      candidate.filedAt,
      candidate.unit,
      candidate.currency ?? null,
    ],
  );
  return rows[0]?.id;
}

/** Newest stored version of each filing, so a fact cites the filing itself. */
async function filingVersionsByAccession(
  client: PoolClient,
  sourceId: UUID,
  accessions: readonly string[],
): Promise<Map<string, UUID>> {
  if (accessions.length === 0) return new Map();
  const { rows } = await client.query<{ external_id: string; id: string }>(
    `select distinct on (d.external_id) d.external_id, dv.id
       from evidence.documents d
       join evidence.document_versions dv on dv.document_id = d.id
      where d.source_id = $1 and d.external_id = any($2::text[])
      order by d.external_id, dv.version_no desc`,
    [sourceId, [...new Set(accessions)]],
  );
  return new Map(rows.map((r) => [r.external_id, r.id]));
}
