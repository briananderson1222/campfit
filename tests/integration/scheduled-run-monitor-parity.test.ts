/**
 * tests/integration/scheduled-run-monitor-parity.test.ts — campfit#92 AC4
 * acceptance evidence for the schedule panel (Wave 3): a real `CrawlRun`
 * with `trigger = 'SCHEDULED'` (seeded via `lib/admin/crawl-repository.ts`'s
 * own `createCrawlRun`/`updateCrawlRunProgress`/`completeCrawlRun` — the
 * exact seam `runCrawlPipeline`'s tracker already uses, not hand-rolled SQL)
 * round-trips through `GET /api/admin/crawl/list` and
 * `GET /api/admin/crawl/[runId]/status-json` with the SAME shape a `MANUAL`
 * run gets — the data the new schedule panel's own "Last run" readout
 * depends on (`app/admin/crawls/schedule-panel.tsx`), even though the
 * panel's own client-side rendering isn't test-executable here (no jsdom/
 * testing-library harness in this repo — campfit#96, see
 * `schedule-panel-view.test.ts`'s header doc for the same note).
 *
 * Against the real `TEST_DATABASE_URL`, mirroring
 * `admin-crawl-schedule-route.test.ts`'s `requireAdminAccess`-mock-at-the-
 * import-boundary shape. `app/api/admin/crawl/list/route.ts` and
 * `app/api/admin/crawl/[runId]/status-json/route.ts` are exercised for
 * real — no trigger-conditional code path exists in either to diverge (per
 * `app/api/admin/crawl/list/route.ts`'s own unfiltered
 * `SELECT * FROM "CrawlRun"`), so this test is a regression guard, not a
 * behavior change.
 */
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { requireAdminAccessMock } = vi.hoisted(() => ({ requireAdminAccessMock: vi.fn() }));

vi.mock('@/lib/admin/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin/access')>();
  return {
    ...actual,
    requireAdminAccess: requireAdminAccessMock,
  };
});

import { getRecordedCrawlRun, createCrawlRun, updateCrawlRunProgress, completeCrawlRun } from '@/lib/admin/crawl-repository';
import { GET as listGet } from '@/app/api/admin/crawl/list/route';
import { GET as statusJsonGet } from '@/app/api/admin/crawl/[runId]/status-json/route';

const ADMIN_ACCESS = {
  access: {
    userId: 'test-admin',
    email: 'admin@campfit.test',
    isAdmin: true,
    isModerator: false,
    communities: [],
  },
};

let pool: Pool;

beforeAll(async () => {
  await assertTestDatabase();
  pool = getTestPool();
});

beforeEach(() => {
  requireAdminAccessMock.mockReset();
  requireAdminAccessMock.mockResolvedValue(ADMIN_ACCESS);
});

afterEach(async () => {
  await pool.query(`TRUNCATE "CrawlRun" CASCADE`);
});

afterAll(async () => {
  await closeTestPool();
});

async function seedCompletedScheduledRun(): Promise<string> {
  const run = await createCrawlRun({
    triggeredBy: 'cron:scheduled-crawl',
    trigger: 'SCHEDULED',
    campIds: undefined,
    totalCamps: 2,
  });
  await updateCrawlRunProgress(run.id, { processedCamps: 2, newProposals: 1, errorCount: 0 });
  await completeCrawlRun(run.id, 'COMPLETED', []);
  return run.id;
}

async function seedCompletedManualRun(): Promise<string> {
  const run = await createCrawlRun({
    triggeredBy: 'admin@campfit.test',
    trigger: 'MANUAL',
    campIds: undefined,
    totalCamps: 3,
  });
  await updateCrawlRunProgress(run.id, { processedCamps: 3, newProposals: 0, errorCount: 0 });
  await completeCrawlRun(run.id, 'COMPLETED', []);
  return run.id;
}

describe('SCHEDULED CrawlRun — parity with MANUAL through GET /api/admin/crawl/list (AC4)', () => {
  it('appears in the run list with the same fields shape as a MANUAL run, trigger unfiltered', async () => {
    const scheduledId = await seedCompletedScheduledRun();
    const manualId = await seedCompletedManualRun();

    const res = await listGet(new Request('http://localhost/api/admin/crawl/list'));
    expect(res.status).toBe(200);
    const data = await res.json();

    const scheduledRun = data.runs.find((r: { id: string }) => r.id === scheduledId);
    const manualRun = data.runs.find((r: { id: string }) => r.id === manualId);

    expect(scheduledRun).toBeDefined();
    expect(manualRun).toBeDefined();
    expect(scheduledRun.trigger).toBe('SCHEDULED');
    expect(manualRun.trigger).toBe('MANUAL');

    // Same field shape on both — no trigger-conditional divergence.
    const scheduledKeys = Object.keys(scheduledRun).sort();
    const manualKeys = Object.keys(manualRun).sort();
    expect(scheduledKeys).toEqual(manualKeys);

    expect(scheduledRun.status).toBe('COMPLETED');
    expect(scheduledRun.processedCamps).toBe(2);
    expect(scheduledRun.totalCamps).toBe(2);
    expect(scheduledRun.newProposals).toBe(1);
    expect(scheduledRun.triggeredBy).toBe('cron:scheduled-crawl');
  });
});

