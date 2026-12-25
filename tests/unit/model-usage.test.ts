import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { summarizeUsage, siteOf, type UsageRead } from '@/lib/admin/model-usage';
import { measured, usage } from '@/lib/ingestion/meter-extraction';
import type { Attempt } from '@/lib/ingestion/response-budget';
import { UsageReport } from '@/app/admin/crawls/usage/usage-report';
import { modelPrice } from '@kontourai/directory';
import { formatCost, readCost } from '@/lib/admin/model-prices';
import { createAnthropicRuntime } from '@kontourai/relay/anthropic';

const now = new Date('2026-12-17T20:00:00Z');
const read = (fields: Partial<UsageRead> = {}): UsageRead => ({
  run: 'run-1', started: '2026-12-17T16:00:00.000Z', campId: 'camp-1', name: 'Harvest Week',
  url: 'https://www.riverside.example/camps', status: 'ok', limit: 4096, calls: 1, cutoffs: 0, output: 1500, input: null, ...fields,
});

it('totals reads by day, crawl and provider site, and projects the month from the days so far', () => {
  const summary = summarizeUsage([
    read(),
    read({ campId: 'camp-2', output: 2000, calls: 2, cutoffs: 1, status: 'error', input: 9000 }),
    read({ run: 'run-0', started: '2026-12-16T04:00:00.000Z', campId: 'camp-3', url: 'https://other.example/x', output: 500, status: 'review_preserved' }),
    // 30 November in Denver: outside this month, inside the 30 days.
    read({ run: 'run-old', started: '2026-12-01T05:00:00.000Z', output: 1000 }),
  ], now);
  // These reads name no model, so none has a price: no dollars.
  expect(summary.total).toEqual({ reads: 4, calls: 5, output: 5000, input: 9000, inputReads: 1, cutReads: 1, failedReads: 2, cost: 0, priced: 0 });
  expect(summary.usual).toBe(1000);
  expect(summary.days.map((d) => [d.day, d.reads, d.output])).toEqual([['2026-12-17', 2, 3500], ['2026-12-15', 1, 500], ['2026-11-30', 1, 1000]]);
  expect(summary.runs.map((r) => [r.run, r.output])).toEqual([['run-1', 3500], ['run-0', 500], ['run-old', 1000]]);
  expect(summary.sites.map((s) => [s.site, s.reads, s.perRead, s.failedReads])).toEqual([['riverside.example', 3, 1500, 1], ['other.example', 1, 500, 1]]);
  // 4,000 answer tokens over Dec 15 to 17, the three measured days, with 14 days left in the month.
  expect(summary.month).toMatchObject({ label: '2026-12', reads: 3, output: 4000, measuredDays: 3, projectedOutput: Math.round(4000 + (4000 / 3) * 14) });
  // Nothing measured this month: no projection.
  expect(summarizeUsage([read({ started: '2026-11-20T18:00:00.000Z' })], now).month).toMatchObject({ output: 0, measuredDays: 0, projectedOutput: 0 });
  expect(siteOf('not a url')).toBe('unknown');
});

it('sets each listing\'s tokens against the reads that worked', () => {
  const summary = summarizeUsage([
    read({ output: 3000 }),
    read({ run: 'run-0', output: 5000, status: 'error' }),
    read({ campId: 'camp-2', name: 'Stuck Listing', url: 'https://other.example/x', output: 9000, status: 'error' }),
  ], now);
  expect(summary.listings.map((l) => [l.campId, l.site, l.reads, l.worked, l.output, l.perUseful])).toEqual([
    ['camp-2', 'other.example', 1, 0, 9000, null],
    // The failed read's 5,000 tokens bought nothing, so the one useful read cost 8,000.
    ['camp-1', 'riverside.example', 2, 1, 8000, 8000],
  ]);
  const html = renderToStaticMarkup(createElement(UsageReport, { usage: summary }));
  expect(html).toContain('Usage by listing');
  expect(html).toContain('None worked');
  expect(html).toContain('1 of 2');
  expect(html).toContain('href="/admin/crawls/refresh?view=batch"');
});

