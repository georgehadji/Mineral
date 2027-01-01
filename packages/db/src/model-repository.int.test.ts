/**
 * Integration test. Needs a PostgreSQL database with the migrations applied,
 * addressed by DATABASE_URL. Skipped without one, so the default `pnpm test`
 * stays hermetic.
 *
 * This is the phase gate: a replay from cache has to reproduce the output.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ROUTING, type Transport } from '@mineral/ai';
import { createPool, type Pool } from './client.ts';
import { callModel } from './model-repository.ts';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('the model gateway', () => {
  let pool: Pool;
  const run = randomUUID().slice(0, 8);
  /** Pinned so cleanup is exact and no real model id is touched. */
  const model = `test-model-${run}`;
  const schema = z.object({ revenue: z.number(), unit: z.string() });

  let calls = 0;
  const transport: Transport = async () => {
    calls += 1;
    return {
      status: 200,
      body: JSON.stringify({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              tool_calls: [
                {
                  type: 'function',
                  function: {
                    name: 'record_result',
                    arguments: JSON.stringify({ revenue: 253_400_000, unit: 'USD' }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.000105 },
      }),
    };
  };

  const ask = (overrides: Record<string, unknown> = {}) =>
    callModel(pool, {
      task: 'extraction' as const,
      model,
      system: `You read filings. Run ${run}.`,
      user: 'What was revenue in the last fiscal year?',
      schema,
      transport,
      apiKey: 'test-key',
      ...overrides,
    });

  beforeAll(() => {
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`delete from research.model_runs where model = $1`, [model]);
    await pool.query(`delete from research.model_cache where model = $1`, [model]);
    await pool.end();
  });

  it('calls the provider once, stores the response and logs the cost', async () => {
    const before = calls;
    const result = await ask();
    expect(calls).toBe(before + 1);
    expect(result.cached).toBe(false);
    expect(result.value).toEqual({ revenue: 253_400_000, unit: 'USD' });
    // What the provider said it charged, not a number computed here.
    expect(result.costUsd).toBe(0.000105);

    const { rows } = await pool.query(
      `select status, provider, temperature::text, input_tokens, output_tokens,
              cost_usd::text as cost, request_hash, response_hash, error
         from research.model_runs where id = $1`,
      [result.modelRunId],
    );
    expect(rows[0]).toMatchObject({
      status: 'completed',
      provider: 'openrouter',
      // Not sent to the provider any more, so not recorded: see TEMPERATURE.
      temperature: null,
      input_tokens: 10,
      output_tokens: 5,
      cost: '0.00010500',
      request_hash: result.requestHash,
      response_hash: result.responseHash,
      error: null,
    });

    const cache = await pool.query<{ response_body: string; response_hash: string }>(
      `select response_body, response_hash from research.model_cache where request_hash = $1`,
      [result.requestHash],
    );
    expect(cache.rows).toHaveLength(1);
    expect(cache.rows[0]?.response_hash).toBe(result.responseHash);
  });

  it('replays the same request from cache without touching the provider', async () => {
    const first = await ask();
    const before = calls;
    const replay = await ask();

    expect(calls).toBe(before);
    expect(replay.cached).toBe(true);
    expect(replay.value).toEqual(first.value);
    expect(replay.responseHash).toBe(first.responseHash);
    expect(replay.requestHash).toBe(first.requestHash);
    // The call itself cost nothing; its tokens stay recorded so the saving is
    // computable from the log rather than guessed.
    expect(replay.costUsd).toBe(0);
    expect(replay.inputTokens).toBe(first.inputTokens);

    const { rows } = await pool.query<{ status: string; cost: string | null }>(
      `select status, cost_usd::text as cost from research.model_runs where id = $1`,
      [replay.modelRunId],
    );
    expect(rows[0]).toMatchObject({ status: 'cached', cost: '0.00000000' });
  });

  it('replays on a machine with no credentials at all', async () => {
    const saved = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    const refuse: Transport = async () => {
      throw new Error('the provider must not be reached on a replay');
    };
    try {
      const replay = await callModel(pool, {
        task: 'extraction',
        model,
        system: `You read filings. Run ${run}.`,
        user: 'What was revenue in the last fiscal year?',
        schema,
        transport: refuse,
        cacheOnly: true,
      });
      expect(replay.cached).toBe(true);
      expect(replay.value).toEqual({ revenue: 253_400_000, unit: 'USD' });
    } finally {
      if (saved !== undefined) process.env.OPENROUTER_API_KEY = saved;
    }
  });

  it('treats a changed request as a different question', async () => {
    const before = calls;
    const other = await ask({ user: 'What was net income in the last fiscal year?' });
    expect(calls).toBe(before + 1);
    expect(other.cached).toBe(false);
    expect(other.requestHash).not.toBe((await ask()).requestHash);
  });

  it('records no cost when the provider reported none', async () => {
    const silent: Transport = async () => ({
      status: 200,
      body: JSON.stringify({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  function: {
                    name: 'record_result',
                    arguments: JSON.stringify({ revenue: 1, unit: 'USD' }),
                  },
                },
              ],
            },
          },
        ],
      }),
    });
    const result = await ask({ user: `Uncosted question ${run}.`, transport: silent });
    expect(result.costUsd).toBeNull();
    const { rows } = await pool.query<{ cost: string | null }>(
      `select cost_usd::text as cost from research.model_runs where id = $1`,
      [result.modelRunId],
    );
    expect(rows[0]?.cost).toBeNull();
  });

  it('logs a failed call instead of losing it', async () => {
    const failing: Transport = async () => ({ status: 529, body: 'overloaded' });
    await expect(ask({ user: `Doomed question ${run}.`, transport: failing })).rejects.toThrow(/529/);

    const { rows } = await pool.query<{ status: string; error: { message: string } }>(
      `select status, error from research.model_runs
        where model = $1 and status = 'failed' order by created_at desc limit 1`,
      [model],
    );
    expect(rows[0]?.status).toBe('failed');
    expect(rows[0]?.error.message).toMatch(/529/);
  });

  it('refuses to make a live call when only a cached answer is acceptable', async () => {
    await expect(ask({ user: `Never asked before ${run}.`, cacheOnly: true })).rejects.toThrow(/no cached response/);
  });

  it('does not keep an answer its caller refuses, so asking again can succeed', async () => {
    const user = `Refused question ${run}.`;
    const accept = (value: { revenue: number }) => {
      if (value.revenue > 0) throw new Error('revenue is not plausible');
    };
    const before = calls;
    await expect(ask({ user, accept })).rejects.toThrow(/not plausible/);
    // The provider was paid, and the log says so.
    const { rows } = await pool.query<{ status: string; cost: number }>(
      `select status, cost_usd::float8 as cost from research.model_runs
        where model = $1 order by created_at desc limit 1`,
      [model],
    );
    expect(rows[0]).toEqual({ status: 'failed', cost: 0.000105 });

    const second = await ask({ user });
    expect(second.cached).toBe(false);
    expect(calls).toBe(before + 2);
  });

  it('drops a stored answer that no longer passes and asks afresh', async () => {
    const user = `Stored before it was checked ${run}.`;
    await ask({ user });
    const before = calls;
    let seen = 0;
    const accept = () => {
      seen += 1;
      if (seen === 1) throw new Error('refused');
    };
    const result = await ask({ user, accept });
    expect(result.cached).toBe(false);
    expect(calls).toBe(before + 1);
    expect((await ask({ user })).cached).toBe(true);
  });

  describe('fallbacks', () => {
    /** Answers from the model at `position` on; the ones before it fail as told. */
    const scripted = (fail: { status: number; body: string }, position: number) => {
      const asked: string[] = [];
      const send: Transport = async (url, init) => {
        asked.push(JSON.parse(init.body).model);
        return asked.length > position ? transport(url, init) : fail;
      };
      return { asked, send };
    };
    const chain = ROUTING.strong;
    const routed = (user: string, send: Transport) =>
      ask({ task: 'synthesis', model: undefined, user: `${user} ${run}.`, transport: send });

    afterAll(async () => {
      await pool.query(
        `delete from research.model_cache where request_body like $1`,
        [`%Run ${run}.%`],
      );
    });

    it('asks the next model when one is down, and replays its answer for free', async () => {
      const { asked, send } = scripted({ status: 529, body: 'overloaded' }, 1);
      const result = await routed('Down', send);
      expect(asked).toEqual(chain.slice(0, 2));
      expect(result.model).toBe(chain[1]);

      const again = await routed('Down', send);
      expect(again).toMatchObject({ cached: true, model: chain[1], costUsd: 0 });
      expect(asked).toHaveLength(2);
    });

    it('asks the next model when one answers in prose', async () => {
      const prose = JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '253 million' } }] });
      const { asked, send } = scripted({ status: 200, body: prose }, 1);
      expect((await routed('Prose', send)).model).toBe(chain[1]);
      expect(asked).toHaveLength(2);
    });

    it('names every model when none could answer', async () => {
      const { asked, send } = scripted({ status: 503, body: 'down' }, 99);
      await expect(routed('Nobody', send)).rejects.toThrow(
        new RegExp(chain.map((slug) => `${slug}: .*503`).join('.*')),
      );
      expect(asked).toEqual(chain);
    });

    /** One reply for Anthropic's own address; everything else answers normally. */
    const split = (own: { status: number; body: string }) => {
      const asked: string[] = [];
      const send: Transport = async (url, init) => {
        const direct = url.includes('api.anthropic.com');
        asked.push(`${direct ? 'anthropic' : 'openrouter'} ${JSON.parse(init.body).model}`);
        return direct ? own : transport(url, init);
      };
      return { asked, send };
    };
    const both = (user: string, send: Transport) =>
      ask({ task: 'synthesis', model: undefined, user: `${user} ${run}.`, transport: send, anthropicApiKey: 'own' });

    it('uses anthropic directly and leaves openrouter alone when that works', async () => {
      const { asked, send } = split({
        status: 200,
        body: JSON.stringify({
          content: [{ type: 'tool_use', name: 'record_result', input: { revenue: 5, unit: 'USD' } }],
          stop_reason: 'tool_use',
          usage: { input_tokens: 1000, output_tokens: 100 },
        }),
      });
      const result = await both('Direct', send);
      expect(result).toMatchObject({ provider: 'anthropic', model: chain[0], value: { revenue: 5 } });
      expect(result.costUsd).toBeCloseTo(0.006);
      expect(asked).toEqual(['anthropic claude-opus-5-6']);
      // The stored answer needs no key to replay.
      expect((await routed('Direct', send)).cached).toBe(true);
    });

    it.each([
      ['its key is refused', { status: 401, body: 'invalid x-api-key' }],
      ['it is overloaded', { status: 529, body: 'overloaded' }],
    ])('asks openrouter for the same model when %s', async (why, own) => {
      const { asked, send } = split(own);
      const result = await both(why, send);
      expect(result).toMatchObject({ provider: 'openrouter', model: chain[0] });
      expect(asked).toEqual(['anthropic claude-opus-5-6', `openrouter ${chain[0]}`]);
    });

    it('does not pay for the same bad answer twice', async () => {
      const { asked, send } = split({ status: 200, body: JSON.stringify({ content: [], stop_reason: 'end_turn' }) });
      await expect(both('Bad answer', send)).resolves.toMatchObject({ model: chain[2] });
      expect(asked).toEqual(['anthropic claude-opus-5-6', 'anthropic claude-opus-5', `openrouter ${chain[2]}`]);
    });

    it('stops at once when the account itself is refused', async () => {
      const { asked, send } = scripted({ status: 402, body: 'no credit' }, 99);
      await expect(routed('Broke', send)).rejects.toThrow(/402/);
      expect(asked).toHaveLength(1);
    });
  });
});
