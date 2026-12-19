/**
 * Crawls started from the website for camps whose pages need a browser
 * (migration 059, lib/admin/browser-crawl.ts): the routes queue them for the
 * browser crawler on GitHub instead of refusing, the button can follow the
 * request to its run, and the crawler takes each request once.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { requireAdminAccessMock, runCrawlPipelineMock } = vi.hoisted(() => ({
  requireAdminAccessMock: vi.fn(),
  runCrawlPipelineMock: vi.fn(),
}));
vi.mock('@/lib/admin/access', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/admin/access')>(), requireAdminAccess: requireAdminAccessMock,
}));
vi.mock('@/lib/ingestion/crawl-pipeline', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/ingestion/crawl-pipeline')>(), runCrawlPipeline: runCrawlPipelineMock,
}));
vi.mock('next/server', async (importOriginal) => ({
  ...await importOriginal<typeof import('next/server')>(), after: () => undefined,
}));

import { POST as crawlCamp } from '@/app/api/admin/camps/[campId]/crawl/route';
import { POST as crawlStart } from '@/app/api/admin/crawl/start/route';
import { POST as crawlProvider } from '@/app/api/admin/providers/[providerId]/crawl/route';
import { GET as browserStatus } from '@/app/api/admin/crawl/browser/[id]/route';
import {
  campsNeedingBrowser, claimBrowserCrawls, finishBrowserCrawl, recordBrowserCrawlRun, startBrowserCrawler,
} from '@/lib/admin/browser-crawl';

const ADMIN = { access: { userId: 'a', email: 'staff@campfit.test', isAdmin: true, isModerator: false, communities: ['denver'] } };
const browserProvider = randomUUID();
const plainProvider = randomUUID();
const browserCamp = randomUUID();
const plainCamp = randomUUID();

const post = (url: string, body: object = {}) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const status = async (id: string) => (await browserStatus(new Request('http://t/'), { params: Promise.resolve({ id }) })).json();

beforeAll(async () => {
  await assertTestDatabase();
  const db = getTestPool();
  for (const [id, name, render] of [[browserProvider, 'Gnome Stage', true], [plainProvider, 'Lakeside Kitchen', false]] as const) {
    await db.query(`INSERT INTO "Provider" (id, name, slug, "communitySlug", "websiteUrl", "requiresRender")
      VALUES ($1, $2, $3, 'denver', 'https://provider.example/', $4)`, [id, name, `p-${id.slice(0, 8)}`, render]);
  }
  for (const [id, provider, name] of [[browserCamp, browserProvider, 'Gnome Stage Summer'], [plainCamp, plainProvider, 'Lakeside Junior Chefs']] as const) {
    await db.query(`INSERT INTO "Camp" (id, slug, name, "campType", category, "communitySlug", "websiteUrl", "registrationStatus",
        "dataConfidence", description, neighborhood, "providerId")
      VALUES ($1, $2, $3, 'SUMMER_DAY', 'ARTS', 'denver', 'https://camp.example/summer', 'OPEN', 'PLACEHOLDER', 'x', '', $4)`,
      [id, `c-${id.slice(0, 8)}`, name, provider]);
  }
});
beforeEach(() => {
  requireAdminAccessMock.mockReset().mockResolvedValue(ADMIN);
  runCrawlPipelineMock.mockReset().mockImplementation(async (options: { onProgress?: (e: unknown) => void }) => {
    options.onProgress?.({ type: 'started', runId: 'run-here' });
    return { id: 'run-here' };
  });
  delete process.env.GITHUB_DISPATCH_TOKEN;
});
afterEach(async () => { await getTestPool().query('TRUNCATE "BrowserCrawl"'); });
afterAll(async () => {
  await getTestPool().query('DELETE FROM "Camp" WHERE id = ANY($1)', [[browserCamp, plainCamp]]);
  await getTestPool().query('DELETE FROM "Provider" WHERE id = ANY($1)', [[browserProvider, plainProvider]]);
  await closeTestPool();
});

describe('crawls that need a browser', () => {
  it('knows which camps need one', async () => {
    expect(await campsNeedingBrowser([plainCamp, browserCamp])).toEqual([browserCamp]);
  });

  it('queues a camp’s crawl for the browser crawler instead of refusing it, once', async () => {
    const first = await crawlCamp(post('http://t/'), { params: Promise.resolve({ campId: browserCamp }) });
    expect(first.status).toBe(202);
    const { browser } = await first.json();
    expect(browser).toMatchObject({ count: 1, dispatched: false });
    expect(runCrawlPipelineMock).not.toHaveBeenCalled();
    const { rows: [row] } = await getTestPool().query('SELECT * FROM "BrowserCrawl" WHERE id=$1', [browser.id]);
    expect(row).toMatchObject({ camps: [browserCamp], actor: 'staff@campfit.test', options: { forceExtract: true }, started: null });
    // Asking again while it waits follows the same request.
    const again = await (await crawlCamp(post('http://t/'), { params: Promise.resolve({ campId: browserCamp }) })).json();
    expect(again.browser.id).toBe(browser.id);
    expect(await status(browser.id)).toMatchObject({ runId: null, started: false, finished: false, error: null });
  });

  it('reads the other camps here and queues only those that need a browser', async () => {
    const mixed = await (await crawlStart(post('http://t/', { campIds: [plainCamp, browserCamp] }))).json();
    expect(mixed).toMatchObject({ runId: 'run-here', browser: { count: 1 } });
    expect(runCrawlPipelineMock.mock.calls[0]![0]).toMatchObject({ campIds: [plainCamp] });
    runCrawlPipelineMock.mockClear();
    const only = await crawlStart(post('http://t/', { campIds: [browserCamp] }));
    expect(only.status).toBe(202);
    expect((await only.json()).browser).toMatchObject({ count: 1 });
    expect(runCrawlPipelineMock).not.toHaveBeenCalled();
  });

  it('queues a provider’s camps when its pages need a browser', async () => {
    const response = await crawlProvider(post('http://t/'), { params: Promise.resolve({ providerId: browserProvider }) });
    expect(response.status).toBe(202);
    expect((await response.json()).browser).toMatchObject({ count: 1 });
    expect(runCrawlPipelineMock).not.toHaveBeenCalled();
  });

  it('lets the browser crawler take each request once, and the button follow it to its run', async () => {
    const { browser } = await (await crawlCamp(post('http://t/'), { params: Promise.resolve({ campId: browserCamp }) })).json();
    const [taken] = await claimBrowserCrawls(5);
    expect(taken).toMatchObject({ id: browser.id, camps: [browserCamp] });
    expect(await claimBrowserCrawls(5)).toEqual([]);
    await recordBrowserCrawlRun(browser.id, 'run-browser');
    expect(await status(browser.id)).toMatchObject({ runId: 'run-browser', started: true, finished: false });
    await finishBrowserCrawl(browser.id);
    expect(await status(browser.id)).toMatchObject({ finished: true, error: null });
    expect(await claimBrowserCrawls(5)).toEqual([]);
  });

  it('offers a request again when the crawler that took it stopped, and says why one could not run', async () => {
    const { browser } = await (await crawlCamp(post('http://t/'), { params: Promise.resolve({ campId: browserCamp }) })).json();
    await claimBrowserCrawls(5);
    await getTestPool().query(`UPDATE "BrowserCrawl" SET started = now() - interval '50 minutes', run = 'old' WHERE id=$1`, [browser.id]);
    const [again] = await claimBrowserCrawls(5);
    expect(again).toMatchObject({ id: browser.id, run: null });
    await finishBrowserCrawl(browser.id, 'The browser crawler could not read these camps: page closed');
    expect(await status(browser.id)).toMatchObject({ finished: true, error: 'The browser crawler could not read these camps: page closed' });
  });
});

describe('asking GitHub to start the browser crawler', () => {
  it('does nothing without a token, and starts the workflow on main with one', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    expect(await startBrowserCrawler(fetcher)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    process.env.GITHUB_DISPATCH_TOKEN = 'token-for-test';
    expect(await startBrowserCrawler(fetcher)).toBe(true);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://api.github.com/repos/briananderson1222/campfit/actions/workflows/browser-crawls.yml/dispatches');
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ ref: 'main' }) });
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer token-for-test');
    expect(await startBrowserCrawler(vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 401 })))).toBe(false);
    expect(await startBrowserCrawler(vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')))).toBe(false);
  });
});