it('flags a read only when it used three times the typical answer and at least 4,000 tokens', () => {
  const typical = Array.from({ length: 5 }, (_, i) => read({ campId: 'c' + i, output: 1500 }));
  const big = read({ campId: 'big', name: 'Long Listing', output: 4600, cutoffs: 2, calls: 3 });
  expect(summarizeUsage([...typical, big, read({ campId: 'mid', output: 3900 })], now).unusual.map((r) => r.campId)).toEqual(['big']);
  // Three times a small typical read is still an ordinary amount.
  const small = Array.from({ length: 5 }, (_, i) => read({ campId: 's' + i, output: 400 }));
  expect(summarizeUsage([...small, read({ campId: 'x', output: 1300 })], now).unusual).toEqual([]);
});

it('renders the report, saying plainly when input tokens are only partly recorded', () => {
  const html = renderToStaticMarkup(createElement(UsageReport, {
    usage: summarizeUsage([read(), read({ campId: 'big', name: 'Long Listing', output: 6000, cutoffs: 1, calls: 2, input: 9000 })], now),
  }));
  expect(html).toContain('Answer tokens, 30 days');
  expect(html).toContain('7,500');
  expect(html).toContain('1 of 2 hit their answer limit');
  expect(html).toContain('by month end at the pace of the last 1 day');
  expect(html).toContain('Input tokens (the page text sent to the model) are recorded from recent reads onward.');
  expect(html).toContain('9,000 (1 of 2 reads)');
  expect(html).toContain('href="/admin/camps/big"');
  expect(html).toContain('Long Listing');
  expect(html).toContain('riverside.example');
  expect(renderToStaticMarkup(createElement(UsageReport, { usage: summarizeUsage([], now) }))).toContain('No measured model calls in the last 30 days.');
});

it('records the input tokens a provider reports with each call', async () => {
  const runtime = measured({
    id: 'test',
    capabilities: () => ({ structuredTools: true, streaming: false, abort: true, usage: true }),
    async invoke(request) {
      return { provider: 'fake', model: 'test', outputText: '', toolCalls: [], latencyMs: 1, stopReason: 'end_turn',
        usage: request.metadata?.bare ? { outputTokens: 10 } : { inputTokens: 3000, outputTokens: 320 } };
    },
  });
  const stats = { model: 'test', limit: 4096, focused: false, mode: 'auto' as const, calls: 0, cutoffs: 0, reported: 0, tokens: 0, peak: 0, errors: 0 };
  await usage.run(stats, async () => {
    await runtime.invoke({ messages: [] });
    await runtime.invoke({ messages: [] });
    await runtime.invoke({ messages: [], metadata: { bare: 'yes' } });
  });
  expect(stats).toMatchObject({ calls: 3, tokens: 650, input: 6000 });
});

it('prices a read from its input, cached and answer tokens at the model\'s list price', () => {
  expect(modelPrice('GLM-5.2')).toEqual({ input: 1.4, cacheRead: 0.26, output: 4.4 });
  // 2,000 answer tokens at $4.40, 1,000 input at $1.40 and 5,000 cached at $0.26, per million.
  expect(readCost({ model: 'glm-5.2', output: 2000, input: 1000, cached: 5000 })).toBeCloseTo(0.0088 + 0.0014 + 0.0013);
  // A cache write is billed as ordinary input. A count that was not recorded adds nothing.
  expect(readCost({ model: 'glm-5.2', output: 0, cacheWrites: 1000 })).toBeCloseTo(0.0014);
  expect(readCost({ model: 'glm-5.2', output: 2000, input: null })).toBeCloseTo(0.0088);
  // No price on file: no dollar figure, rather than a guess.
  expect(readCost({ model: 'some-new-model', output: 2000, input: 1000 })).toBeNull();
  expect(readCost({ output: 2000 })).toBeNull();
  expect([0, 0.0162, 0.42, 0.999, 12.4].map(formatCost)).toEqual(['$0', '1.6¢', '42¢', '$1.00', '$12.40']);
});

