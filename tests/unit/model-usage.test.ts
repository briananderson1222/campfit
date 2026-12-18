import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { summarizeUsage, siteOf, type UsageRead } from '@/lib/admin/model-usage';
import { measured, usage } from '@/lib/ingestion/meter-extraction';
import { UsageReport } from '@/app/admin/crawls/usage/usage-report';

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
  expect(summary.total).toEqual({ reads: 4, calls: 5, output: 5000, input: 9000, inputReads: 1, cutReads: 1, failedReads: 2 });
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
