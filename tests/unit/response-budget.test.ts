import { expect, it } from 'vitest';
import { budgetSuggestions, responseLimit, summarizeBudgets, type Attempt } from '@/lib/ingestion/response-budget';
import { measured, usage } from '@/lib/ingestion/meter-extraction';

const sample = (fields: Partial<Attempt> = {}) => ({
  url: 'one',
  budget: {
    model: 'glm-5.2',
    mode: 'learn' as const,
    focused: false,
    limit: 2048,
    calls: 1,
    cutoffs: 0,
    errors: 0,
    reported: 1,
    tokens: 500,
    peak: 500,
    ...fields,
  },
});

it('uses real cutoffs on the same URL, model and schema only, with a bounded step', () => {
  const read = [sample({ cutoffs: 1 })];
  // An older read cut off at 2,048 moves one step, to 4,096, not past it.
  expect(responseLimit(read, 'one', 'glm-5.2', false)).toBe(4096);
  expect(responseLimit([sample({ limit: 4096, cutoffs: 1 })], 'one', 'glm-5.2', false)).toBe(8192);
  // A page, model or schema with no history of its own starts with the most room.
  expect(responseLimit([], 'one', 'glm-5.2', false)).toBe(16384);
  expect(responseLimit(read, 'other', 'glm-5.2', false)).toBe(16384);
  expect(responseLimit(read, 'one', 'glm-5.4', false)).toBe(16384);
  expect(responseLimit([sample({ limit: 8192, cutoffs: 1 })], 'one', 'glm-5.2', false)).toBe(16384);
  expect(responseLimit([sample({ limit: 16384, cutoffs: 1 })], 'one', 'glm-5.2', false)).toBe(16384);
  // A page that needed the largest limit keeps it until three reads show it needs less.
  expect(responseLimit([sample({ limit: 16384, peak: 7900 })], 'one', 'glm-5.2', false)).toBe(16384);
  // A focused retry's cut-off says nothing about the full read, and the other way round.
  expect(responseLimit([sample({ limit: 4096, focused: true, cutoffs: 1 })], 'one', 'glm-5.2', false)).toBe(16384);
  expect(responseLimit([sample({ limit: 4096, focused: true, cutoffs: 1 })], 'one', 'glm-5.2', true)).toBe(8192);
  expect(responseLimit([], 'one', 'glm-5.4', true)).toBe(16384);
  // A page that starts with the most room steps down only after three reads that used little.
  const roomy = sample({ limit: 16384, peak: 2300 });
  expect(responseLimit([roomy, roomy], 'one', 'glm-5.2', false)).toBe(16384);
  expect(responseLimit([roomy, roomy, roomy], 'one', 'glm-5.2', false)).toBe(8192);
});
it('requires three low peaks with complete reporting before stepping down', () => {
  const low = sample({ limit: 8192 });
  const limit = (changes: Partial<Attempt>) =>
    responseLimit([sample({ limit: 8192, ...changes }), low, low], 'one', 'glm-5.2', false);
  expect(limit({})).toBe(4096);
  // 4,096 is the floor: low use there never steps below it.
  const floor = sample({ limit: 4096 });
  expect(responseLimit([floor, floor, floor], 'one', 'glm-5.2', false)).toBe(4096);
  expect(limit({ reported: 0 })).toBe(8192);
  expect(limit({ errors: 1, reported: 0 })).toBe(8192);
  expect(limit({ peak: 4000 })).toBe(8192);
  expect(summarizeBudgets([low, sample({ limit: 8192, peak: 2200, tokens: 3100 })])).toMatchObject([
    { calls: 2, peak: 2200, tokens: 3600 },
  ]);
});
it('isolates concurrent model calls, records usage on cutoffs and counts missing responses separately', async () => {
  const runtime = measured({
    id: 'test',
    capabilities: () => ({ structuredTools: true, streaming: false, abort: true, usage: true }),
    async invoke(request) {
      if (request.metadata?.fail) throw new Error('unavailable');
      await Promise.resolve();
      return {
        provider: 'fake',
        model: 'test',
        outputText: '',
        toolCalls: [],
        latencyMs: 1,
        usage: { outputTokens: 320, totalTokens: 500 },
        stopReason: 'max_tokens',
      };
    },
  });
  const attempt = () => sample({ calls: 0, reported: 0, tokens: 0, peak: 0 }).budget;
  const a = attempt(),
    b = attempt();
  await Promise.allSettled([
    usage.run(a, () => runtime.invoke({ messages: [] })),
    usage.run(b, () => runtime.invoke({ messages: [], metadata: { fail: 'yes' } })),
  ]);
  expect(a).toMatchObject({ calls: 1, cutoffs: 1, reported: 1, tokens: 320, peak: 320, errors: 0 });
  expect(b).toMatchObject({ calls: 1, cutoffs: 0, reported: 0, tokens: 0, errors: 1 });
});

it('switching to automatic uses measured demand instead of inheriting a manual ceiling', () => {
  for (const mode of ['environment', 'fixed'] as const) {
    const read = sample({ mode, limit: 16384 });
    expect(responseLimit([read], 'one', 'glm-5.2', false)).toBe(4096);
    expect(responseLimit([sample({ mode, limit: 16384, peak: 3000 })], 'one', 'glm-5.2', false)).toBe(4096);
    expect(responseLimit([sample({ mode, limit: 16384, peak: 5000 })], 'one', 'glm-5.2', false)).toBe(8192);
  }
});
it('counts only the latest recommendation per page and profile', () => {
  const limited = sample({ cutoffs: 1 });
  expect(budgetSuggestions([limited, limited, { ...limited, url: 'two' }])).toEqual([
    { model: 'glm-5.2', focused: false, from: 2048, to: 4096, pages: 2 },
  ]);
  // A complete read at the starting limit needs no change. One recorded at the old 2,048 start does.
  expect(budgetSuggestions([sample({ limit: 4096 }), limited])).toEqual([]);
  expect(budgetSuggestions([sample(), limited])).toEqual([{ model: 'glm-5.2', focused: false, from: 2048, to: 4096, pages: 1 }]);
});
it('starts a page in parts when its last read was in parts or ran out of time', async () => {
  const { partsFor, smallerPartSize } = await import('@/lib/ingestion/response-budget');
  // History is newest first: only the last read of the page counts.
  expect(partsFor([sample({ partSize: smallerPartSize })], 'one', 'glm-5.2', false)).toBe(smallerPartSize);
  expect(partsFor([sample({ timedOut: true })], 'one', 'glm-5.2', false)).toBe(smallerPartSize);
  expect(partsFor([sample(), sample({ timedOut: true })], 'one', 'glm-5.2', false)).toBeUndefined();
  // Another page, model or schema, or a read that made no call, says nothing.
  expect(partsFor([sample({ timedOut: true })], 'other', 'glm-5.2', false)).toBeUndefined();
  expect(partsFor([sample({ timedOut: true })], 'one', 'glm-5.4', false)).toBeUndefined();
  expect(partsFor([sample({ timedOut: true })], 'one', 'glm-5.2', true)).toBeUndefined();
  expect(partsFor([sample({ timedOut: true, calls: 0 }), sample()], 'one', 'glm-5.2', false)).toBeUndefined();
  expect(partsFor([], 'one', 'glm-5.2', false)).toBeUndefined();
});
