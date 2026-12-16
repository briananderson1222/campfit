import { describe, expect, it, vi } from 'vitest';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import {
  browserFallback,
  readPlan,
  readSource,
  recoveryReads,
  reprobeAge,
  staticOutcome,
  type WatchRead,
} from '@/lib/ingestion/read-methods';
import { dateReader } from '@/lib/ingestion/date-discovery';

vi.mock('@kontourai/traverse/fetch', async (importOriginal) => {
  const api = await importOriginal<typeof import('@kontourai/traverse/fetch')>();
  return {
    ...api,
    fetchSource: (config: Parameters<typeof api.fetchSource>[0], options: Parameters<typeof api.fetchSource>[1]) =>
      api.fetchSource(config, { ...options, sleep: async () => {} }),
  };
});
const request = vi.hoisted(() => vi.fn());
vi.mock('@/lib/security/egress-url-policy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/security/egress-url-policy')>()),
  createGuardedFetch: () => request,
}));

const root = 'https://camp.example/summer';
const now = Date.parse('2026-12-16T18:00:00Z');
const days = (n: number) => new Date(now - n * 86400000).toISOString();
const source = readSource(root, false);
const shell = (at: string): WatchRead => ({
  at,
  source,
  reads: [
    { method: 'static', outcome: 'partial' },
    { method: 'browser', outcome: 'complete' },
  ],
});
const plan = (history: WatchRead[], requiresRender = false, at = now) =>
  readPlan({ root, requiresRender, history, now: at });

describe('read method preference', () => {
  it('keeps the ordinary order until repeated complete browser reads accumulate', () => {
    expect(plan([])).toEqual({ order: ['static', 'browser'], status: 'insufficient' });
    expect(plan([shell(days(10))])).toEqual({ order: ['static', 'browser'], status: 'insufficient' });
    expect(plan([shell(days(10)), shell(days(3))])).toEqual({ order: ['browser', 'static'], status: 'preferred' });
  });

  it('never prefers evidence that is old, legacy, failed or from another source', () => {
    expect(plan([shell(days(120)), shell(days(100))]).order[0]).toBe('static');
    // Older rows without a method record cannot say how the page was read.
    expect(recoveryReads([{ at: days(3), reads: undefined }, { at: days(2), source, reads: 'x' }])).toEqual([]);
    const failed: WatchRead = { at: days(1), source, reads: [{ method: 'browser', outcome: 'failed' }] };
    expect(plan([shell(days(10)), shell(days(3)), failed]).order[0]).toBe('static');
  });

  it('restarts on a changed page or a staff browser requirement', () => {
    const moved = { ...shell(days(2)), source: readSource('https://camp.example/new', false) };
    expect(plan([shell(days(10)), shell(days(3)), moved])).toMatchObject({ order: ['static', 'browser'], status: 'reset' });
    const required = { ...shell(days(2)), source: readSource(root, true) };
    expect(plan([shell(days(10)), shell(days(3)), required]).order[0]).toBe('static');
    // Returning to the old page does not revive its evidence.
    expect(plan([shell(days(10)), moved, shell(days(1))]).order[0]).toBe('static');
  });

  it('keeps a required browser regardless of history', () => {
    const ordinary: WatchRead = { at: days(1), source, reads: [{ method: 'static', outcome: 'complete' }] };
    expect(plan([ordinary, ordinary], true)).toEqual({ order: ['browser'], status: 'required' });
  });

  it('tries the ordinary request again once the last shell is old or the page served plain HTML', () => {
    const direct = (at: string): WatchRead => ({ at, source, reads: [{ method: 'browser', outcome: 'complete' }] });
    const old = days(reprobeAge / 86400000 + 1);
    expect(plan([shell(days(40)), shell(old), direct(days(5)), direct(days(1))])).toEqual({
      order: ['static', 'browser'],
      status: 'reprobe',
    });
    const plain: WatchRead = { at: days(1), source, reads: [{ method: 'static', outcome: 'complete' }] };
    expect(plan([shell(days(10)), shell(days(5)), direct(days(3)), plain]).order[0]).toBe('static');
  });

  it('records method outcomes without guessing', () => {
    expect(staticOutcome({ ref: 'r' }, true)).toEqual([{ method: 'static', outcome: 'complete' }]);
    expect(staticOutcome({ ref: 'r', rendered: true }, true)).toEqual([
      { method: 'static', outcome: 'partial' },
      { method: 'browser', outcome: 'complete' },
    ]);
    expect(staticOutcome({ error: 'browser' }, false)).toEqual([{ method: 'static', outcome: 'partial' }]);
    expect(staticOutcome({ error: 'restricted' }, true)).toEqual([{ method: 'static', outcome: 'failed' }]);
    for (const error of ['robots-blocked', 'restricted', 'missing', 'redirect', 'policy', 'dns', 'rate-limit'])
      expect(browserFallback(error)).toBe(false);
    expect(browserFallback('adapter-error')).toBe(true);
  });
});

