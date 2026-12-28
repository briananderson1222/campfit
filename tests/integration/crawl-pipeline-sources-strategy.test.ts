/**
 * tests/integration/crawl-pipeline-sources-strategy.test.ts — campfit#85
 * (WS11 Slice 4) Wave 3 acceptance evidence for the additive `sources`
 * strategy on `runCrawlPipeline` (`lib/ingestion/crawl-pipeline.ts`).
 *
 * Exercises the NEW source-sweep branch against the real `TEST_DATABASE_URL`
 * (via `@/lib/db`'s shared pool, remapped by `global-setup.ts` — same
 * mechanism every other `tests/integration/**` file relies on), with no real
 * network involved: `@/lib/ingestion/resolve-extraction-provider` and
 * `@/lib/ingestion/traverse-snapshot-store` are stubbed at the import
 * boundary (mirrors `onboard-url-outcomes.test.ts`'s precedent — a real
 * datum/API-key dependency and a real filesystem write are both out of scope
 * for this suite), and `@/lib/ingestion/traverse-pipeline`'s
 * `runTraversePipelineForSource` is stubbed so this file isolates
 * `crawl-pipeline.ts`'s NEW per-source outcome-mapping/tracker-wiring logic
 * from traverse's own fetch/extract mechanics (already covered by
 * `scripts/test-traverse-replay.ts`/`scripts/test-recrawl-adapter.ts`).
 * `crawl-pipeline.ts` itself is never mocked — every `CrawlRun`/`Camp`/
 * `CampChangeProposal` assertion below goes through the real, converged
 * tracker against the real test DB.
 *
 * Plan acceptance (Wave 3 task, "A network-free structural/unit test..."):
 *  (a) exactly one CrawlRun created for a `sources` run.
 *  (b) progress increments after each source (not only at the end) — proven
 *      via the `onProgress` event stream's per-source `camp_processing`/
 *      `camp_done`/`camp_error` interleaving, not a single batched update.
 *  (c) a mix of a succeeding and a failing stub source produces two
 *      campLog entries and one errorLog entry, using a real/documented
 *      identifier convention (`sourceFailureCampId`, never `campId: ""`).
 *  (d) final status derivation (`FAILED` iff `errorCount === processedCamps
 *      && processedCamps > 0`, else `COMPLETED`) matches the camp path's
 *      existing formula, covering the mixed AND all-failing cases.
 */
import { createHash } from 'node:crypto';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { createStubProvider } from '../fixtures/traverse/stub-provider';
import { toIngestionReportEntry } from '@/lib/ingestion/ingestion-runner';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

// ── Import-boundary mocks (lib/ingestion/** source untouched — only the
// import is stubbed, mirroring onboard-url-outcomes.test.ts's convention) ──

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

const runTraversePipelineForSource = vi.fn();

vi.mock('@/lib/ingestion/traverse-pipeline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingestion/traverse-pipeline')>();
  return {
    ...actual,
    runTraversePipelineForSource: (...args: unknown[]) => runTraversePipelineForSource(...args),
  };
});

// campfit#134: `runLookoutCheck` would otherwise attempt a real network
// fetch — stubbed at the import boundary exactly like
// `runTraversePipelineForSource` above. `isLookoutUnchanged` (a pure
// function crawl-pipeline.ts also imports from this module) stays the REAL
// implementation via `importOriginal` passthrough, so `driftGate`'s
// `isLookoutUnchanged(checkResult)` call exercises real classification logic
// against whatever `CheckResult` shape this mock returns.
const runLookoutCheckMock = vi.fn();

vi.mock('@/lib/ingestion/lookout-check-adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingestion/lookout-check-adapter')>();
  return {
    ...actual,
    runLookoutCheck: (...args: unknown[]) => runLookoutCheckMock(...args),
  };
});

import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { getCrawlRun } from '@/lib/admin/crawl-repository';
import type { IngestionSourceConfig } from '@/lib/ingestion/sources';
import type { TraverseProposalSink } from '@/lib/ingestion/traverse-pipeline';