it('totals spend in dollars, sets it against the reads that worked, and says what the figure leaves out', () => {
  const priced = (fields: Partial<UsageRead> = {}) => read({ model: 'glm-5.2', output: 2000, input: 1000, ...fields });
  const summary = summarizeUsage([
    priced(),
    priced({ run: 'run-0', status: 'error' }),
    priced({ campId: 'camp-2', name: 'Stuck Listing', url: 'https://other.example/x', status: 'error', output: 4000 }),
    read({ campId: 'camp-3', model: 'some-new-model' }),
  ], now);
  const one = 0.0088 + 0.0014;
  expect(summary.total).toMatchObject({ reads: 4, priced: 3 });
  expect(summary.total.cost).toBeCloseTo(2 * one + 0.0176 + 0.0014);
  expect(summary.usualCost).toBeCloseTo(one);
  expect(summary.cachedReads).toBe(0);
  const listing = (id: string) => summary.listings.find((l) => l.campId === id)!;
  // The failed read bought nothing, so the one that worked cost both.
  expect(listing('camp-1').costPerUseful).toBeCloseTo(2 * one);
  expect(listing('camp-2').costPerUseful).toBeNull();
  expect(listing('camp-3')).toMatchObject({ priced: 0, costPerUseful: null, perUseful: 1500 });
  // One measured day, 14 left in the month.
  expect(summary.month.projectedCost).toBeCloseTo(summary.month.cost * 15);
  const html = renderToStaticMarkup(createElement(UsageReport, { usage: summary }));
  expect(html).toContain('Spend, 30 days');
  expect(html).toContain('3 of 4 reads have a price on file');
  expect(html).toContain('2.0¢');             // camp-1, per useful read
  expect(html).toContain('1,500 tokens');     // camp-3, no price on file
  expect(html).toContain('They are not recorded yet, so the true figure is higher than shown.');
  // Once every read reports its cached input, the caveat goes.
  const full = renderToStaticMarkup(createElement(UsageReport, { usage: summarizeUsage([priced({ cached: 5000 })], now) }));
  expect(full).toContain('Spend, 30 days');
  expect(full).not.toContain('not recorded yet');
  // No read has a price: tokens only.
  expect(renderToStaticMarkup(createElement(UsageReport, { usage: summarizeUsage([read()], now) }))).toContain('No price is on file');
});

it('records the cached input a provider reports apart from the rest', async () => {
  const runtime = measured({
    id: 'test',
    capabilities: () => ({ structuredTools: true, streaming: false, abort: true, usage: true }),
    async invoke() {
      return { provider: 'fake', model: 'test', outputText: '', toolCalls: [], latencyMs: 1, stopReason: 'end_turn',
        usage: { inputTokens: 900, outputTokens: 320, cacheReadTokens: 5200, cacheWriteTokens: 40 } };
    },
  });
  const stats = { model: 'test', limit: 4096, focused: false, mode: 'auto' as const, calls: 0, cutoffs: 0, reported: 0, tokens: 0, peak: 0, errors: 0 };
  await usage.run(stats, async () => {
    await runtime.invoke({ messages: [] });
    await runtime.invoke({ messages: [] });
  });
  expect(stats).toMatchObject({ calls: 2, tokens: 640, input: 1800, cached: 10400, cacheWrites: 80 });
});

it('records cached input from the API runtime the crawler uses, so a read is priced in full', async () => {
  // The provider counts cached input apart from input_tokens. Relay 0.9.2 passes that count on.
  const client = { async create() {
    return { model: 'glm-5.2', stop_reason: 'end_turn', content: [{ type: 'text' as const, text: 'ok' }],
      usage: { input_tokens: 900, output_tokens: 320, cache_read_input_tokens: 5200 } };
  } };
  const runtime = measured(createAnthropicRuntime({ client, model: 'glm-5.2' }));
  const stats: Attempt = { model: 'glm-5.2', limit: 4096, focused: false, mode: 'auto', calls: 0, cutoffs: 0, reported: 0, tokens: 0, peak: 0, errors: 0 };
  await usage.run(stats, async () => {
    await runtime.invoke({ messages: [{ role: 'user', content: 'x' }] });
    await runtime.invoke({ messages: [{ role: 'user', content: 'x' }] });
  });
  expect(stats).toMatchObject({ calls: 2, tokens: 640, input: 1800, cached: 10400 });
  expect(stats.cacheWrites).toBeUndefined();
  // 640 answer tokens at $4.40, 1,800 input at $1.40 and 10,400 cached at $0.26, per million.
  expect(readCost({ ...stats, output: stats.tokens })).toBeCloseTo(0.002816 + 0.00252 + 0.002704);
});
