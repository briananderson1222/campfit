import { createInMemorySnapshotStore, fetchSource } from '@kontourai/traverse/fetch';
import { expect, it, vi } from 'vitest';
import { fetchProgramPage } from '@/lib/ingestion/program-page';

const source = { id: 'loader', url: 'https://provider.example/programs', revalidate: true, retries: 0 };
const shell = `<body><div hidden>Failed to load.</div><div data-state="${'x'.repeat(5000)}"></div>
  <app-root><div id="site-loader"><span class="spinner-border"></span></div></app-root>
  <script src="main.js"></script></body>`;
const page = '<main>Summer sessions</main>';
const sleep = async () => {};
const robots = () => new Response('User-agent: *\nAllow: /');
const fetch = async (url: string) => url.endsWith('/robots.txt') ? robots()
  : new Response(shell, { headers: { 'content-type': 'text/html', etag: '"static"' } });

it('renders a revalidated loader even when the host returns an unchanged shell', async () => {
  const store = createInMemorySnapshotStore();
  const initial = await fetchSource(source, { fetch, sleep });
  await store.put(initial.snapshot!);
  const renderImpl = vi.fn(async () => ({ html: page }));
  const result = await fetchProgramPage(source, {
    store, sleep, renderImpl, robotsCache: new Map(),
    fetch: async url => url.endsWith('/robots.txt') ? robots() : new Response(null, { status: 304 }),
  });
  expect(renderImpl).toHaveBeenCalledOnce();
  expect(result.snapshot).toMatchObject({ body: page, rendered: true });
});

it('reports the failed render instead of recording hidden error copy as a successful check', async () => {
  const renderImpl = vi.fn(async () => { throw new Error('fixture: browser unavailable'); });
  const result = await fetchProgramPage(source, { fetch, sleep, renderImpl });
  expect(renderImpl).toHaveBeenCalledOnce();
  expect(result.error).toBeDefined();
  expect(result.snapshot).toBeUndefined();
});

it('does not render or return content when the provider disallows crawling', async () => {
  const renderImpl = vi.fn(async () => ({ html: page }));
  const result = await fetchProgramPage(source, {
    sleep, renderImpl, robotsCache: new Map(),
    fetch: async () => new Response('User-agent: *\nDisallow: /'),
  });
  expect(result.error?.kind).toBe('robots-denied');
  expect(renderImpl).not.toHaveBeenCalled();
});

it('retains the browser HTTP status so the queue can distinguish missing pages from temporary failures', async () => {
  const renderImpl = async () => ({ html: '', status: 404 });
  const result = await fetchProgramPage(source, { fetch, sleep, renderImpl });
  expect(result.error).toMatchObject({ kind: 'http-error', status: 404 });
  expect(result.snapshot).toBeUndefined();
});

it('does not store an empty browser document as a successful read', async () => {
  const renderImpl = async () => ({ html: '<html><body></body></html>' });
  const result = await fetchProgramPage(source, { fetch, sleep, renderImpl });
  expect(result.error?.kind).toBe('invalid-config');
  expect(result.snapshot).toBeUndefined();
});

it.each([202, 204, 205, 206])('rejects HTTP %i during shell rendering without accepting the loader', async (status) => {
  const renderImpl = vi.fn(async () => ({ html: page, status }));
  const result = await fetchProgramPage(source, { fetch, sleep, renderImpl });
  expect(renderImpl).toHaveBeenCalledOnce();
  expect(result.error).toMatchObject({ kind: 'http-error', status });
  expect(result.snapshot).toBeUndefined();
});