// ── Stub per-source outcomes ────────────────────────────────────────────────
//
// One deterministic "succeeding" source (routes exactly one item through the
// sink `runCrawlPipeline` builds — proving the sink's ensureAnchorCamp +
// createProposal + tracker wiring all fire for real against the test DB) and
// one "failing" source (whole-source fetch failure, before any item exists).
function stubSourceResult(
  src: IngestionSourceConfig,
  deps: { sink: TraverseProposalSink }
) {
  if (src.key === 'failing-source') {
    return {
      source: src.key,
      url: src.url,
      ok: false,
      itemCount: 0,
      routedProposalIds: [],
      routedFieldCount: 0,
      snapshotRef: null,
      snapshotBodyHash: null,
      fetchError: 'stub-fetch-error: connection refused',
      extractionError: null,
      warnings: [],
      tokensUsed: null,
      providerCalls: 0,
      model: null,
      latencyMs: 5,
    };
  }

  return (async () => {
    const proposalId = await deps.sink(
      {
        itemIndex: 0,
        itemName: src.key === 'unnamed' ? 'Untitled item 34' : src.key === 'checkout' ? 'Camp - Deposit' : `Stub Camp (${src.key})`,
        sourceUrl: src.url,
        proposedChanges: {
          name: { old: null, new: `Stub Camp (${src.key})`, confidence: 0.9, mode: 'populate' },
        },
        overallConfidence: 0.9,
        extractionModel: 'stub-extraction-provider',
        rawExtraction: { via: 'stub-source-result' },
        warnings: [],
      },
      { sourceKey: src.key, sourceUrl: src.url, snapshotRef: 'traverse-snapshot:stub', snapshotBodyHash: 'stub-body-hash' }
    );
    return {
      source: src.key,
      url: src.url,
      ok: true,
      itemCount: 1,
      routedProposalIds: [proposalId],
      routedFieldCount: 1,
      snapshotRef: 'traverse-snapshot:stub',
      snapshotBodyHash: 'stub-body-hash',
      fetchError: null,
      extractionError: null,
      warnings: [],
      tokensUsed: 100,
      providerCalls: 1,
      model: 'stub-extraction-provider',
      latencyMs: 10,
    };
  })();
}

let pool: Pool;

beforeAll(async () => {
  await assertTestDatabase();
  pool = getTestPool();
});

afterEach(async () => {
  await pool.query(`TRUNCATE "CrawlRun", "Camp" CASCADE`);
  vi.unstubAllEnvs();
  runTraversePipelineForSource.mockReset();
  runLookoutCheckMock.mockReset();
});

afterAll(async () => {
  await closeTestPool();
});

