import { describe, expect, it } from 'vitest';
import { hanIn, IN_CHINESE } from './chinese.ts';
import { IMPLEMENTATIONS_BY_CODE, renderPeriod } from './implementations.ts';
import type { ContextChunk } from './runtime.ts';
import { CHUNK_BUDGET, selectChunks } from './selection.ts';

const filing = (id: string, publishedAt: string | null, texts: string[]): ContextChunk[] =>
  texts.map((text, n) => ({
    chunkId: `${id}-${n}`,
    documentVersionId: id,
    documentTitle: id,
    publishedAt,
    sourceTier: 1,
    text,
  }));

const filler = (count: number) => Array.from({ length: count }, (_, n) => `General text ${n}.`);
const financing = IMPLEMENTATIONS_BY_CODE.get('capital_structure')!.topics!;

describe('selectChunks', () => {
  it('reaches a passage on the topic far into a filing', () => {
    const texts = filler(200);
    texts[60] = 'The convertible notes mature in 2030 and bear interest; the indenture has no covenants.';
    const chosen = selectChunks(filing('10-K', '2026-02-20', texts), financing);
    expect(chosen).toHaveLength(CHUNK_BUDGET);
    expect(chosen.map((chunk) => chunk.chunkId)).toContain('10-K-60');
  });

  it('always gives the same selection, in reading order', () => {
    const chunks = filing('10-K', '2026-02-20', filler(100).map((t, n) => (n % 7 ? t : `${t} debt`)));
    const chosen = selectChunks(chunks, financing);
    expect(selectChunks(chunks, financing)).toEqual(chosen);
    const positions = chosen.map((chunk) => chunks.indexOf(chunk));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('keeps room for the newest filing however wordy an old one is', () => {
    const chunks = [
      ...filing('10-Q', '2026-05-01', filler(30)),
      ...filing('10-K', '2019-02-20', filler(300).map(() => 'debt, equity, notes and covenants')),
    ];
    const chosen = selectChunks(chunks, financing);
    expect(chosen.filter((chunk) => chunk.documentVersionId === '10-Q')).toHaveLength(CHUNK_BUDGET / 4);
  });

  it('leaves a snapshot that fits alone', () => {
    const chunks = filing('10-K', null, filler(5));
    expect(selectChunks(chunks, financing)).toEqual(chunks);
  });

  it('finds the topic in a Chinese report, and takes fewer of its denser pages', () => {
    const texts = Array.from({ length: 200 }, (_, n) => `第${n}段` + '一般文字'.repeat(450));
    texts[60] = `公司长期借\n款于2030年到期，利率为3%，以采矿权抵押。${texts[60]}`;
    const chosen = selectChunks(filing('annual', '2026-04-30', texts), financing);
    expect(chosen.map((chunk) => chunk.chunkId)).toContain('annual-60');
    expect(chosen.length).toBeLessThan(CHUNK_BUDGET / 2);
  });

  it('has a Chinese name for every topic', () => {
    for (const { topics = [] } of IMPLEMENTATIONS_BY_CODE.values()) {
      for (const topic of topics) expect(hanIn((IN_CHINESE[topic] ?? []).join('')), topic).toBeGreaterThan(0);
    }
  });

  it('has topics for every module that reads filings', () => {
    for (const impl of IMPLEMENTATIONS_BY_CODE.values()) {
      expect(Boolean(impl.topics?.length), impl.code).toBe(Boolean(impl.prompt));
    }
  });
});

describe('renderPeriod', () => {
  const none = { periodStart: null, periodEnd: null, asOfDate: null };

  it('tells a year from a quarter that ends on the same day', () => {
    expect(renderPeriod({ ...none, periodStart: '2025-01-01', periodEnd: '2025-12-31' })).toBe(
      '2025-01-01 to 2025-12-31 (12 months)',
    );
    expect(renderPeriod({ ...none, periodStart: '2025-10-01', periodEnd: '2025-12-31' })).toBe(
      '2025-10-01 to 2025-12-31 (3 months)',
    );
  });

  it('dates a balance, and says when nothing dates a figure', () => {
    expect(renderPeriod({ ...none, asOfDate: '2025-12-31' })).toBe('as of 2025-12-31');
    expect(renderPeriod(none)).toBe('undated');
  });
});
