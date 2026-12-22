/**
 * Crawls staff start (migrations 059 and 077, lib/admin/staff-crawl.ts): the
 * routes only queue them, the worker takes each once and passes on everything
 * the page asked for, and the button can follow a request to its run.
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

import { POST as crawlCamp } from '@/app/api/admin/camps/[campId]/crawl/route';
import { POST as crawlStart } from '@/app/api/admin/crawl/start/route';
import { POST as crawlProvider } from '@/app/api/admin/providers/[providerId]/crawl/route';
import { GET as requestStatus } from '@/app/api/admin/crawl/request/[id]/route';
import { CrawlSetupError } from '@/lib/ingestion/crawl-setup';
import { beatStaffCrawl, claimStaffCrawl, finishStaffCrawl, queueStaffCrawl } from '@/lib/admin/staff-crawl';
import { readNextEvaluation, readNextStaffCrawl } from '@/lib/admin/staff-crawl-worker';

const ADMIN = { access: { userId: 'a', email: 'staff@campfit.test', isAdmin: true, isModerator: false, communities: ['denver'] } };
const browserProvider = randomUUID();
const plainProvider = randomUUID();
const browserCamp = randomUUID();
const plainCamp = randomUUID();

const post = (url: string, body: object = {}) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const status = async (id: string) => (await requestStatus(new Request('http://t/'), { params: Promise.resolve({ id }) })).json();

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
    return { id: 'run-here', errorLog: [] };
  });
});
afterEach(async () => { await getTestPool().query('TRUNCATE "StaffCrawl"'); });
afterAll(async () => {
  await getTestPool().query('DELETE FROM "Camp" WHERE id = ANY($1)', [[browserCamp, plainCamp]]);
  await getTestPool().query('DELETE FROM "Provider" WHERE id = ANY($1)', [[browserProvider, plainProvider]]);
  await closeTestPool();
});

const recrawl = (campId: string, body: object = {}) => crawlCamp(post('http://t/', body), { params: Promise.resolve({ campId }) });
const quiet = (id: string, minutes: number) => getTestPool().query(
  `UPDATE "StaffCrawl" SET started = now() - make_interval(mins => $2), beat = now() - make_interval(mins => $2), run = 'old' WHERE id = $1`, [id, minutes]);

describe('starting a crawl', () => {
  it('queues it and never reads anything itself, once however often it is clicked', async () => {
    const first = await recrawl(plainCamp);
    expect(first.status).toBe(202);
    const { waiting } = await first.json();
    expect(waiting).toEqual({ id: expect.any(String), count: 1 });
    expect((await (await recrawl(plainCamp)).json()).waiting.id).toBe(waiting.id);
    // Asking for something else is another crawl.
    expect((await (await recrawl(plainCamp, { model: 'glm-5.4' })).json()).waiting.id).not.toBe(waiting.id);
    expect(runCrawlPipelineMock).not.toHaveBeenCalled();
    expect(await status(waiting.id)).toMatchObject({ runId: null, started: false, finished: false, error: null });
  });

  it('keeps camps that need a browser with the rest', async () => {
    const { waiting } = await (await crawlStart(post('http://t/', { campIds: [plainCamp, browserCamp], dueOnly: true }))).json();
    expect(waiting.count).toBe(2);
    await readNextStaffCrawl();
    expect(runCrawlPipelineMock.mock.calls[0]![0]).toMatchObject({ campIds: [plainCamp, browserCamp], dueOnly: true, trigger: 'MANUAL', triggeredBy: 'staff@campfit.test' });
  });

  it('passes on a provider’s listing page, and looks for new programs only when asked', async () => {
    const start = (body: object) => crawlProvider(post('http://t/', body), { params: Promise.resolve({ providerId: plainProvider }) });
    expect((await start({ discover: true })).status).toBe(202);
    await readNextStaffCrawl();
    expect(runCrawlPipelineMock.mock.calls[0]![0]).toMatchObject({
      campIds: [plainCamp], discover: true, providerDiscoveryRoots: { [plainProvider]: 'https://provider.example/' } });
    await start({});
    await readNextStaffCrawl();
    expect(runCrawlPipelineMock.mock.calls[1]![0].discover).toBeUndefined();
  });
});

describe('the worker', () => {
  const renderImpl = vi.fn();

  it('takes the oldest first, with its browser, and records the run for the button', async () => {
    const { waiting } = await (await recrawl(browserCamp)).json();
    await queueStaffCrawl({ campIds: [plainCamp], actor: 'b' });
    let during: unknown;
    runCrawlPipelineMock.mockImplementationOnce(async (options: { onProgress: (e: unknown) => void }) => {
      options.onProgress({ type: 'started', runId: 'run-1' });
      await vi.waitFor(async () => expect((during = await status(waiting.id))).toMatchObject({ runId: 'run-1' }));
      return { id: 'run-1', errorLog: [{ campId: browserCamp }] };
    });
    expect(await readNextStaffCrawl({ fetchOptions: { renderImpl } })).toEqual({ camps: 1, read: 0, failed: 1 });
    expect(during).toMatchObject({ started: true, finished: false });
    expect(runCrawlPipelineMock.mock.calls[0]![0]).toMatchObject({ campIds: [browserCamp], forceExtract: true, fetchOptions: { renderImpl } });
    expect(await status(waiting.id)).toMatchObject({ runId: 'run-1', finished: true, error: null });
    expect(await readNextStaffCrawl()).toMatchObject({ camps: 1 });
    expect(await readNextStaffCrawl()).toBeUndefined();
  });

  it('counts a page that would not read from the stored run, not the one it was handed', async () => {
    await getTestPool().query(`INSERT INTO "CrawlRun" (id, status, "triggeredBy", trigger, "errorLog") VALUES ('run-stored', 'FAILED', 'a', 'MANUAL', $1)`,
      [JSON.stringify([{ campId: plainCamp, url: 'https://camp.example/summer', error: 'no usable answer' }])]);
    await queueStaffCrawl({ campIds: [plainCamp, browserCamp], actor: 'a' });
    runCrawlPipelineMock.mockResolvedValueOnce({ id: 'run-stored', errorLog: [] });
    expect(await readNextStaffCrawl()).toEqual({ camps: 2, read: 1, failed: 1 });
    await getTestPool().query(`DELETE FROM "CrawlRun" WHERE id = 'run-stored'`);
  });

  it('says why a crawl could not run, and goes on to the next', async () => {
    const { waiting } = await (await recrawl(plainCamp)).json();
    await queueStaffCrawl({ campIds: [browserCamp], actor: 'b' });
    runCrawlPipelineMock.mockRejectedValueOnce(new CrawlSetupError('storage'));
    expect(await readNextStaffCrawl()).toEqual({ camps: 1, read: 0, failed: 1 });
    expect(await status(waiting.id)).toMatchObject({ runId: null, finished: true, error: expect.stringMatching(/^Private snapshot storage is unavailable/) });
    expect(await readNextStaffCrawl()).toMatchObject({ read: 1 });
  });

  it('is left alone while it shows signs of life, and replaced once quiet', async () => {
    const { id } = await queueStaffCrawl({ campIds: [plainCamp], actor: 'a' });
    expect(await claimStaffCrawl()).toMatchObject({ id });
    expect(await claimStaffCrawl()).toBeUndefined();
    await quiet(id, 11);
    await beatStaffCrawl(id);
    expect(await claimStaffCrawl()).toBeUndefined();
    await quiet(id, 11);
    expect(await claimStaffCrawl()).toMatchObject({ id, run: null });
    await finishStaffCrawl(id);
    await quiet(id, 11);
    expect(await claimStaffCrawl()).toBeUndefined();
  });

  it('beats while a long crawl runs', async () => {
    const { id } = await queueStaffCrawl({ campIds: [plainCamp], actor: 'a' });
    const beat = async () => (await getTestPool().query<{ beat: Date }>('SELECT beat FROM "StaffCrawl" WHERE id=$1', [id])).rows[0]!.beat.getTime();
    runCrawlPipelineMock.mockImplementationOnce(async () => {
      const first = await beat();
      await vi.waitFor(async () => expect(await beat()).toBeGreaterThan(first));
      return { id: 'run-long', errorLog: [] };
    });
    expect(await readNextStaffCrawl({ beatMs: 20 })).toMatchObject({ read: 1 });
  });

  it('leaves new requests to the worker when it is only the backup', async () => {
    const { id } = await queueStaffCrawl({ campIds: [plainCamp], actor: 'a' });
    expect(await readNextStaffCrawl({ waited: 15 })).toBeUndefined();
    await getTestPool().query(`UPDATE "StaffCrawl" SET requested = now() - interval '16 minutes' WHERE id=$1`, [id]);
    expect(await readNextStaffCrawl({ waited: 15 })).toMatchObject({ camps: 1 });
  });

  it('has no model test to read when none is queued', async () => {
    await getTestPool().query('TRUNCATE "EvalRun" CASCADE');
    expect(await readNextEvaluation()).toBe(false);
  });
});