describe('runCrawlPipeline({ sources }) — additive source-sweep strategy (campfit#85 Wave 3)', () => {
  it('stops once before a sweep when hosted storage is unavailable', async () => {
    vi.stubEnv('CAMPFIT_ENV', 'production');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', undefined);
    await expect(runCrawlPipeline({
      triggeredBy: 'test:sweep-setup',
      sources: ['a', 'b'].map(key => ({ key, name: key, url: 'https://example.test/' + key })),
    })).rejects.toMatchObject({ reason: 'storage' });
    expect(runTraversePipelineForSource).not.toHaveBeenCalled();
    expect((await pool.query(`SELECT id FROM "CrawlRun" WHERE "triggeredBy" = 'test:sweep-setup'`)).rows).toEqual([]);
  });

  it('mutual exclusivity: fails loudly when both sources and campIds are set (never silently prefers one)', async () => {
    await expect(
      runCrawlPipeline({
        triggeredBy: 'test:mutual-exclusivity',
        sources: [{ key: 'a', name: 'A', url: 'https://example.test/a' }],
        campIds: ['some-camp-id'],
      })
    ).rejects.toThrow(/mutually exclusive/);
  });

  it('(a)(b)(c) a mixed succeeding+failing sweep: one CrawlRun, live per-source progress, joinable success campId, documented non-blank failure identifier', async () => {
    runTraversePipelineForSource.mockImplementation(stubSourceResult);

    const progressEvents: { type: string }[] = [];
    const run = await runCrawlPipeline({
      triggeredBy: 'test:sources-sweep-mixed',
      trigger: 'MANUAL',
      sources: [
        { key: 'succeeding-source', name: 'Succeeding Source', url: 'https://example.test/succeeding' },
        { key: 'failing-source', name: 'Failing Source', url: 'https://example.test/failing' },
      ],
      onProgress: (event) => {
        progressEvents.push(event as { type: string });
      },
    });

    // (a) exactly one CrawlRun row for this sweep.
    const { rows: countRows } = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM "CrawlRun" WHERE id = $1`,
      [run.id]
    );
    expect(countRows[0].count).toBe('1');

    // (b) progress incremented per-source, not only at the very end — the
    // event stream must interleave a processing/outcome pair for EACH
    // source (never a single batched "everything happened at once" shape).
    const types = progressEvents.map((e) => e.type);
    expect(types[0]).toBe('started');
    expect(types[types.length - 1]).toBe('completed');
    expect(types.filter((t) => t === 'camp_processing')).toHaveLength(2);
    expect(types).toContain('camp_done');
    expect(types).toContain('camp_error');
    // The done/error outcomes must appear BEFORE the run completes (proves
    // per-item persistence happened during the run, not batched at finish()).
    expect(types.indexOf('camp_done')).toBeLessThan(types.indexOf('completed'));
    expect(types.indexOf('camp_error')).toBeLessThan(types.indexOf('completed'));

    // (c) Every processed item has activity. Failures also have a matching error.
    const stored = await getCrawlRun(run.id);
    expect(stored).not.toBeNull();
    expect(stored!.campLog).toHaveLength(2);
    expect(stored!.campLog[1]).toMatchObject({
      status: 'error', campId: 'source:failing-source', error: stored!.errorLog[0].error, proposals: 0,
    });
    expect(stored!.campLog[0].status).toBe('ok');
    expect(stored!.campLog[0].campId).not.toBe('');
    expect(stored!.errorLog).toHaveLength(1);
    expect(stored!.errorLog[0].campId).not.toBe('');
    expect(stored!.errorLog[0].campId).toBe('source:failing-source');
    expect(stored!.errorLog[0].error).toMatch(/stub-fetch-error/);

    // The succeeding source's campId must be a REAL, joinable Camp row (the
    // whole point of ensureAnchorCamp — never an unresolvable placeholder).
    const { rows: campRows } = await pool.query(
      `SELECT id, slug, "lastVerifiedAt" FROM "Camp" WHERE id = $1`,
      [stored!.campLog[0].campId]
    );
    expect(campRows).toHaveLength(1);
    expect(campRows[0].slug).toBe('stub-camp-succeeding-source');
    expect(campRows[0].lastVerifiedAt).toBeNull();

    // (d) final status derivation: errorCount (1) !== processedCamps (2) → COMPLETED.
    expect(stored!.processedCamps).toBe(2);
    expect(stored!.errorCount).toBe(1);
    expect(stored!.newProposals).toBe(1);
    expect(stored!.status).toBe('COMPLETED');
    expect(stored!.totalCamps).toBe(2);
  });

  it('skips nameless items, prevents slug collisions and preserves open reviews', async () => {
    runTraversePipelineForSource.mockImplementation(stubSourceResult);
    const source = { key: 'valid', name: 'Valid', url: 'https://example.test/one' };
    const options = { triggeredBy: 'test:protect', sources: [source] };
    const first = await runCrawlPipeline({ ...options, sources: [{ ...source, key: 'unnamed' }, { ...source, key: 'checkout' }, source] });
    const stored = await getCrawlRun(first.id);
    expect(stored?.newProposals).toBe(1);
    expect(stored?.errorLog.map(entry => entry.error)).toEqual([
      expect.stringContaining('Missing program name.'), expect.stringContaining('Not a program heading.'),
    ]);
    expect((await pool.query('SELECT name FROM "Camp"')).rows).toEqual([{ name: 'Stub Camp (valid)' }]);
    await runCrawlPipeline(options);
    const other = await runCrawlPipeline({ ...options, sources: [{ ...source, url: 'https://other.test/' }] });
    expect((await getCrawlRun(other.id))?.errorLog[0].error).toContain('Listing inactive or source differs.');
    expect((await pool.query('SELECT status, "crawlRunId" FROM "CampChangeProposal"')).rows)
      .toEqual([{ status: 'PENDING', crawlRunId: first.id }]);
  });

  it.each([
    { scenario: 'clean', groups: [['Creek Camp']], kept: 1, errors: 0 },
    { scenario: 'mixed', groups: [['Creek Camp'], ['Geology Camp', 'Forest Camp']], kept: 1, errors: 1 },
    { scenario: 'all ambiguous', groups: [['Geology Camp', 'Forest Camp']], kept: 0, errors: 1 },
  ])('reports $scenario program groups even when every text range was read', async ({ groups, kept, errors }) => {
    const actual = await vi.importActual<typeof import('@/lib/ingestion/traverse-pipeline')>('@/lib/ingestion/traverse-pipeline');
    const source = { key: 'catalog', name: 'Summer programs', url: 'https://example.test/catalog' };
    const store = createInMemorySnapshotStore();
    const body = '<main>' + groups.flat().map(name => '<h2>' + name + '</h2>').join('') + '</main>';
    await store.put({
      sourceId: source.key, url: source.url, body, status: 200, contentType: 'html',
      fetchedAt: new Date().toISOString(), bodyHash: createHash('sha256').update(body).digest('hex'),
    });
    const provider = createStubProvider(groups.flatMap((names, i) => names.map(needle => ({
      fieldPath: 'items[' + i + '].name', candidateValue: needle, needle,
    }))));
    runTraversePipelineForSource.mockImplementation((src, deps) =>
      actual.runTraversePipelineForSource(src, { ...deps, store, provider, mode: 'replay', log: () => {} })
    );
    const reports: ReturnType<typeof toIngestionReportEntry>[] = [];
    const run = await runCrawlPipeline({
      triggeredBy: 'test:grouped-programs', sources: [source],
      onSourceResult: result => { reports.push(toIngestionReportEntry(result)); },
    });
    const stored = await getCrawlRun(run.id);
    expect(reports).toMatchObject([{ ok: errors === 0, itemsRouted: kept }]);
    expect(stored).toMatchObject({
      errorCount: errors, newProposals: kept, processedCamps: kept + errors, totalCamps: kept + errors,
      status: kept ? 'COMPLETED' : 'FAILED',
    });
    expect(stored!.campLog).toHaveLength(kept + errors);
    expect(stored!.campLog.filter(item => item.status === 'ok')).toHaveLength(kept);
    for (const item of stored!.campLog) {
      expect(item.coverage).toMatchObject({ ranges: 1, complete: 1, unread: 0, outputTruncated: 0 });
    }
    if (errors) expect(stored!.campLog.at(-1)).toMatchObject({
      status: 'error', campId: 'source:catalog', proposals: 0, error: stored!.errorLog[0].error,
    });
    expect(stored!.errorLog).toHaveLength(errors);
    if (errors) {
      expect(stored!.errorLog[0].error).toContain('ambiguous-multi-item');
      expect(stored!.errorLog[0].error).not.toMatch(/Geology Camp|Forest Camp/);
    }
    expect((await pool.query('SELECT name FROM "Camp"')).rows).toEqual(kept ? [{ name: 'Creek Camp' }] : []);
  });

  it.each([
    { second: 'Creek Camp', city: 'Exampleburg', conflict: true },
    { second: 'Creek Camp!', city: 'Exampleburg', conflict: true },
    { second: 'Creek Camp', city: 'Fictionalville', conflict: false },
    { second: 'Ridge Camp', city: 'Exampleburg', conflict: false },
  ])('checks locations before routing $second in $city', async ({ second, city, conflict }) => {
    const actual = await vi.importActual<typeof import('@/lib/ingestion/traverse-pipeline')>('@/lib/ingestion/traverse-pipeline');
    const source = { key: 'campuses', name: 'Summer programs', url: 'https://example.test/campuses' };
    const read = async (entries: string[][]) => {
      const store = createInMemorySnapshotStore();
      const body = '<main>' + entries.map(([name, town]) =>
        '<article><h2>' + name + '</h2><p>City: ' + town + '</p></article>').join('') + '</main>';
      await store.put({
        sourceId: source.key, url: source.url, body, status: 200, contentType: 'html',
        fetchedAt: new Date().toISOString(), bodyHash: createHash('sha256').update(body).digest('hex'),
      });
      const provider = createStubProvider(entries.flatMap(([name, town], i) => [
        { fieldPath: 'items[' + i + '].name', candidateValue: name, needle: name },
        { fieldPath: 'items[' + i + '].city', candidateValue: town, needle: 'City: ' + town },
      ]));
      runTraversePipelineForSource.mockImplementation((src, deps) =>
        actual.runTraversePipelineForSource(src, { ...deps, store, provider, mode: 'replay', log: () => {} })
      );
      const run = await runCrawlPipeline({
        triggeredBy: 'test:campuses', sources: [source],
        // The first location can match the database and disappear from the diff.
        currentByItemNames: async () => new Map([['Creek Camp', { city: 'Fictionalville' }]]),
      });
      return (await getCrawlRun(run.id))!;
    };
    const first = ['Creek Camp', 'Fictionalville'];
    const previous = await read([first]);
    const stored = await read([first, ['Forest Camp', 'Exampleburg'], [second, city]]);
    expect(stored.errorCount).toBe(conflict ? 1 : 0);
    expect(stored.newProposals).toBe(second === 'Ridge Camp' ? 2 : 1);
    expect(stored.campLog.some(item => item.campName === 'Forest Camp')).toBe(true);
    if (conflict) {
      expect(stored.campLog).toHaveLength(2);
      expect(stored.campLog[1]).toMatchObject({
        status: 'error', campId: 'source:campuses', proposals: 0, error: stored.errorLog[0].error,
      });
      expect(stored.errorLog[0].error).toContain('ambiguous-multi-item: Conflicting locations');
      expect(stored.errorLog[0].error).not.toMatch(/Creek|Fictionalville|Exampleburg/);
    }
    expect((await pool.query('SELECT status FROM "CampChangeProposal" WHERE "crawlRunId" = $1', [previous.id])).rows)
      .toEqual([{ status: 'PENDING' }]);
  });

  it('keeps coverage for a partial sweep without replacing the pending review', async () => {
    const source = { key: 'partial', name: 'Partial', url: 'https://example.test/partial' };
    const options = { triggeredBy: 'test:partial', sources: [source] };
    runTraversePipelineForSource.mockImplementation(stubSourceResult);
    const original = await runCrawlPipeline(options);
    runTraversePipelineForSource.mockImplementation((src, deps) => stubSourceResult(src, {
      sink: (record, meta) => deps.sink({
        ...record,
        incomplete: { reason: 'provider-failure', coverage: [
          { chunk: 1, start: 0, end: 5, status: 'complete' },
          { chunk: 2, start: 5, end: 9, status: 'unread', reason: 'provider-failure' },
        ] },
        withheldListFields: ['schedules'],
      }, meta),
    }));
    const next = await runCrawlPipeline(options);
    const stored = await getCrawlRun(next.id);
    expect(stored).toMatchObject({ newProposals: 0, errorCount: 0, processedCamps: 1 });
    expect(stored!.campLog).toMatchObject([{
      status: 'review_preserved', fieldsChanged: [], proposals: 0,
      coverage: { ranges: 2, complete: 1, unread: 1, outputTruncated: 0 },
      incomplete: { reason: 'provider-failure', unreadRanges: 1, withheldListFields: ['schedules'] },
    }]);
    expect((await pool.query('SELECT status, "crawlRunId" FROM "CampChangeProposal"')).rows)
      .toEqual([{ status: 'PENDING', crawlRunId: original.id }]);
  });

  it('(d) all-failing sweep derives FAILED, matching the camp path\'s existing formula', async () => {
    runTraversePipelineForSource.mockImplementation(stubSourceResult);

    const run = await runCrawlPipeline({
      triggeredBy: 'test:sources-sweep-all-fail',
      trigger: 'MANUAL',
      sources: [
        { key: 'failing-source', name: 'Failing Source One', url: 'https://example.test/failing-1' },
        { key: 'failing-source', name: 'Failing Source Two', url: 'https://example.test/failing-2' },
      ],
    });

    const stored = await getCrawlRun(run.id);
    expect(stored).not.toBeNull();
    expect(stored!.processedCamps).toBe(2);
    expect(stored!.errorCount).toBe(2);
    expect(stored!.status).toBe('FAILED');
    expect(stored!.errorLog).toHaveLength(2);
    expect(stored!.errorLog.every((e) => e.campId === 'source:failing-source')).toBe(true);
  });

  it.each([{ maxPages: 6 }, { maxDepth: 1 }, { render: true }])('never skips linked or rendered schedules based on the seed page %j', async options => {
    runLookoutCheckMock.mockResolvedValue({ kind: 'unchanged-304' });
    runTraversePipelineForSource.mockImplementation(stubSourceResult);
    await runCrawlPipeline({
      triggeredBy: 'test:linked-schedules', trigger: 'MANUAL', driftGate: true,
      sources: [{ key: 'linked', name: 'Linked', url: 'https://example.test/linked', ...options }],
    });
    expect(runLookoutCheckMock).not.toHaveBeenCalled();
    expect(runTraversePipelineForSource).toHaveBeenCalledTimes(1);
  });

  it.each([{ kind: 'network', robotsUnavailable: true }, { kind: 'robots-denied' }])(
    'records a failed provider check without another read when rules stop it (%j)', async error => {
      runLookoutCheckMock.mockResolvedValue({ kind: 'error', origin: 'forage', error });
      const run = await runCrawlPipeline({
        triggeredBy: 'test:rules', trigger: 'MANUAL', driftGate: true,
        sources: [{ key: 'fixture', name: 'Fixture', url: 'https://example.test/list' }],
      });
      expect(runLookoutCheckMock).toHaveBeenCalledTimes(1);
      expect(runTraversePipelineForSource).not.toHaveBeenCalled();
      expect(await getCrawlRun(run.id)).toMatchObject({
        status: 'FAILED', processedCamps: 1, errorCount: 1, newProposals: 0,
        campLog: [{ campId: 'source:fixture', status: 'error', proposals: 0 }],
        errorLog: [{ campId: 'source:fixture', error: expect.stringContaining('robots.txt') }],
      });
    },
  );

  it('campfit#134 driftGate: an authoritative unchanged-304 CHECK skips extraction entirely (no runTraversePipelineForSource call, zero proposals, a no_changes campLog outcome)', async () => {
    // Only an authoritative server 304 (validator match) is render-independent
    // and safe to skip on — see the crawl-pipeline.ts driftGate comment.
    runLookoutCheckMock.mockResolvedValue({
      kind: 'unchanged-304',
      sourceId: 'agg:fixture:drift-source',
      sourceUrl: 'https://example.test/drift-source',
      checkedAt: '2026-07-11T00:00:00.000Z',
      warnings: [],
      snapshotRef: 'traverse-snapshot:stub-304',
    });

    const run = await runCrawlPipeline({
      triggeredBy: 'test:sources-sweep-drift-gate',
      trigger: 'MANUAL',
      driftGate: true,
      sources: [
        { key: 'agg:fixture:drift-source', name: 'Drift Source', url: 'https://example.test/drift-source' },
      ],
    });

    // The CHECK was consulted, and — since it's an authoritative 304 — extraction never ran.
    expect(runLookoutCheckMock).toHaveBeenCalledTimes(1);
    expect(runTraversePipelineForSource).not.toHaveBeenCalled();

    // No CampChangeProposal/Camp row was created — nothing was ever routed.
    const { rows: proposalRows } = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM "CampChangeProposal"`
    );
    expect(proposalRows[0].count).toBe('0');

    const stored = await getCrawlRun(run.id);
    expect(stored).not.toBeNull();
    // recordItemOutcome({ status: 'no_changes', ... }) lands in campLog, not
    // errorLog (only status: 'error' pushes to errorLog — crawl-run-tracker.ts).
    expect(stored!.campLog).toHaveLength(1);
    expect(stored!.campLog[0].status).toBe('no_changes');
    expect(stored!.campLog[0].campId).toBe('source:agg:fixture:drift-source');
    expect(stored!.errorLog).toHaveLength(0);
    expect(stored!.newProposals).toBe(0);
    expect(stored!.status).toBe('COMPLETED');
  });

  it('campfit#134 driftGate: an unchanged-HASH CHECK does NOT skip — extraction still runs (JS-shell safety: a byte-identical plain fetch cannot prove rendered content is unchanged)', async () => {
    // The safety-critical property behind the campfit#134 HIGH fix: a plain
    // fetch `unchanged-hash` must fall through to the shell-aware extraction,
    // NEVER skip — otherwise an invariant JS-shell provider page would be
    // skipped permanently after the first run.
    runLookoutCheckMock.mockResolvedValue({
      kind: 'unchanged-hash',
      sourceId: 'succeeding-source',
      sourceUrl: 'https://example.test/succeeding',
      checkedAt: '2026-07-11T00:00:00.000Z',
      warnings: [],
      priorSnapshotRef: 'traverse-snapshot:stub-prior',
      currentSnapshotRef: 'traverse-snapshot:stub-current',
    });
    runTraversePipelineForSource.mockImplementation(stubSourceResult);

    const run = await runCrawlPipeline({
      triggeredBy: 'test:sources-sweep-drift-gate-hash',
      trigger: 'MANUAL',
      driftGate: true,
      sources: [
        { key: 'succeeding-source', name: 'Succeeding Source', url: 'https://example.test/succeeding' },
      ],
    });

    // CHECK ran and returned unchanged-hash, but extraction STILL ran (not skipped).
    expect(runLookoutCheckMock).toHaveBeenCalledTimes(1);
    expect(runTraversePipelineForSource).toHaveBeenCalledTimes(1);

    // The stub routes a real item with a non-empty diff, so a proposal WAS created.
    const stored = await getCrawlRun(run.id);
    expect(stored).not.toBeNull();
    expect(stored!.campLog).toHaveLength(1);
    expect(stored!.campLog[0].status).toBe('ok');
    expect(stored!.newProposals).toBe(1);
    expect(stored!.status).toBe('COMPLETED');
  });

  it('campfit#134 driftGate: absent (default off) still calls runTraversePipelineForSource for every source — the curated INGESTION_SOURCES sweep is unchanged', async () => {
    runTraversePipelineForSource.mockImplementation(stubSourceResult);

    await runCrawlPipeline({
      triggeredBy: 'test:sources-sweep-no-drift-gate',
      trigger: 'MANUAL',
      sources: [
        { key: 'succeeding-source', name: 'Succeeding Source', url: 'https://example.test/succeeding' },
      ],
    });

    expect(runLookoutCheckMock).not.toHaveBeenCalled();
    expect(runTraversePipelineForSource).toHaveBeenCalledTimes(1);
  });
});

it('a domain hold excludes a source before drift checks and does not claim a successful all-held run', async () => {
  vi.stubEnv('CAMPFIT_PAUSED_HOSTS', 'example.test');
  runTraversePipelineForSource.mockImplementation(stubSourceResult);
  const paused = { key: 'held', name: 'Held', url: 'https://www.example.test/list' };
  const active = { key: 'active', name: 'Active', url: 'https://other.test/' };
  const options = { triggeredBy: 'test:source-hold', sources: [paused] };
  await expect(runCrawlPipeline(options)).rejects.toThrow(/paused/);
  expect(runLookoutCheckMock).not.toHaveBeenCalled();
  expect(runTraversePipelineForSource).not.toHaveBeenCalled();
  expect((await pool.query('SELECT id FROM "CrawlRun" WHERE "triggeredBy"=$1', [options.triggeredBy])).rowCount).toBe(0);
  await runCrawlPipeline({ ...options, sources: [paused, active] });
  expect(runTraversePipelineForSource.mock.calls.map(([s]) => s.key)).toEqual(['active']);
});
