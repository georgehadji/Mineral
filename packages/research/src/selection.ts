import { closeUp, hanIn, IN_CHINESE } from './chinese.ts';
import type { ContextChunk } from './runtime.ts';

/**
 * Which passages a module reads.
 *
 * A prompt holds forty chunks and a 10-K runs to several hundred. Taking the
 * first forty meant every module read the cover page and the start of Item 1,
 * and none ever reached the debt note or the risk factors, so capital
 * structure was answered from the business description.
 *
 * Pure and deterministic: the same snapshot and topics always give the same
 * selection, which is what lets a module run be replayed from its manifest.
 */

/** Chunks a prompt has room for, when they are in English. */
export const CHUNK_BUDGET = 40;

/**
 * The places a chunk takes up. A Chinese character costs a model about what an
 * English word does, so a page of it says, and costs, some three times as much.
 */
const placesOf = (chunk: ContextChunk): number => 1 + hanIn(chunk.text) / 1000;

/** How many of the newest documents are sure of a place, and of how much. */
const RECENT_DOCUMENTS = 4;
const RECENT_SHARE = 0.5;

/** Occurrences of one term beyond this say the chunk repeats itself, no more. */
const MOST_PER_TERM = 3;

/**
 * How much of what a module needs is in a text. Distinct terms count first: a
 * passage with "debt", "maturity" and "covenant" is about financing, and one
 * with "debt" nine times is a table of contents. A term matches from the start
 * of a word, so "separat" finds separation and separated. A Chinese text has no
 * such starts, so there its own names for the topic match anywhere.
 */
function matcher(topics: readonly string[]): (text: string) => number {
  const patterns = topics.map((topic) => {
    const english = `\\b${topic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}`;
    return new RegExp([english, ...(IN_CHINESE[topic] ?? [])].join('|'), 'gi');
  });
  return (raw) => {
    const text = closeUp(raw);
    let distinct = 0;
    let total = 0;
    for (const pattern of patterns) {
      const count = text.match(pattern)?.length ?? 0;
      if (count > 0) distinct += 1;
      total += Math.min(count, MOST_PER_TERM);
    }
    return distinct * (MOST_PER_TERM * topics.length + 1) + total;
  };
}

/**
 * The best `budget` chunks for these topics, in reading order.
 *
 * Ranked by topic, then source tier, then recency, then position. The newest
 * documents each get a minimum share first: ten years of 10-Ks say much the
 * same thing in much the same words, and without it the wordiest of them takes
 * the whole prompt while last quarter's filing is not read at all.
 */
export function selectChunks(
  chunks: readonly ContextChunk[],
  topics: readonly string[],
  budget: number = CHUNK_BUDGET,
): ContextChunk[] {
  const places = new Map(chunks.map((chunk) => [chunk, placesOf(chunk)]));
  // The first is always in, and the last may run over by part of a chunk.
  const fill = (candidates: readonly { chunk: ContextChunk; position: number; score: number }[], room: number) => {
    const taken = [];
    for (const candidate of candidates) {
      if (room < 1) break;
      taken.push(candidate);
      room -= places.get(candidate.chunk)!;
    }
    return taken;
  };
  if (chunks.reduce((sum, chunk) => sum + places.get(chunk)!, 0) <= budget) return [...chunks];

  const score = matcher(topics);
  const ranked = chunks
    .map((chunk, position) => ({ chunk, position, score: score(chunk.text) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.chunk.sourceTier - b.chunk.sourceTier ||
        newerFirst(a.chunk, b.chunk) ||
        a.position - b.position,
    );

  const recent = [...new Map(chunks.map((chunk) => [chunk.documentVersionId, chunk])).values()]
    .sort(newerFirst)
    .slice(0, RECENT_DOCUMENTS);
  const share = Math.floor((budget * RECENT_SHARE) / recent.length);

  const chosen = new Set(
    recent.flatMap(({ documentVersionId }) =>
      fill(ranked.filter(({ chunk }) => chunk.documentVersionId === documentVersionId), share),
    ),
  );
  const used = [...chosen].reduce((sum, { chunk }) => sum + places.get(chunk)!, 0);
  for (const candidate of fill(ranked.filter((each) => !chosen.has(each)), budget - used)) chosen.add(candidate);
  return [...chosen].sort((a, b) => a.position - b.position).map(({ chunk }) => chunk);
}

/** Undated documents come last: nothing says they are recent. */
function newerFirst(a: ContextChunk, b: ContextChunk): number {
  return (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '');
}