describe('date reader order', () => {
  const html =
    '<html><body><main>River camp. ' + 'Public program details. '.repeat(40) + '</main></body></html>';
  const subject = { name: 'River', city: 'Denver', address: '1 Main' };
  async function run(
    order: ('static' | 'browser')[] | undefined,
    opts: { render?: 'ok' | 'fail' | 'none'; robots?: 'deny'; requiresRender?: boolean } = {},
  ) {
    const seen: string[] = [];
    request.mockImplementation(async (url: string) => {
      if (url.endsWith('/robots.txt'))
        return new Response(opts.robots ? 'User-agent: *\nDisallow: /' : 'User-agent: *\nAllow: /');
      seen.push(url);
      return new Response(html, { headers: { 'content-type': 'text/html' } });
    });
    const rendered: string[] = [];
    const renderImpl =
      opts.render === 'none'
        ? undefined
        : async (url: string) => {
            rendered.push(url);
            if (opts.render === 'fail') throw new Error('browser crashed');
            return { html, finalUrl: url, status: 200 };
          };
    try {
      const read = dateReader(renderImpl, createInMemorySnapshotStore());
      const pages = await read('t', root, null, subject, opts.requiresRender ?? false, order);
      return { page: pages[0], seen, rendered };
    } finally {
      request.mockReset();
    }
  }

  it('reads as before without a preference and records the method', async () => {
    const { page, seen, rendered } = await run(undefined, { render: 'ok' });
    expect(seen).toEqual([root]);
    expect(rendered).toEqual([]);
    expect(page).toMatchObject({ readSource: source, reads: [{ method: 'static', outcome: 'complete' }] });
    expect(page.rendered).toBeUndefined();
  });

  it('goes straight to the browser when preferred', async () => {
    const { page, seen, rendered } = await run(['browser', 'static'], { render: 'ok' });
    expect(rendered).toEqual([root]);
    expect(seen).toEqual([]);
    expect(page).toMatchObject({ rendered: true, reads: [{ method: 'browser', outcome: 'complete' }] });
  });

  it('falls back to one ordinary request after a browser failure', async () => {
    const { page, seen, rendered } = await run(['browser', 'static'], { render: 'fail' });
    expect(rendered).toEqual([root]);
    expect(seen).toEqual([root]);
    expect(page.ref).toBeTruthy();
    expect(page.reads).toEqual([
      { method: 'browser', outcome: 'failed' },
      { method: 'static', outcome: 'complete' },
    ]);
  });

  it('never falls back past robots and ignores a preference without a browser', async () => {
    const blocked = await run(['browser', 'static'], { render: 'ok', robots: 'deny' });
    expect(blocked.seen).toEqual([]);
    expect(blocked.rendered).toEqual([]);
    expect(blocked.page.reads).toEqual([{ method: 'browser', outcome: 'failed' }]);
    const none = await run(['browser', 'static'], { render: 'none' });
    expect(none.seen).toEqual([root]);
    expect(none.page.reads).toEqual([{ method: 'static', outcome: 'complete' }]);
  });

  it('keeps a required browser without an ordinary fallback', async () => {
    const { page, seen, rendered } = await run(['static', 'browser'], { render: 'fail', requiresRender: true });
    expect(rendered).toEqual([root]);
    expect(seen).toEqual([]);
    expect(page).toMatchObject({
      readSource: readSource(root, true),
      reads: [{ method: 'browser', outcome: 'failed' }],
    });
  });
});
