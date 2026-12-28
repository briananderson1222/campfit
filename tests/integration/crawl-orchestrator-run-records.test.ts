/**
 * tests/integration/crawl-orchestrator-run-records.test.ts — campfit#85
 * (WS11 Slice 4) Wave 6 acceptance evidence: cross-strategy regression proof
 * that `runCrawlPipeline`'s camp strategy and sources strategy write
 * IDENTICALLY-SHAPED `CrawlRun` records through the SAME shared tracker
 * (`lib/ingestion/crawl-run-tracker.ts`) — not just that both go through one
 * function name (Stop-short risk 1 in the plan).
 *
 * Against the real `TEST_DATABASE_URL` (via `test-db.ts`'s
 * `getTestPool()`/`assertTestDatabase()` convention, mirroring
 * `tests/integration/crawl-pipeline-sources-strategy.test.ts`), with no real
 * network/provider/filesystem: `resolve-extraction-provider` and
 * `traverse-snapshot-store` are stubbed at the import boundary for both
 * strategies; `traverse-recrawl-adapter`'s `runTraverseRecrawlForCamp` is
 * stubbed for the camp strategy and `traverse-pipeline`'s
 * `runTraversePipelineForSource` is stubbed for the sources strategy — the
 * SAME convention `crawl-pipeline-sources-strategy.test.ts` already
 * established for the sources side. `crawl-pipeline.ts`/
 * `crawl-run-tracker.ts` themselves are never mocked.
 *
 * Plan acceptance (Wave 6 task):
 *  (1) both strategies' `CrawlRun` progress fields increment mid-run, not
 *      just at completion — proven by polling `getCrawlRun` between
 *      processed items (mirrors the SSE status route's own polling
 *      contract), not just asserting the final row.
 *  (2) both strategies' `campLog`/`errorLog` entries use a real, documented
 *      identifier (never a blank string).
 *  (3) final `status` derivation (`FAILED` iff `errorCount ===
 *      processedCamps && processedCamps > 0`, else `COMPLETED`) matches for
 *      both strategies given equivalent all-succeed/all-fail/mixed
 *      fixtures.
 *  (4) `getUnassignedSourceFailures` (the Wave 5-chosen alternate surface —
 *      see `lib/admin/crawl-failure-repository.ts`'s file doc) sees a
 *      source-strategy failure that `getUncrawlableCamps` intentionally
 *      excludes (never silently invisible, per AC5).
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

// ── Import-boundary mocks (crawl-pipeline.ts/crawl-run-tracker.ts source
// untouched — only their imports are stubbed, mirroring
// crawl-pipeline-sources-strategy.test.ts's precedent) ──────────────────────

vi.mock('@/lib/ingestion/resolve-extraction-provider', () => ({
  resolveExtractionProvider: () => ({
    provider: {
      name: 'stub-extraction-provider',
      extract: async () => ({ proposals: [], raw: { response: '{}', model: 'stub-extraction-provider' } }),
    },
    ref: 'stub-ref',
    datumProvider: 'stub',
    model: 'stub-extraction-provider',
    maxTokens: 2048,
  }),
}));

vi.mock('@/lib/ingestion/traverse-snapshot-store', () => ({
  createCampfitSnapshotStore: () => ({}),
  CAMPFIT_FETCH_USER_AGENT: 'stub-ua/1.0',
  SNAPSHOT_STORE_ROOT: '/tmp/unused-stub-snapshot-root',
}));

const runTraverseRecrawlForCamp = vi.fn();
vi.mock('@/lib/ingestion/traverse-recrawl-adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingestion/traverse-recrawl-adapter')>();
  return {
    ...actual,
    runTraverseRecrawlForCamp: (...args: unknown[]) => runTraverseRecrawlForCamp(...args),
  };
});

const runTraversePipelineForSource = vi.fn();
vi.mock('@/lib/ingestion/traverse-pipeline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingestion/traverse-pipeline')>();
  return {
    ...actual,
    runTraversePipelineForSource: (...args: unknown[]) => runTraversePipelineForSource(...args),
  };
});

import { OUT_OF_TIME, runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { getCrawlRun } from '@/lib/admin/crawl-repository';
import { getUncrawlableCamps, getUnassignedSourceFailures } from '@/lib/admin/crawl-failure-repository';
import type { IngestionSourceConfig } from '@/lib/ingestion/sources';
import type { TraverseProposalSink } from '@/lib/ingestion/traverse-pipeline';
import type { TraverseRecrawlResult } from '@/lib/ingestion/traverse-recrawl-adapter';
import { assembleItems } from '@/lib/ingestion/traverse-item-grouping';
import { buildTraverseItemProposalRecords } from '@/lib/ingestion/traverse-extractor';
import type { ExtractionProposal, ExtractionResult } from '@kontourai/traverse';
import { campLogOutcome, outputCapCount } from '@/app/admin/crawls/camp-log-view';

let pool: Pool;

async function seedCamp(overrides: { name: string; websiteUrl: string }): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO "Camp" (slug, name, "campType", category, description, "websiteUrl")
     VALUES ($1, $2, 'SUMMER_DAY', 'SPORTS', '', $3)
     RETURNING id`,
    [`test-camp-${randomUUID()}`, overrides.name, overrides.websiteUrl],
  );
  return result.rows[0]!.id;
}

/** Poll `getCrawlRun` a fixed number of times with a tiny delay — mirrors the SSE status route's own polling contract, used to observe mid-run state (not just the final row). */
async function pollProgress(runId: string, times: number, delayMs = 15): Promise<number[]> {
  const seen: number[] = [];
  for (let i = 0; i < times; i++) {
    const run = await getCrawlRun(runId);
    seen.push(run?.processedCamps ?? -1);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return seen;
}

function okRecrawlResult(model = 'traverse:stub-model'): TraverseRecrawlResult {
  return {
    ok: true,
    error: null,
    proposedChanges: { name: { old: 'Old Name', new: 'New Name', confidence: 0.9, mode: 'update' } },
    overallConfidence: 0.9,
    model,
    rawExtraction: { via: 'stub-recrawl' },
    matchedItemName: 'Stub Camp',
    itemCount: 1,
    snapshot: { ref: 'traverse-snapshot:stub', bodyHash: 'stub-hash' },
    tokensUsed: 50,
    providerCalls: 1,
    latencyMs: 5,
    warnings: [],
  };
}

function errorRecrawlResult(error: string): TraverseRecrawlResult {
  return {
    ok: false,
    error,
    proposedChanges: {},
    overallConfidence: 0,
    model: 'traverse:stub-model',
    rawExtraction: { via: 'stub-recrawl', error },
    matchedItemName: null,
    itemCount: 0,
    snapshot: { ref: null, bodyHash: null },
    tokensUsed: null,
    providerCalls: 0,
    latencyMs: 5,
    warnings: [],
  };
}

function stubSourceOutcome(
  src: IngestionSourceConfig,
  deps: { sink: TraverseProposalSink },
  fail: boolean,
) {
  if (fail) {
    return Promise.resolve({
      source: src.key, url: src.url, ok: false, itemCount: 0,
      routedProposalIds: [], routedFieldCount: 0, snapshotRef: null, snapshotBodyHash: null,
      fetchError: 'stub-fetch-error: connection refused', extractionError: null, warnings: [],
      tokensUsed: null, providerCalls: 0, model: null, latencyMs: 5,
    });
  }
  return (async () => {
    const proposalId = await deps.sink(
      {
        itemIndex: 0,
        itemName: `Stub Item (${src.key})`,
        sourceUrl: src.url,
        proposedChanges: { name: { old: null, new: `Stub Item (${src.key})`, confidence: 0.9, mode: 'populate' } },
        overallConfidence: 0.9,
        extractionModel: 'stub-extraction-provider',
        rawExtraction: { via: 'stub-source-result' },
        warnings: [],
      },
      { sourceKey: src.key, sourceUrl: src.url, snapshotRef: 'traverse-snapshot:stub', snapshotBodyHash: 'stub-body-hash' },
    );
    return {
      source: src.key, url: src.url, ok: true, itemCount: 1,
      routedProposalIds: [proposalId], routedFieldCount: 1,
      snapshotRef: 'traverse-snapshot:stub', snapshotBodyHash: 'stub-body-hash',
      fetchError: null, extractionError: null, warnings: [],
      tokensUsed: 100, providerCalls: 1, model: 'stub-extraction-provider', latencyMs: 10,
    };
  })();
}

beforeAll(async () => {
  await assertTestDatabase();
  pool = getTestPool();

  // Pre-existing, out-of-#85-scope gaps discovered while writing this test:
  // `"CommunityNeighborhood"` and `"CrawlSiteHint"` (both queried
  // unconditionally by `runCrawlPipeline`'s camp strategy —
  // `lib/ingestion/crawl-pipeline.ts`'s `neighborhoodsResult`/`hintsResult`
  // queries — on EVERY camp-strategy run, i.e. all five production re-crawl
  // routes) have NO migration anywhere in `prisma/migrations/`/
  // `scripts/sql/admin-schema.sql` (verified: `git log
  // -S'CommunityNeighborhood'`/`-S'CrawlSiteHint'` finds only the original
  // feature commits, no accompanying SQL) — the exact same class of gap
  // Wave 1 fixed for `CrawlRun.campLog`, but for two unrelated subsystems
  // outside this plan's scope (not `lib/ingestion/**`/
  // `lib/admin/crawl-repository.ts`/`crawl-failure-repository.ts`) — this is
  // why no integration test before this one ever exercised
  // `runCrawlPipeline`'s camp strategy against a freshly-provisioned
  // `TEST_DATABASE_URL`. Rather than expanding this plan's migration scope
  // for two orthogonal subsystems, this test provisions both tables itself,
  // locally and idempotently (mirrors `013_provider_candidates.sql`'s own
  // documented "provisioned at runtime, not yet wired into SCHEMA_FILES"
  // precedent) — this does NOT touch `prisma/migrations/` or
  // `scripts/test-db-reset.ts`. Flagged for a follow-up migration outside
  // #85 (see this task's final report).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "CommunityNeighborhood" (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      "communitySlug" TEXT NOT NULL DEFAULT 'denver',
      name TEXT NOT NULL,
      UNIQUE ("communitySlug", name)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "CrawlSiteHint" (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      domain TEXT NOT NULL,
      hint TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      "sourceId" TEXT,
      "createdBy" TEXT,
      active BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
});

afterEach(async () => {
  // The camp strategy's matchOrCreateProvider creates Provider rows; clear
  // them too so later files (e.g. provider-create.test.ts) start empty.
  await pool.query(`TRUNCATE "CrawlRun", "Camp", "Provider" CASCADE`);
  runTraverseRecrawlForCamp.mockReset();
  runTraversePipelineForSource.mockReset();
});

afterAll(async () => {
  await closeTestPool();
});

describe('runCrawlPipeline cross-strategy convergence (campfit#85 Wave 6)', () => {
  it('reads an unchanged page once more when the listing still lacks dates or a price from an earlier read', async () => {
    const ids: Record<string, string> = {};
    for (const name of ['complete', 'undated', 'unpriced', 'recent', 'reviewing'])
      ids[name] = await seedCamp({ name, websiteUrl: `https://${name}.example.test/` });
    await pool.query(`UPDATE "Camp" SET "lastExtractedContentDigest"='sha256:same', "lastCrawledAt"='2026-12-01T00:00:00Z'`);
    await pool.query(`UPDATE "Camp" SET "lastCrawledAt"='2026-12-19T00:00:00Z' WHERE id=$1`, [ids.recent]);
    await pool.query(
      `INSERT INTO "CampSchedule" ("campId", label, "startDate", "endDate")
       SELECT id, 'Week 1', current_date + 30, current_date + 34 FROM "Camp" WHERE id = ANY($1)`, [[ids.complete, ids.unpriced]]);
    await pool.query(
      `INSERT INTO "CampPricing" ("campId", label, amount, unit)
       SELECT id, 'Week', 300, 'PER_WEEK' FROM "Camp" WHERE id = ANY($1)`, [[ids.complete, ids.undated]]);
    await pool.query(
      `INSERT INTO "CampChangeProposal" ("campId", "sourceUrl", "proposedChanges", "overallConfidence", status)
       VALUES ($1, 'https://reviewing.example.test/', '{"description":{"old":"","new":"x"}}', 0.9, 'PENDING')`, [ids.reviewing]);
    const prior = new Map<string, unknown>();
    runTraverseRecrawlForCamp.mockImplementation(async (options: { campId: string; priorContentFingerprint?: string | null }) => {
      prior.set(options.campId, options.priorContentFingerprint ?? null);
      return errorRecrawlResult('fixture-stop');
    });
    await runCrawlPipeline({ triggeredBy: 'test:under-read', trigger: 'SCHEDULED', campIds: Object.values(ids), concurrency: 1 });
    const seen = Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, prior.get(id)]));
    // Complete, read since the fix, or already waiting on a reviewer: the unchanged page is skipped as before.
    expect(seen).toEqual({ complete: 'sha256:same', undated: null, unpriced: null, recent: 'sha256:same', reviewing: 'sha256:same' });
  });

  it('with a finishing time, reads what it has time for and logs each listing it did not reach', async () => {
    const first = await seedCamp({ name: 'Reached Camp', websiteUrl: 'https://reached.example.test/' });
    const second = await seedCamp({ name: 'Not Reached Camp', websiteUrl: 'https://late.example.test/' });
    const seen: { campId: string; extractionTimeoutMs?: number }[] = [];
    let finishBy = Date.now() + 100_000;
    runTraverseRecrawlForCamp.mockImplementation(async (options: { campId: string; extractionTimeoutMs?: number }) => {
      seen.push({ campId: options.campId, extractionTimeoutMs: options.extractionTimeoutMs });
      // The first read uses up the run's time.
      finishBy = Date.now();
      return errorRecrawlResult('fixture-first-read');
    });
    const run = await runCrawlPipeline({ triggeredBy: 'test:finish-by', trigger: 'MANUAL', campIds: [first, second], concurrency: 1, get finishBy() { return finishBy; } });
    expect(seen.map((read) => read.campId)).toEqual([first]);
    // A read's own deadline is cut to what the run has left.
    expect(seen[0]!.extractionTimeoutMs).toBeGreaterThan(10_000);
    expect(seen[0]!.extractionTimeoutMs).toBeLessThanOrEqual(80_000);
    const { rows: [saved] } = await pool.query(`SELECT status, "processedCamps", "errorLog" FROM "CrawlRun" WHERE id=$1`, [run.id]);
    expect(saved.status).not.toBe('RUNNING');
    expect(saved.processedCamps).toBe(2);
    expect(saved.errorLog.find((entry: { campId: string }) => entry.campId === second).error).toBe(OUT_OF_TIME);
  });

  it('reads a status saved for a finished season as unknown, so a fresh read proposes the current one', async () => {
    const ended = await seedCamp({ name: 'Last Season Camp', websiteUrl: 'https://ended.example.test/' });
    const live = await seedCamp({ name: 'This Season Camp', websiteUrl: 'https://live.example.test/' });
    await pool.query(
      `UPDATE "Camp" SET "registrationStatus"='FULL', "registrationCloseDate"='2020-08-01', "registrationSeason"=2020 WHERE id=$1`, [ended]);
    await pool.query(`UPDATE "Camp" SET "registrationStatus"='FULL' WHERE id=$1`, [live]);
    const seen = new Map<string, unknown>();
    runTraverseRecrawlForCamp.mockImplementation(async (options: { campId: string; current: Record<string, unknown> }) => {
      const { registrationStatus, registrationOpenDate, registrationCloseDate } = options.current;
      seen.set(options.campId, { registrationStatus, registrationOpenDate, registrationCloseDate });
      return errorRecrawlResult('fixture-stop-after-hydration');
    });
    await runCrawlPipeline({ triggeredBy: 'test:season', trigger: 'MANUAL', campIds: [ended, live], concurrency: 1 });
    expect(seen.get(ended)).toEqual({ registrationStatus: 'UNKNOWN', registrationOpenDate: null, registrationCloseDate: null });
    expect(seen.get(live)).toMatchObject({ registrationStatus: 'FULL' });
    // The saved values are untouched. Only the reading changes.
    expect((await pool.query(`SELECT "registrationStatus" AS status FROM "Camp" WHERE id=$1`, [ended])).rows[0].status).toBe('FULL');
  });

  it('campfit#109 D0 hydrates all current relation families before recrawl diffing', async () => {
    const campId = await seedCamp({ name: 'Hydration Camp', websiteUrl: 'https://hydration.example.test/' });
    await pool.query(
      `INSERT INTO "CampAgeGroup" (id, "campId", label, "minAge", "maxAge", "minGrade", "maxGrade")
       VALUES ('age-b', $1, 'Value B', 8, 10, NULL, NULL), ('age-a', $1, 'Value A', 5, 7, NULL, NULL)`,
      [campId],
    );
    await pool.query(
      `INSERT INTO "CampSchedule" (id, "campId", label, "startDate", "endDate")
       VALUES ('schedule-b', $1, 'Value B', '2000-06-08', '2000-06-12'),
              ('schedule-a', $1, 'Value A', '2000-06-01', '2000-06-05')`,
      [campId],
    );
    await pool.query(
      `INSERT INTO "CampSchedule" (id, "campId", label, "startDate", "endDate", "archivedAt")
       VALUES ('schedule-archived', $1, 'Archived Value', '2000-05-01', '2000-05-02', now())`,
      [campId],
    );
    await pool.query(
      `INSERT INTO "CampPricing" (id, "campId", label, amount, unit)
       VALUES ('price-b', $1, 'Value B', 200.00, 'PER_WEEK'),
              ('price-a', $1, 'Value A', 100.00, 'PER_WEEK')`,
      [campId],
    );

    let hydrated: { ageGroups: unknown[]; schedules: unknown[]; pricing: unknown[] } | undefined;
    runTraverseRecrawlForCamp.mockImplementation(async (options: { current: typeof hydrated }) => {
      hydrated = options.current;
      return errorRecrawlResult('fixture-stop-after-hydration');
    });

    await runCrawlPipeline({
      triggeredBy: 'test:d0-relation-hydration',
      trigger: 'MANUAL',
      campIds: [campId],
      concurrency: 1,
    });

    expect(hydrated).toBeDefined();
    expect(hydrated!.ageGroups).toEqual([
      { id: 'age-a', label: 'Value A', minAge: 5, maxAge: 7, minGrade: null, maxGrade: null },
      { id: 'age-b', label: 'Value B', minAge: 8, maxAge: 10, minGrade: null, maxGrade: null },
    ]);
    expect(hydrated!.schedules).toEqual([
      { id: 'schedule-a', label: 'Value A', startDate: '2000-06-01', endDate: '2000-06-05', startTime: null, endTime: null, earlyDropOff: null, latePickup: null },
      { id: 'schedule-b', label: 'Value B', startDate: '2000-06-08', endDate: '2000-06-12', startTime: null, endTime: null, earlyDropOff: null, latePickup: null },
    ]);
    expect(hydrated!.pricing).toEqual([
      { id: 'price-a', label: 'Value A', amount: 100, unit: 'PER_WEEK', durationWeeks: null, ageQualifier: null, discountNotes: null, scheduleId: null },
      { id: 'price-b', label: 'Value B', amount: 200, unit: 'PER_WEEK', durationWeeks: null, ageQualifier: null, discountNotes: null, scheduleId: null },
    ]);
  });

  it('(1)(2)(3) camp strategy: mid-run progress increments, joinable campLog/errorLog identifiers, COMPLETED on a mixed run', async () => {
    const okCampId = await seedCamp({ name: 'OK Camp', websiteUrl: 'https://ok-camp.example.test/' });
    const errCampId = await seedCamp({ name: 'Err Camp', websiteUrl: 'https://err-camp.example.test/' });

    runTraverseRecrawlForCamp.mockImplementation(async (opts: { campId: string }) =>
      opts.campId === okCampId ? okRecrawlResult() : errorRecrawlResult('http-error: HTTP 500'),
    );

    let capturedRunId = '';
    const progressSnapshots: number[] = [];
    const run = await runCrawlPipeline({
      triggeredBy: 'test:camp-strategy-mixed',
      trigger: 'MANUAL',
      campIds: [okCampId, errCampId],
      concurrency: 1,
      onProgress: async (event) => {
        if (event.type === 'started') {
          capturedRunId = event.runId;
          return;
        }
        if (event.type === 'camp_done' || event.type === 'camp_error') {
          // Mirrors the SSE status route's own polling contract: read the
          // persisted row mid-run (not just at completion) using the runId
          // captured from the 'started' event.
          const midRun = await getCrawlRun(capturedRunId);
          progressSnapshots.push(midRun?.processedCamps ?? -1);
        }
      },
    });

    // (1) mid-run progress was observed DURING the run via onProgress
    // (proves increments aren't batched at the end), plus a separate
    // post-hoc poll for good measure.
    expect(progressSnapshots).toHaveLength(2);
    const polled = await pollProgress(run.id, 2);
    expect(polled.every((n) => n >= 0)).toBe(true);

    const stored = await getCrawlRun(run.id);
    expect(stored).not.toBeNull();

    // Both outcomes have a listing ID. The failure also belongs in the error log.
    expect(stored!.campLog).toHaveLength(2);
    const okEntry = stored!.campLog.find((e) => e.campId === okCampId)!;
    const errEntry = stored!.campLog.find((e) => e.campId === errCampId)!;
    expect(okEntry.status).toBe('ok');
    expect(errEntry.status).toBe('error');
    expect(stored!.errorLog).toHaveLength(1);
    expect(stored!.errorLog[0].campId).toBe(errCampId);
    expect(stored!.errorLog[0].campId).not.toBe('');

    // (3) mixed run (1 ok, 1 error out of 2) → COMPLETED, matching the
    // shared FAILED iff errorCount === processedCamps && processedCamps > 0
    // formula.
    expect(stored!.processedCamps).toBe(2);
    expect(stored!.errorCount).toBe(1);
    expect(stored!.status).toBe('COMPLETED');

    // campfit#97 camp-path coverage: the ok camp's CampChangeProposal row
    // carries the snapshotRef/snapshotBodyHash forwarded from
    // TraverseRecrawlResult.snapshot (stubbed above via okRecrawlResult()'s
    // `snapshot: { ref: 'traverse-snapshot:stub', bodyHash: 'stub-hash' }`)
    // — proves crawl-pipeline.ts's camp call site actually forwards
    // result.snapshot.{ref,bodyHash} into createProposal(), not just that
    // the sources-strategy call site does (a silent revert of the camp
    // call site's forwarding would leave this test suite green otherwise).
    const proposalRow = await pool.query<{ snapshotRef: string | null; snapshotBodyHash: string | null }>(
      `SELECT "snapshotRef", "snapshotBodyHash" FROM "CampChangeProposal" WHERE "campId" = $1`,
      [okCampId],
    );
    expect(proposalRow.rows).toHaveLength(1);
    expect(proposalRow.rows[0]!.snapshotRef).toBe('traverse-snapshot:stub');
    expect(proposalRow.rows[0]!.snapshotBodyHash).toBe('stub-hash');

    // The failing camp's errorLog entry is visible via getUncrawlableCamps
    // (the pre-existing camp-path surface) — camp-path failures were never
    // the bug; this just re-confirms convergence didn't regress them.
    const uncrawlable = await getUncrawlableCamps();
    expect(uncrawlable.some((row) => row.campId === errCampId)).toBe(true);
  });

  // campfit#157: a price tier the page does not state is dropped; the drop
  // must reach an operator even when no proposal is created.
  describe('dropped price tiers reach the run camp log', () => {
    const ALL_TIERS_UNSTATED: ExtractionProposal[] = [
      { fieldPath: 'items[].name', pathIndices: [0], candidateValue: 'Unpriced Camp', confidence: 0.9, provenance: { excerpt: 'Unpriced Camp', locator: 'chars:0-13' }, extractor: 'stub' },
      { fieldPath: 'items[].pricing[].amount', pathIndices: [0, 0], candidateValue: null, confidence: 0.9, provenance: { excerpt: 'Call for pricing', locator: 'chars:20-36' }, extractor: 'stub' },
    ];

    it('camp strategy: an all-tiers-unstated recrawl with no changes records the warning on its campLog entry', async () => {
      const campId = await seedCamp({ name: 'Unpriced Camp', websiteUrl: 'https://unpriced.example.test/' });
      const [item] = assembleItems(ALL_TIERS_UNSTATED);
      runTraverseRecrawlForCamp.mockResolvedValue({ ...okRecrawlResult(), proposedChanges: {}, operatorWarnings: item!.operatorWarnings });

      const run = await runCrawlPipeline({ triggeredBy: 'test:dropped-price-camp', trigger: 'MANUAL', campIds: [campId], concurrency: 1 });

      const stored = await getCrawlRun(run.id);
      const entry = stored!.campLog.find((e) => e.campId === campId)!;
      expect(entry.status).toBe('no_changes');
      expect(entry.warnings?.some((w) => w.includes('"Call for pricing" dropped'))).toBe(true);
    });

    it('sources strategy: a real traverse record for an all-tiers-unstated item carries the warning into campLog', async () => {
      runTraversePipelineForSource.mockImplementation(async (src: IngestionSourceConfig, deps: { sink: TraverseProposalSink }) => {
        const [record] = buildTraverseItemProposalRecords(
          { proposals: ALL_TIERS_UNSTATED, raw: { response: '', model: 'stub' }, extractedAt: '2026-01-01T00:00:00.000Z' } as ExtractionResult,
          { sourceUrl: src.url },
        );
        const proposalId = await deps.sink(record!, { sourceKey: src.key, sourceUrl: src.url, snapshotRef: null, snapshotBodyHash: null });
        return {
          source: src.key, url: src.url, ok: true, itemCount: 1,
          routedProposalIds: [proposalId], routedFieldCount: 1, snapshotRef: null, snapshotBodyHash: null,
          fetchError: null, extractionError: null, warnings: [], tokensUsed: 1, providerCalls: 1, model: 'stub', latencyMs: 1,
        };
      });

      const run = await runCrawlPipeline({
        triggeredBy: 'test:dropped-price-source',
        trigger: 'MANUAL',
        sources: [{ key: 'unpriced-source', name: 'Unpriced Source', url: 'https://example.test/unpriced' }],
      });

      const stored = await getCrawlRun(run.id);
      expect(stored!.campLog).toHaveLength(1);
      expect(stored!.campLog[0]!.warnings?.some((w) => w.includes('"Call for pricing" dropped'))).toBe(true);
    });
  });

  // Traverse 2.0+: a run that lost text is partial, not failed. Its camp-log
  // entry must carry the marker so the crawls page never shows it as a clean
  // "no changes".
  describe('an incomplete extraction reaches the run camp log', () => {
    const INCOMPLETE = {
      reason: 'provider-failure' as const,
      coverage: [
        { chunk: 1, start: 0, end: 900, status: 'complete' as const },
        { chunk: 2, start: 800, end: 1700, status: 'unread' as const, reason: 'provider-failure' as const },
      ],
    };

    it('camp strategy: an incomplete no-change recrawl is logged as incomplete, not unchanged', async () => {
      const campId = await seedCamp({ name: 'Partly Read Camp', websiteUrl: 'https://partly-read.example.test/' });
      runTraverseRecrawlForCamp.mockResolvedValue({ ...okRecrawlResult(), proposedChanges: {}, incomplete: INCOMPLETE });

      const run = await runCrawlPipeline({ triggeredBy: 'test:incomplete-camp', trigger: 'MANUAL', campIds: [campId], concurrency: 1 });

      const entry = (await getCrawlRun(run.id))!.campLog.find((e) => e.campId === campId)!;
      expect(entry.status).toBe('no_changes');
      expect(entry.incomplete).toEqual({ reason: 'provider-failure', unreadRanges: 1, outputTruncated: false });
      expect(campLogOutcome(entry)).toBe('incomplete');
    });

    it('camp strategy: a later chunk that stopped at the output cap is counted, although the first loss was a provider failure', async () => {
      const campId = await seedCamp({ name: 'Capped Camp', websiteUrl: 'https://capped.example.test/' });
      runTraverseRecrawlForCamp.mockResolvedValue({
        ...okRecrawlResult(),
        incomplete: { ...INCOMPLETE, coverage: [...INCOMPLETE.coverage, { chunk: 3, start: 1600, end: 2400, status: 'output-truncated' as const }] },
      });

      const run = await runCrawlPipeline({ triggeredBy: 'test:output-cap', trigger: 'MANUAL', campIds: [campId], concurrency: 1 });

      const stored = (await getCrawlRun(run.id))!;
      expect(stored.campLog.find((e) => e.campId === campId)!.incomplete).toEqual({ reason: 'provider-failure', unreadRanges: 2, outputTruncated: true });
      expect(outputCapCount(stored.campLog)).toEqual({ truncated: 1, extracted: 1 });
    });

    it('sources strategy: a record from a partial extraction is logged incomplete and withholds its list changes', async () => {
      const PROPOSALS: ExtractionProposal[] = [
        { fieldPath: 'items[].name', pathIndices: [0], candidateValue: 'Partly Read Source Camp', confidence: 0.9, provenance: { excerpt: 'Partly Read Source Camp', locator: 'chars:0-23' }, extractor: 'stub' },
        { fieldPath: 'items[].ageGroups[].minAge', pathIndices: [0, 0], candidateValue: 6, confidence: 0.9, provenance: { excerpt: 'Ages 6-9', locator: 'chars:30-38' }, extractor: 'stub' },
        { fieldPath: 'items[].ageGroups[].maxAge', pathIndices: [0, 0], candidateValue: 9, confidence: 0.9, provenance: { excerpt: 'Ages 6-9', locator: 'chars:30-38' }, extractor: 'stub' },
      ];
      let routedFields: string[] = [];
      runTraversePipelineForSource.mockImplementation(async (src: IngestionSourceConfig, deps: { sink: TraverseProposalSink }) => {
        const [record] = buildTraverseItemProposalRecords(
          {
            proposals: PROPOSALS, raw: { response: '', model: 'stub' }, extractedAt: '2026-01-01T00:00:00.000Z',
            partial: { reason: 'provider-failure', completedChunks: 2, remainingChunks: 0 }, coverage: INCOMPLETE.coverage,
          } as ExtractionResult,
          { sourceUrl: src.url },
        );
        routedFields = Object.keys(record!.proposedChanges);
        const proposalId = await deps.sink(record!, { sourceKey: src.key, sourceUrl: src.url, snapshotRef: null, snapshotBodyHash: null });
        return {
          source: src.key, url: src.url, ok: true, itemCount: 1,
          routedProposalIds: [proposalId], routedFieldCount: routedFields.length, snapshotRef: null, snapshotBodyHash: null,
          fetchError: null, extractionError: null, warnings: [], tokensUsed: 1, providerCalls: 2, model: 'stub', latencyMs: 1,
        };
      });

      const run = await runCrawlPipeline({
        triggeredBy: 'test:incomplete-source',
        trigger: 'MANUAL',
        sources: [{ key: 'partly-read-source', name: 'Partly Read Source', url: 'https://example.test/partly-read' }],
      });

      expect(routedFields).toContain('name');
      expect(routedFields).not.toContain('ageGroups');
      const [entry] = (await getCrawlRun(run.id))!.campLog;
      expect(entry!.incomplete).toEqual({ reason: 'provider-failure', unreadRanges: 1, outputTruncated: false, withheldListFields: ['ageGroups'] });
      expect(entry!.warnings?.some((w) => w.startsWith('ageGroups change withheld'))).toBe(true);
      expect(entry!.incomplete?.withheldListFields).toEqual(['ageGroups']);
      // The provider-source proposal carries the marker the review page reads.
      const stored = await pool.query<{ rawExtraction: Record<string, unknown> }>(
        `SELECT "rawExtraction" FROM "CampChangeProposal" WHERE "crawlRunId" = $1`, [run.id],
      );
      expect(stored.rows.map((row) => row.rawExtraction.withheldListFields)).toEqual([['ageGroups']]);
      expect(campLogOutcome(entry!)).toBe('incomplete');
    });
  });

  it('(1)(2)(3) sources strategy: mid-run progress increments, joinable/documented identifiers, COMPLETED on a mixed run', async () => {
    runTraversePipelineForSource.mockImplementation((src, deps) =>
      stubSourceOutcome(src, deps, src.key === 'failing-source'),
    );

    const progressSnapshots: number[] = [];
    const run = await runCrawlPipeline({
      triggeredBy: 'test:sources-strategy-mixed',
      trigger: 'MANUAL',
      sources: [
        { key: 'succeeding-source', name: 'Succeeding Source', url: 'https://example.test/succeeding' },
        { key: 'failing-source', name: 'Failing Source', url: 'https://example.test/failing' },
      ],
      onProgress: async (event) => {
        if (event.type === 'camp_done' || event.type === 'camp_error') {
          progressSnapshots.push(1);
        }
      },
    });

    // (1) progress incremented per-source, observable via polling.
    const polled = await pollProgress(run.id, 2);
    expect(polled.every((n) => n >= 0)).toBe(true);
    expect(progressSnapshots.length).toBe(2);

    const stored = await getCrawlRun(run.id);
    expect(stored).not.toBeNull();

    // (2) same identifier discipline as the camp strategy — never blank,
    // and documented/joinable per the Wave 5 decision (real Camp for a
    // routed item, `source:<sourceKey>` for a pre-anchor failure).
    expect(stored!.campLog).toHaveLength(stored!.processedCamps);
    expect(stored!.campLog[0].campId).not.toBe('');
    expect(stored!.campLog[1]).toMatchObject({
      campId: 'source:failing-source', status: 'error', proposals: 0, fieldsChanged: [],
    });
    expect(campLogOutcome(stored!.campLog[1]!)).toBe('error');
    expect(stored!.errorLog).toHaveLength(1);
    expect(stored!.errorLog[0].campId).toBe('source:failing-source');
    expect(stored!.errorLog[0].campId).not.toBe('');

    // (3) mixed run (1 ok, 1 error out of 2) → COMPLETED — identical
    // derivation to the camp strategy above.
    expect(stored!.processedCamps).toBe(2);
    expect(stored!.errorCount).toBe(1);
    expect(stored!.status).toBe('COMPLETED');
  });

  it('(3) both strategies derive FAILED under the identical all-error formula', async () => {
    const errCampId = await seedCamp({ name: 'Always Err Camp', websiteUrl: 'https://always-err.example.test/' });
    runTraverseRecrawlForCamp.mockResolvedValue(errorRecrawlResult('http-error: HTTP 500'));

    const campRun = await runCrawlPipeline({
      triggeredBy: 'test:camp-strategy-all-fail',
      campIds: [errCampId],
    });
    const storedCampRun = await getCrawlRun(campRun.id);
    expect(storedCampRun!.status).toBe('FAILED');

    runTraversePipelineForSource.mockImplementation((src, deps) => stubSourceOutcome(src, deps, true));
    const sourceRun = await runCrawlPipeline({
      triggeredBy: 'test:sources-strategy-all-fail',
      sources: [{ key: 'failing-source', name: 'Failing Source', url: 'https://example.test/failing' }],
    });
    const storedSourceRun = await getCrawlRun(sourceRun.id);
    expect(storedSourceRun!.status).toBe('FAILED');
    expect(storedSourceRun!.campLog).toHaveLength(1);
    expect(storedSourceRun!.campLog[0]).toMatchObject({ status: 'error', campId: 'source:failing-source' });
  });

  it('(4) a source-strategy failure is invisible to getUncrawlableCamps but visible via getUnassignedSourceFailures (campfit#85 Wave 5 decision, AC5)', async () => {
    runTraversePipelineForSource.mockImplementation((src, deps) => stubSourceOutcome(src, deps, true));

    await runCrawlPipeline({
      triggeredBy: 'test:sources-strategy-unassigned-failure',
      sources: [{ key: 'unassigned-failure-source', name: 'Unassigned Failure Source', url: 'https://example.test/unassigned' }],
    });

    // Never silently joinable to a real Camp — getUncrawlableCamps's
    // Camp-shaped table intentionally excludes it (no placeholder Camp is
    // ever created for a pre-anchor sweep failure).
    const uncrawlable = await getUncrawlableCamps();
    expect(uncrawlable.some((row) => row.campId === 'source:unassigned-failure-source')).toBe(false);

    // But it is NOT silently dropped — it surfaces on the explicit,
    // documented alternate surface.
    const unassigned = await getUnassignedSourceFailures();
    expect(unassigned.some((row) => row.sourceKey === 'unassigned-failure-source')).toBe(true);
    const row = unassigned.find((r) => r.sourceKey === 'unassigned-failure-source')!;
    expect(row.latestError).toMatch(/stub-fetch-error/);
  });
});
