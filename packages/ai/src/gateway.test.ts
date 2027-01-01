import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  maxCostUsd,
  canSend,
  modelsFor,
  usageFor,
  type ModelRequest,
  parseCall,
  prepareCalls,
  sendCall,
  NoProviderError,
  ROUTING,
  TASK_TIERS,
  type Transport,
} from './gateway.ts';

/** The first call that goes through OpenRouter, whose replies these tests imitate. */
const prepareCall = <T>(r: ModelRequest<T>) => prepareCalls(r).find((c) => c.provider === 'openrouter')!;

const schema = z.object({ revenue: z.number(), unit: z.string() });

const request = {
  task: 'extraction' as const,
  system: 'You read filings.',
  user: 'What was revenue?',
  schema,
};

const reply = (value: unknown) =>
  JSON.stringify({
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          tool_calls: [
            { type: 'function', function: { name: 'record_result', arguments: JSON.stringify(value) } },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.000105 },
  });

describe('routing', () => {
  it('sends mechanical reading to the cheap tier and judgement to the strong one', () => {
    expect(TASK_TIERS.extraction).toBe('cheap');
    expect(TASK_TIERS.classification).toBe('cheap');
    expect(TASK_TIERS.synthesis).toBe('strong');
    expect(TASK_TIERS.verification).toBe('reviewer');
    expect(TASK_TIERS.translation).toBe('translator');
    expect(modelsFor('extraction')).toBe(ROUTING.cheap);
    expect(modelsFor('verification')).toEqual(['anthropic/claude-sonnet-5.6']);
    // OpenRouter slugs, namespaced by upstream provider.
    expect(ROUTING.cheap[0]).toBe('anthropic/claude-haiku-5.5');
    expect(ROUTING.strong[0]).toBe('anthropic/claude-opus-5.6');
  });

  it('lets a re-run pin the model the original used', () => {
    expect(prepareCall({ ...request, model: 'some-older-model' }).model).toBe('some-older-model');
    expect(prepareCalls({ ...request, model: 'some-older-model' })).toHaveLength(1);
  });

  it('puts the question to each model in the form that model accepts', () => {
    const calls = prepareCalls({ ...request, task: 'synthesis' }).filter((c) => c.provider === 'openrouter');
    expect(calls.map((c) => c.model)).toEqual(ROUTING.strong);
    expect(new Set(calls.map((c) => c.requestHash)).size).toBe(calls.length);
    // Opus 5.6 answers a forced tool call with a 400.
    expect(calls.map((c) => JSON.parse(c.body).tool_choice === 'auto')).toEqual([true, false, false]);
  });

  it('reserves the dearest listed price for a model it does not know', () => {
    const unknown = maxCostUsd(prepareCall({ ...request, model: 'x' }));
    for (const call of [...prepareCalls(request), ...prepareCalls({ ...request, task: 'synthesis' })]) {
      expect(maxCostUsd({ ...call, body: 'x' })).toBeLessThanOrEqual(unknown);
    }
  });
});

describe('the request hash', () => {
  it('is stable for the same call', () => {
    expect(prepareCall(request).requestHash).toBe(prepareCall(request).requestHash);
  });

  it('changes when anything that can change the answer changes', () => {
    const base = prepareCall(request).requestHash;
    expect(prepareCall({ ...request, user: 'What was net income?' }).requestHash).not.toBe(base);
    expect(prepareCall({ ...request, system: 'You read transcripts.' }).requestHash).not.toBe(base);
    expect(prepareCall({ ...request, task: 'synthesis' }).requestHash).not.toBe(base);
    expect(prepareCall({ ...request, maxTokens: 99 }).requestHash).not.toBe(base);
    expect(prepareCall({ ...request, schema: z.object({ revenue: z.number() }) }).requestHash).not.toBe(base);
  });

  it('does not send temperature, because the routed models reject it', () => {
    // It was 0 for determinism. The models deprecated the parameter and answer
    // a request carrying it with a 400, so the knob is gone rather than moved.
    expect(prepareCall(request).temperature).toBeNull();
    expect(JSON.parse(prepareCall(request).body)).not.toHaveProperty('temperature');
  });
});

describe('parsing', () => {
  it('returns the validated object and the hash of the exact bytes', () => {
    const call = prepareCall(request);
    const body = reply({ revenue: 253400000, unit: 'USD' });
    const outcome = parseCall(call, body);
    expect(outcome.value).toEqual({ revenue: 253400000, unit: 'USD' });
    expect(outcome.responseHash).toHaveLength(64);
    // Cost is what the provider charged, not what a price table estimated.
    expect(outcome.costUsd).toBe(0.000105);
    expect(parseCall(call, body).responseHash).toBe(outcome.responseHash);
  });

  it('refuses an answer that does not match the schema it asked for', () => {
    expect(() => parseCall(prepareCall(request), reply({ revenue: 'a lot' }))).toThrow();
  });
});