describe('SCHEDULED CrawlRun — parity with MANUAL through GET /api/admin/crawl/[runId]/status-json (AC4)', () => {
  it('returns the same response shape/fields for a SCHEDULED run as for a MANUAL run', async () => {
    const scheduledId = await seedCompletedScheduledRun();
    const manualId = await seedCompletedManualRun();

    const scheduledRes = await statusJsonGet(
      new Request(`http://localhost/api/admin/crawl/${scheduledId}/status-json`),
      { params: Promise.resolve({ runId: scheduledId }) },
    );
    const manualRes = await statusJsonGet(
      new Request(`http://localhost/api/admin/crawl/${manualId}/status-json`),
      { params: Promise.resolve({ runId: manualId }) },
    );

    expect(scheduledRes.status).toBe(200);
    expect(manualRes.status).toBe(200);

    const scheduledData = await scheduledRes.json();
    const manualData = await manualRes.json();

    expect(Object.keys(scheduledData).sort()).toEqual(Object.keys(manualData).sort());
    expect(scheduledData.trigger).toBe('SCHEDULED');
    expect(scheduledData.status).toBe('COMPLETED');
    expect(scheduledData.processedCamps).toBe(2);
    expect(scheduledData.totalCamps).toBe(2);
    expect(scheduledData.newProposals).toBe(1);
  });

  it('a 401/403 unauthorized caller is rejected identically for a SCHEDULED run as for any other trigger', async () => {
    const scheduledId = await seedCompletedScheduledRun();
    requireAdminAccessMock.mockResolvedValue({ error: 'Unauthorized', status: 401 });

    const res = await statusJsonGet(
      new Request(`http://localhost/api/admin/crawl/${scheduledId}/status-json`),
      { params: Promise.resolve({ runId: scheduledId }) },
    );
    expect(res.status).toBe(401);
  });
});

describe('final run evidence', () => {
  it.each([0, 2])('rejects %i stored activities for one processed item', async stored => {
    const { startRun } = await import('@/lib/ingestion/crawl-run-tracker');
    const tracker = await startRun({ triggeredBy: 'fixture', totalCamps: 1 });
    await tracker.recordItemOutcome({
      status: 'no_changes', campId: 'one', campName: 'Example', url: 'https://example.test/',
      model: 'fixture', durationMs: 1, fieldsChanged: [], proposalId: null, confidence: 1, newProposalsDelta: 0,
    });
    await pool.query('UPDATE "CrawlRun" SET "campLog" = $1::jsonb WHERE id = $2',
      [JSON.stringify(Array(stored).fill({ campId: 'one' })), tracker.run.id]);
    const result = await tracker.finish();
    expect(result).toMatchObject({ status: 'FAILED', processedCamps: 1, errorCount: 1 });
    const { rows: [row] } = await pool.query('SELECT * FROM "CrawlRun" WHERE id = $1', [tracker.run.id]);
    expect(row).toMatchObject({ status: 'FAILED', processedCamps: 1, errorCount: 1, errorLog: result.errorLog });
    expect(row.errorLog[0]).toMatchObject({ campId: 'run', error: expect.stringMatching(/activity/i) });
    expect(row.campLog).toHaveLength(stored);
    await expect(getRecordedCrawlRun(tracker.run.id)).rejects.toThrow('Incomplete run activity');
  });

  it('repairs stale progress from concurrent outcomes and preserves the original error', async () => {
    const { startRun } = await import('@/lib/ingestion/crawl-run-tracker');
    const tracker = await startRun({ triggeredBy: 'fixture', totalCamps: 1 });
    const item = { campName: 'Example', url: 'https://example.test/', durationMs: 1 };
    await Promise.all([
      tracker.recordUnhandledError({ ...item, campId: 'a', error: 'fixture failure' }),
      tracker.recordItemOutcome({ ...item, status: 'ok', campId: 'b', model: 'fixture',
        fieldsChanged: ['name'], proposalId: 'fixture', confidence: 1, newProposalsDelta: 1 }),
    ]);
    await tracker.setTotalCamps(2);
    await updateCrawlRunProgress(tracker.run.id, { processedCamps: 0, totalCamps: 1, newProposals: 0, errorCount: 0 });
    const result = await tracker.finish();
    const { rows: [row] } = await pool.query('SELECT * FROM "CrawlRun" WHERE id = $1', [tracker.run.id]);
    for (const record of [result, row]) expect(record).toMatchObject({
      status: 'COMPLETED', processedCamps: 2, totalCamps: 2, newProposals: 1, errorCount: 1,
      errorLog: [{ campId: 'a', error: 'fixture failure' }],
    });
    expect(row.campLog).toHaveLength(2);
    await expect(getRecordedCrawlRun(tracker.run.id)).resolves.toMatchObject({ processedCamps: 2 });
  });
});
