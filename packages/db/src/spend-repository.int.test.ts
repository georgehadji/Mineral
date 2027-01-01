/** Integration test. Needs a migrated PostgreSQL database; skipped without one. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Transport } from '@mineral/ai';
import { createPool, type Pool } from './client.ts';
import { callModel } from './model-repository.ts';
import { dailySpendCap, reserveSpend, settleSpend, spentToday, SpendCapError } from './spend-repository.ts';

describe('the configured cap', () => {
  it('defaults to a dollar and refuses a typo rather than lifting the limit', () => {
    expect(dailySpendCap('')).toBe(1);
    expect(dailySpendCap('0')).toBe(0);
    expect(dailySpendCap('none')).toBe(Infinity);
    expect(() => dailySpendCap('Infinity')).toThrow(/MINERAL_DAILY_SPEND_USD/);
    expect(() => dailySpendCap('1$')).toThrow(/MINERAL_DAILY_SPEND_USD/);
  });
});

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('the daily spend cap', () => {
  let pool: Pool;
  const model = `spend-test-${randomUUID().slice(0, 8)}`;
  // Its own day per test, so nothing another suite spends is in the way.
  const days: string[] = [];
  const freshDay = () => {
    const day = `${randomInt(3000, 9000)}-01-${String(randomInt(1, 28)).padStart(2, '0')}`;
    days.push(day);
    return day;
  };

  beforeAll(() => {
    pool = createPool(url);
  });
  afterAll(async () => {
    await pool.query(`delete from research.spend_ledger where spent_on = any($1::date[])`, [days]);
    await pool.query(`delete from research.model_runs where model = $1`, [model]);
    await pool.query(`delete from research.model_cache where model = $1`, [model]);
    await pool.end();
  });

  it('lets concurrent calls through only up to the cap', async () => {
    const day = freshDay();
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => reserveSpend(pool, 0.4, { capUsd: 1, day, waitMs: 0 })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(await spentToday(pool, day)).toBeCloseTo(0.8);
  });

  it('waits for a call in flight that will settle below its reservation', async () => {
    const day = freshDay();
    const first = await reserveSpend(pool, 0.9, { capUsd: 1, day });
    const second = reserveSpend(pool, 0.9, { capUsd: 1, day, waitMs: 5000 });
    await settleSpend(pool, first, 0.01);
    await expect(second).resolves.toBeTypeOf('string');
  });

  const reply = (args: string, usage: object | undefined): Transport => async () => ({
    status: 200,
    body: JSON.stringify({
      choices: [{ message: { tool_calls: [{ function: { name: 'record_result', arguments: args } }] } }],
      usage,
    }),
  });
  const ask = (day: string, transport: Transport, capUsd = 1) =>
    callModel(pool, {
      task: 'extraction',
      model,
      system: 's',
      user: randomUUID(),
      schema: z.object({ n: z.number() }),
      apiKey: 'k',
      transport,
      spend: { day, capUsd },
    });

  it('refuses the call before it is sent, and records what a sent one cost', async () => {
    const day = freshDay();
    let sent = 0;
    const never: Transport = async () => {
      sent += 1;
      return { status: 200, body: '{}' };
    };
    await expect(ask(day, never, 0.01)).rejects.toThrow(SpendCapError);
    expect(sent).toBe(0);

    await ask(day, reply('{"n":1}', { cost: 0.02 }));
    expect(await spentToday(pool, day)).toBeCloseTo(0.02);
  });

  it('charges for an answer that could not be read', async () => {
    const day = freshDay();
    await expect(
      ask(day, reply('{not json', { prompt_tokens: 7, completion_tokens: 3, cost: 0.03 })),
    ).rejects.toThrow(/not valid JSON/);
    expect(await spentToday(pool, day)).toBeCloseTo(0.03);
    const { rows } = await pool.query(
      `select input_tokens, cost_usd::float8 as cost from research.model_runs
        where model = $1 and status = 'failed' order by created_at desc limit 1`,
      [model],
    );
    expect(rows[0]).toEqual({ input_tokens: 7, cost: 0.03 });
  });

  it('keeps the reservation when the cost is unknown, and frees it when nothing ran', async () => {
    const unknown = freshDay();
    await ask(unknown, reply('{"n":1}', undefined));
    expect(await spentToday(pool, unknown)).toBeGreaterThan(0.1);

    const refused = freshDay();
    await expect(ask(refused, async () => ({ status: 429, body: 'busy' }))).rejects.toThrow(/429/);
    expect(await spentToday(pool, refused)).toBe(0);
  });
});