describe('sending', () => {
  it('posts the prepared bytes through the transport', async () => {
    const seen: { url: string; body: string }[] = [];
    const transport: Transport = async (url, init) => {
      seen.push({ url, body: init.body });
      return { status: 200, body: reply({ revenue: 1, unit: 'USD' }) };
    };
    const call = prepareCall(request);
    const sent = await sendCall(call, { transport, apiKey: 'test-key' });
    expect(seen[0]?.body).toBe(call.body);
    expect(sent.body).toContain('tool_calls');
  });

  it('refuses a live call with no api key', async () => {
    const transport: Transport = async () => {
      throw new Error('the transport should never have been reached');
    };
    const saved = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    try {
      await expect(sendCall(prepareCall(request), { transport })).rejects.toThrow(/OPENROUTER_API_KEY/);
    } finally {
      if (saved !== undefined) process.env.OPENROUTER_API_KEY = saved;
    }
  });

  it('reports a provider failure rather than parsing the error page', async () => {
    const transport: Transport = async () => ({ status: 529, body: 'overloaded' });
    await expect(sendCall(prepareCall(request), { transport, apiKey: 'k' })).rejects.toThrow(/529/);
  });

  it('tells a refused account apart from a model that is down', async () => {
    const answer = (status: number): Transport => async () => ({ status, body: 'no' });
    for (const status of [401, 402]) {
      await expect(sendCall(prepareCall(request), { transport: answer(status), apiKey: 'k' })).rejects.toThrow(NoProviderError);
    }
    await expect(sendCall(prepareCall(request), { transport: answer(404), apiKey: 'k' })).rejects.not.toThrow(NoProviderError);
  });
});

describe('anthropic directly', () => {
  const [direct, viaOpenRouter] = prepareCalls({ ...request, task: 'synthesis' });
  const answer = (over: object = {}) =>
    JSON.stringify({
      content: [
        { type: 'thinking', thinking: '' },
        { type: 'tool_use', name: 'record_result', input: { revenue: 1, unit: 'USD' } },
      ],
      stop_reason: 'tool_use',
      usage: { input_tokens: 1000, output_tokens: 100 },
      ...over,
    });

  it('comes before openrouter for its own models, and never for the others', () => {
    for (const task of ['extraction', 'synthesis'] as const) {
      expect(prepareCalls({ ...request, task }).map((c) => `${c.provider} ${c.model}`)).toEqual(
        ROUTING[TASK_TIERS[task]].flatMap((model) =>
          model.startsWith('anthropic/') ? [`anthropic ${model}`, `openrouter ${model}`] : [`openrouter ${model}`],
        ),
      );
    }
    expect(direct.requestHash).not.toBe(viaOpenRouter!.requestHash);
  });

  it('is asked only when its own key is there', () => {
    expect(canSend(direct, { apiKey: 'k' })).toBe(false);
    expect(canSend(direct, { anthropicApiKey: 'k' })).toBe(true);
    expect(canSend(viaOpenRouter!, { apiKey: 'k', anthropicApiKey: '' })).toBe(true);
  });

  it('sends its own key to its own address, in the shape it expects', async () => {
    const seen: Parameters<Transport>[] = [];
    const transport: Transport = async (...args) => {
      seen.push(args);
      return { status: 200, body: answer() };
    };
    await sendCall(direct, { transport, apiKey: 'router-key', anthropicApiKey: 'own-key' });
    const [url, init] = seen[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.headers['x-api-key']).toBe('own-key');
    expect(JSON.stringify(init)).not.toContain('router-key');
    expect(JSON.parse(init.body)).toMatchObject({
      model: 'claude-opus-5-6',
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: request.user }],
      tools: [{ name: 'record_result', input_schema: { type: 'object' } }],
    });
    const [cheap] = prepareCalls(request);
    expect(JSON.parse(cheap.body).tool_choice).toEqual({ type: 'tool', name: 'record_result' });
  });

  it('works the cost out from the tokens, because anthropic reports no dollars', () => {
    expect(parseCall(direct, answer())).toMatchObject({ value: { revenue: 1, unit: 'USD' }, inputTokens: 1000 });
    expect(parseCall(direct, answer()).costUsd).toBeCloseTo(0.006);
    const pinned = answer({ usage: { input_tokens: 1000, output_tokens: 100, inference_geo: 'us' } });
    expect(usageFor(direct, pinned).costUsd).toBeCloseTo(0.0066);
    const [haiku] = prepareCalls(request);
    const long = answer({ usage: { input_tokens: 200_000, output_tokens: 0 } });
    expect(usageFor(haiku, long).costUsd).toBeCloseTo(0.1);
    expect(usageFor(direct, 'not json').costUsd).toBeNull();
  });

  it('refuses arguments from a call that was cut off or declined', () => {
    expect(() => parseCall(direct, answer({ stop_reason: 'max_tokens' }))).toThrow(/token limit/);
    expect(() => parseCall(direct, answer({ stop_reason: 'refusal', content: [] }))).toThrow(/refusal/);
  });

  it('knows an empty account from a bad request', async () => {
    const send = (status: number, body: string) =>
      sendCall(direct, { transport: async () => ({ status, body }), anthropicApiKey: 'k' });
    await expect(send(400, 'Your credit balance is too low')).rejects.toThrow(NoProviderError);
    await expect(send(400, 'max_tokens: too large')).rejects.not.toThrow(NoProviderError);
  });
});
