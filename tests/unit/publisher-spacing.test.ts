import { expect, it, vi } from 'vitest';
import { fetchSource } from '@kontourai/traverse/fetch';
import { createGuardedFetch, createGuardedTraverseFetchOptions } from '@/lib/security/egress-url-policy';
import { CAMPFIT_FETCH_USER_AGENT } from '@/lib/ingestion/crawler-identity';
import { installGuardedPageNetwork, preparePinnedBrowserNavigation } from '@/lib/ingestion/render-fetch';
import { INGESTION_SOURCES } from '@/lib/ingestion/sources';

const origin = new URL(INGESTION_SOURCES.find(s => s.key === 'idtech')!.url).origin;
const resolver = async () => [{ address: '93.184.216.34', family: 4 }];

// The response oracle owns every response. Neither DNS nor a publisher is contacted.
it('spaces robots, retries, redirects and competing readers while keeping holds in force', async () => {
  vi.useFakeTimers();
  try {
    const page = { headers: { 'content-type': 'text/html' }, body: '<p>Fictional day program</p>', repeat: true };
    const options = createGuardedTraverseFetchOptions({
      random: () => 0, robotsCache: new Map(), politenessState: new Map(),
    }, 'storedCrawlTarget', { resolver, responseOracle: { responses: [
      { urlSuffix: '/robots.txt', body: 'User-agent: *\nCrawl-delay: 2\nDisallow: /closed', headers: { 'content-type': 'text/plain' } },
      { status: 503 }, { status: 302, headers: { location: '/programs' } }, page,
    ] } });
    const config = { id: 'fixture', url: origin + '/day', userAgent: CAMPFIT_FETCH_USER_AGENT };
    const completed: number[] = [];
    const guarded = options.fetch!;
    options.fetch = async (...args) => {
      const response = await guarded(...args);
      completed.push(performance.now());
      return response;
    };
    const result = fetchSource(config, options);
    await vi.advanceTimersByTimeAsync(6000);
    expect(completed).toEqual([0, 2000, 4000, 6000]);
    expect((await result).snapshot?.url).toBe(origin + '/programs');
    expect((await fetchSource({ ...config, url: origin + '/closed' }, options)).error?.kind).toBe('robots-denied');
    const readers = [0, 1].map(() => createGuardedFetch({ resolver, responseOracle: { responses: [page] } }));
    const finished: number[] = [];
    const read = (i: number) => readers[i](origin + '/next').then(() => finished.push(performance.now()));
    const both = Promise.all([read(0), read(1)]);
    await vi.advanceTimersByTimeAsync(3999);
    expect(finished).toEqual([8000]);
    await vi.advanceTimersByTimeAsync(1);
    await both;
    expect(finished).toEqual([8000, 10000]);
    await readers[0]('https://other.example.org/test');
    expect(performance.now()).toBe(10000);
    const cancel = new AbortController();
    const queued = readers[0](origin + '/later', { signal: cancel.signal });
    const rejected = expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(5);
    cancel.abort();
    await vi.advanceTimersByTimeAsync(1995);
    await rejected;
    const pinned = await preparePinnedBrowserNavigation(origin + '/render', resolver);
    let route!: (item: unknown) => Promise<void>;
    let close!: () => void;
    await installGuardedPageNetwork({
      route: (_: string, handler: typeof route) => { route = handler; },
      once: (_: string, handler: typeof close) => { close = handler; },
    } as never, resolver, [], pinned);
    const proceed = vi.fn();
    const render = () => route({
      request: () => ({ url: () => origin + '/render', redirectedFrom: () => null }),
      continue: proceed,
      abort: () => { throw new Error('unexpected browser refusal'); },
    });
    await render();
    const waiting = render();
    await vi.advanceTimersByTimeAsync(1999);
    expect(proceed).toHaveBeenCalledTimes(1);
    close();
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(proceed).toHaveBeenCalledTimes(1);
    vi.stubEnv('CAMPFIT_PAUSED_HOSTS', new URL(origin).hostname);
    await expect(read(0)).rejects.toMatchObject({ code: 'DENIED_HOST' });
  } finally {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});
