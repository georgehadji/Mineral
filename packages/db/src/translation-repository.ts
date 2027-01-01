import type { Pool } from 'pg';
import type { UUID } from '@mineral/domain';
import {
  readTranslation,
  renderTranslation,
  TRANSLATION_SYSTEM,
  translationBatches,
  TranslationSchema,
  type TranslationAsk,
  type TranslationReading,
} from '@mineral/research';
import { callModel, type CallModelInput } from './model-repository.ts';

/**
 * The research in Greek, stored beside the English and never instead of it.
 * Only text a page shows is translated: a run's statements, the thesis written
 * over it, and the reasons given for the company's assumptions. Quotes stay in
 * the language of the filing, because a translated quote is no longer one.
 */

export type TranslateOptions = Pick<CallModelInput<unknown>, 'transport' | 'apiKey' | 'anthropicApiKey' | 'cacheOnly'> & {
  /** Ask for what has its Greek already too, and replace it. */
  again?: boolean;
};

export interface TranslateResult {
  /** Stored by this call. */
  translated: number;
  /** Still in English after a second try, because a figure would not survive. */
  left: { text: string; problem: string }[];
  costUsd: number;
}

const MAX_TOKENS = 16_000;

/** Everything a run wrote that a page shows, the thesis first. */
async function textsOf(pool: Pool, runId: UUID): Promise<string[]> {
  const { rows } = await pool.query<{ text: string }>(
    `select text from (
       select 1 as part, tv.summary as text, tv.id from research.thesis_versions tv where tv.research_run_id = $1
       union all
       select 2, n.statement, n.id from research.thesis_nodes n
         join research.thesis_versions tv on tv.id = n.thesis_version_id where tv.research_run_id = $1
       union all
       select 3, c.statement, c.id from research.claims c where c.run_id = $1
       union all
       select 4, latest.rationale, latest.id from (
         select distinct on (a.id) av.id, av.rationale
           from research.runs r
           join valuation.assumptions a on a.subject_id = r.subject_id
           join valuation.assumption_versions av on av.assumption_id = a.id
          where r.id = $1 order by a.id, av.version_no desc) latest
     ) shown
     where text ~ '[[:alpha:]]'
     order by part, id`,
    [runId],
  );
  return [...new Set(rows.map((row) => row.text))];
}

/** The Greek on record for these texts, by the English. One without any is left out. */
export async function translationsOf(pool: Pool, texts: readonly string[]): Promise<Map<string, string>> {
  if (texts.length === 0) return new Map();
  const { rows } = await pool.query<{ source_text: string; translated_text: string }>(
    `select source_text, translated_text from research.translations
      where lang = 'el' and source_text = any($1::text[])
        and md5(source_text) in (select md5(asked) from unnest($1::text[]) asked)`,
    [texts],
  );
  return new Map(rows.map((row) => [row.source_text, row.translated_text]));
}

export async function translateRun(pool: Pool, runId: UUID, options: TranslateOptions = {}): Promise<TranslateResult> {
  const { rows } = await pool.query<{ subject: string }>(
    `select coalesce(co.legal_name, r.subject_id::text) as subject
       from research.runs r left join core.companies co on co.id = r.subject_id
      where r.id = $1`,
    [runId],
  );
  if (!rows[0]) throw new Error(`no run with id ${runId}`);
  const { subject } = rows[0];

  const texts = await textsOf(pool, runId);
  const known = options.again ? new Map() : await translationsOf(pool, texts);
  const missing = texts.filter((text) => !known.has(text));

  const ask = async (asks: readonly TranslationAsk[]): Promise<TranslationReading & { costUsd: number }> => {
    const { value, modelRunId, costUsd } = await callModel(pool, {
      transport: options.transport,
      apiKey: options.apiKey,
      anthropicApiKey: options.anthropicApiKey,
      cacheOnly: options.cacheOnly,
      task: 'translation',
      system: TRANSLATION_SYSTEM,
      user: renderTranslation(subject, asks),
      schema: TranslationSchema,
      maxTokens: MAX_TOKENS,
      researchRunId: runId,
    });
    const reading = readTranslation(asks, value);
    await pool.query(
      `insert into research.translations (lang, source_text, translated_text, model_run_id)
       select 'el', source, greek, $3 from unnest($1::text[], $2::text[]) as given(source, greek)
       on conflict (lang, md5(source_text)) do update
         set translated_text = excluded.translated_text, model_run_id = excluded.model_run_id, created_at = now()`,
      [reading.done.map(({ text }) => text), reading.done.map(({ greek }) => greek), modelRunId],
    );
    return { ...reading, costUsd: costUsd ?? 0 };
  };

  const settled = await Promise.allSettled(
    translationBatches(missing).map(async (batch) => {
      const first = await ask(batch.map((text) => ({ text })));
      if (first.refused.length === 0) return first;
      const second = await ask(first.refused);
      return {
        done: [...first.done, ...second.done],
        refused: second.refused,
        costUsd: first.costUsd + second.costUsd,
      };
    }),
  );
  // What did come back is stored, so trying again pays only for the rest.
  const answers = settled.map((outcome) => {
    if (outcome.status === 'rejected') throw outcome.reason;
    return outcome.value;
  });
  return {
    translated: answers.reduce((total, { done }) => total + done.length, 0),
    left: answers.flatMap(({ refused }) => refused),
    costUsd: answers.reduce((total, { costUsd }) => total + costUsd, 0),
  };
}

/** The run behind each company's latest thesis: the one its page shows. */
export async function shownRuns(pool: Pool): Promise<{ runId: UUID; company: string }[]> {
  const { rows } = await pool.query<{ runId: string; company: string }>(
    `select distinct on (tv.subject_id) tv.research_run_id as "runId", co.legal_name as company
       from research.thesis_versions tv join core.companies co on co.id = tv.subject_id
      order by tv.subject_id, tv.version_no desc`,
  );
  return rows.sort((a, b) => a.company.localeCompare(b.company));
}
