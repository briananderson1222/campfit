/**
 * A real crawl, end to end, in the shape a live run produced: the crawl
 * pipeline the cron calls, the real Relay extraction provider (only the model
 * runtime replays a recorded answer), the real recrawl adapter, proposal write,
 * Survey review and apply against a throwaway Postgres.
 *
 * Each block is one defect a live crawl exposed. The page, the model answer and
 * the request noise come from tests/fixtures/real-crawl.
 */
import { classifyError } from '@/lib/admin/crawl-error-kind';
import { POST as providerRecrawl } from '@/app/api/admin/providers/[providerId]/crawl/route';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createInMemorySnapshotStore, parseSnapshotSourceRef, type SnapshotStore } from '@kontourai/traverse/fetch';
import type { ExtractionProvider } from '@kontourai/traverse';

import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { measured } from '@/lib/ingestion/meter-extraction';
import { createRelayExtractionProvider } from '@kontourai/traverse/relay';
import { createReplayProvider, createReplayRuntime, listingHtml, loadModelOutput, type ReplayRuntime } from '../fixtures/real-crawl/replay';

const fixture = vi.hoisted(() => ({
  proposals: [] as unknown[],
  html: '',
  /** Every model request of the current test, across runs. */
  runtimes: [] as { requests: unknown[] }[],
  cutoff: false,
  providerFails: false,
  /** The model call itself fails, after the meter counted it. */
  modelFails: false,
  setupFails: false,
  /** Every provider call after the first fails: a multi-chunk page is read only in part. */
  failAfterFirstCall: false,
  /** Model the replay runtime reports; part of the provider's identity. */
  model: 'gpt-6.1-sol',
  /** Extra oracle responses tried before the default 200. */
  responses: [] as Record<string, unknown>[],
  store: null as unknown,
}));

vi.mock('@/lib/ingestion/resolve-extraction-provider', () => ({
  resolveExtractionProvider: (focused=false,maxTokens=4096) => {
    if (fixture.setupFails) throw Object.assign(new Error('private fixture detail'), { code: 'MISSING_ENV' });
    const runtime = createReplayRuntime(fixture.proposals, fixture.model);
    const provider = createRelayExtractionProvider({maxTokens, runtime:measured({
      ...runtime, async invoke(request) {
        if (fixture.modelFails) throw new Error('fixture: model unavailable');
        const result = await runtime.invoke(request);
        return fixture.cutoff ? {...result,stopReason:'max_tokens'} : result;
      }
    })});
    fixture.runtimes.push(runtime as ReplayRuntime);
    let calls = 0;
    const failing: ExtractionProvider = {
      ...provider,
      extract: async (input) => {
        calls += 1;
        if (fixture.providerFails || (fixture.failAfterFirstCall && calls > 1)) throw new Error('fixture: provider unavailable');
        return provider.extract(input);
      },
    };
    return { provider: fixture.providerFails || fixture.failAfterFirstCall ? failing : provider, ref: 'replay', datumProvider: 'codex', model: fixture.model, maxTokens };
  },
}));

// One store for the crawl and for the apply path's citation check.
vi.mock('@/lib/ingestion/traverse-snapshot-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ingestion/traverse-snapshot-store')>()),
  createCampfitSnapshotStore: () => (fixture.store ??= createInMemorySnapshotStore()),
}));

// The real adapter; the page is served by the egress fixture oracle.
vi.mock('@/lib/ingestion/traverse-recrawl-adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingestion/traverse-recrawl-adapter')>();
  return {
    ...actual,
    runTraverseRecrawlForCamp: (options: Parameters<typeof actual.runTraverseRecrawlForCamp>[0]) =>
      actual.runTraverseRecrawlForCamp({
        ...options,
        fetchOptions: {
          ...options.fetchOptions,
          sleep: async () => {},
          egressResolver: async () => [{ address: '93.184.216.34', family: 4 }],
          egressResponseOracle: {
            responses: [
              { urlSuffix: '/robots.txt', body: 'User-agent: *\nDisallow:', headers: { 'content-type': 'text/plain' }, repeat: true },
              ...fixture.responses,
              { body: fixture.html, headers: { 'content-type': 'text/html; charset=utf-8' }, repeat: true },
            ],
          },
        } as never,
      }),
  };
});

const { requireAdminAccessMock } = vi.hoisted(() => ({ requireAdminAccessMock: vi.fn() }));
vi.mock('@/lib/admin/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin/access')>()),
  requireAdminAccess: requireAdminAccessMock,
}));

import { buildReviewSessionEvents, type ReviewQueueSessionState } from '@kontourai/survey/review-workbench';
import { getPool as getProductionPool } from '@/lib/db';
import { runCrawlPipeline, skipEligibleFingerprint } from '@/lib/ingestion/crawl-pipeline';
import { SNAPSHOT_STORE_ROOT } from '@/lib/ingestion/traverse-snapshot-store';
import {
  applyBatchAcceptedClaims,
  applyProposalReview,
  ReviewApplyCitationError,
  ReviewApplyValueError,
} from '@/lib/admin/review-apply';
import { runTraverseRecrawlForCamp } from '@/lib/ingestion/traverse-recrawl-adapter';
import { addCasesFromReviews, createRun, EvalRequestError, evalOverview, evalRunDetail, runEvaluation, setCaseRetired, stopRun } from '@/lib/admin/evals';
import { createProposal, getCampProposalHistoryBatch, getProposal, rejectCurrentProposal, updateProposalStatus } from '@/lib/admin/review-repository';
import { updateAdminCampFields } from '@/lib/admin/camp-repository';
import { CrawlSchemaOutdatedError, failStaleCrawlRuns, getCrawlRun } from '@/lib/admin/crawl-repository';
import { resolveCrawlCandidates } from '@/lib/admin/crawl-priority';
import { replaceSurveyReviewEvents } from '@/lib/admin/survey-review-events';
import { getOrCreateSurveyReviewSessionForProposal } from '@/lib/admin/survey-review-sessions';
import { loadCampTrustDisplays } from '@/lib/admin/trust-display-read';
import { loadClaimBundle } from '@/lib/admin/claim-store';
import { resolveCitationText } from '@/lib/admin/citation-text';
import { isBatchSelectableFieldClaim } from '@/lib/admin/proposal-classification';
import { resolveReviewExcerpt } from '@/lib/admin/review-excerpt-resolution';
import { resolveProposalSnapshot } from '@/lib/admin/shadow-auto-accept-read';
import { storedDroppedEntries, storedRefusedValues } from '@/lib/admin/proposal-extraction-status';
import { campLogHeldBackLabel, campLogModelLine, campLogOutcomeNote } from '@/app/admin/crawls/camp-log-view';
import { campfitVocabulary } from '@/lib/trust-vocabulary';
import type { CampChangeProposal } from '@/lib/admin/types';
import { POST as approveRoute } from '@/app/api/admin/review/[id]/approve/route';
import { POST as recrawlRoute } from '@/app/api/admin/camps/[campId]/crawl/route';
import { GET as cronRoute } from '@/app/api/cron/crawl/route';
import { getStaffCrawl } from '@/lib/admin/staff-crawl';
import { readNextStaffCrawl } from '@/lib/admin/staff-crawl-worker';

const REVIEWER = 'reviewer@campfit.test';
const CAMP_NAME = 'Pine Ridge Camps';
const CAMP_URL = 'https://pineridge.example.test/dates-rates';
const recorded = loadModelOutput();
// The legacy recording contains three names without row membership. Keep
// that answer intact for the ambiguity test. Exercise the review lifecycle
// separately with just the page-level fields and no proposed program names.
const listingFields = recorded.programs.filter(p => (p as { fieldPath: string }).fieldPath !== 'items[].name');

async function seedCamp(slug = 'pine-ridge-camps', name = CAMP_NAME): Promise<string> {
  const camp = await getTestPool().query<{ id: string }>(
    `INSERT INTO "Camp" (slug, name, "campType", category, description, city, neighborhood, "websiteUrl", "communitySlug", "registrationStatus")
     VALUES ($1, $2, 'SLEEPAWAY', 'NATURE', 'Ranch camps in the mountains.', 'Florissant', 'Teller County', $3, 'denver', 'OPEN') RETURNING id`,
    [slug, name, CAMP_URL],
  );
  return camp.rows[0]!.id;
}

async function seedRun(): Promise<string> {
  const run = await getTestPool().query<{ id: string }>(
    `INSERT INTO "CrawlRun" ("triggeredBy", trigger, "totalCamps", status, "completedAt") VALUES ('test:real-crawl', 'MANUAL', 1, 'COMPLETED', now()) RETURNING id`,
  );
  return run.rows[0]!.id;
}

async function crawl(campIds: string[], options: Partial<Parameters<typeof runCrawlPipeline>[0]> = {}) {
  const run = await runCrawlPipeline({
    triggeredBy: 'test:real-crawl', trigger: 'SCHEDULED', campIds, concurrency: 1, ...options,
    fetchOptions: { sleep: async () => {}, ...options.fetchOptions },
  });
  const stored = (await getCrawlRun(run.id))!;
  return { run, stored, entry: (campId: string) => stored.campLog.find((e) => e.campId === campId)! };
}

async function proposalsFor(campId: string): Promise<CampChangeProposal[]> {
  const rows = await getTestPool().query<{ id: string }>(`SELECT id FROM "CampChangeProposal" WHERE "campId" = $1 ORDER BY "createdAt"`, [campId]);
  return Promise.all(rows.rows.map(async (row) => (await getProposal(row.id))!));
}

async function openSession(proposal: CampChangeProposal) {
  const session = await getOrCreateSurveyReviewSessionForProposal(proposal, { actorId: REVIEWER });
  const events = buildReviewSessionEvents({
    ...(session.snapshot as ReviewQueueSessionState),
    decisionsByItemName: Object.fromEntries(session.snapshot.items.map((item) => [item.metadata.name, 'accept-proposed' as const])),
  });
  await replaceSurveyReviewEvents({ proposalId: proposal.id, reviewSessionId: session.id, proposal, events, actorEmail: REVIEWER });
  return session;
}

async function approveAll(proposal: CampChangeProposal) {
  const session = await openSession(proposal);
  return applyProposalReview({ proposalId: proposal.id, reviewSessionId: session.id, reviewer: REVIEWER, keepPending: false });
}

async function campRow(campId: string) {
  const { rows } = await getTestPool().query(
    `SELECT name, "applicationUrl", "campTypes", "registrationStatus", "lastCrawledAt", "lastCrawlAttemptAt", "lastVerifiedAt",
            "dataConfidence", "lastExtractedContentDigest" FROM "Camp" WHERE id = $1`,
    [campId],
  );
  return rows[0]!;
}

async function listRows(campId: string) {
  const pool = getTestPool();
  const sessions = await pool.query(`SELECT "startDate"::text AS start, "endDate"::text AS "end" FROM "CampSchedule" WHERE "campId" = $1 AND "archivedAt" IS NULL ORDER BY "startDate", "endDate"`, [campId]);
  const prices = await pool.query(`SELECT amount::float AS amount, unit FROM "CampPricing" WHERE "campId" = $1 ORDER BY amount`, [campId]);
  const ages = await pool.query(`SELECT "minAge", "maxAge" FROM "CampAgeGroup" WHERE "campId" = $1 ORDER BY "minAge"`, [campId]);
  return { sessions: sessions.rows, prices: prices.rows, ages: ages.rows };
}

function modelRequests(): number {
  return fixture.runtimes.reduce((sum, runtime) => sum + runtime.requests.length, 0);
}

beforeAll(async () => { await assertTestDatabase(); });
afterEach(async () => {
  fixture.proposals = [];
  fixture.html = '';
  fixture.runtimes = [];
  fixture.cutoff = false;
  fixture.providerFails = false;
  fixture.modelFails = false;
  fixture.setupFails = false;
  fixture.failAfterFirstCall = false;
  fixture.model = 'gpt-6.1-sol';
  vi.useRealTimers();
  fixture.responses = [];
  fixture.store = null;
  requireAdminAccessMock.mockReset();
  const pool = getTestPool();
  await pool.query(`DROP TRIGGER IF EXISTS block_proposal_insert ON "CampChangeProposal"`);
  await pool.query(`ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "lastCrawlAttemptAt" TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS "lastExtractedContentDigest" TEXT`);
  // Back to the migration defaults: another suite asserts them, and file order varies.
  await pool.query(`UPDATE "CrawlSchedule" SET "responseBudget"=-1, enabled = false, priority = 'stale', "batchSize" = 5, "updatedBy" = NULL`);
  delete process.env.TRAVERSE_CHUNK_SIZE;
  delete process.env.CRON_SECRET;
  await pool.query(`TRUNCATE "Camp" RESTART IDENTITY CASCADE;`);
  // A crawl links the camp to a provider it creates; other suites count providers.
  await pool.query(`TRUNCATE "Provider" RESTART IDENTITY CASCADE;`);
  await pool.query(`TRUNCATE "CrawlRun", "EvalCase", "EvalRun", "StaffCrawl" RESTART IDENTITY CASCADE;`);
  await pool.query(`TRUNCATE "SurfaceClaimDefinition", "SurfaceVerificationPolicy", "SurfaceClaimGroup" RESTART IDENTITY CASCADE;`);
});
afterAll(async () => { await closeTestPool(); await getProductionPool().end(); });

it('learns from a cutoff without an extra request and changes the next limit only after opt-in', async () => {
  const id = await seedCamp();
  fixture.html = listingHtml();
  fixture.proposals = listingFields;
  fixture.cutoff = true;
  const first = await crawl([id]);
  expect(first.entry(id).budget).toMatchObject({mode:'learn',limit:4096,cutoffs:1,calls:1,recommendation:8192});
  expect(campLogModelLine(first.entry(id))).toContain('suggested next limit 8192');
  const second = await crawl([id],{forceExtract:true});
  expect(second.entry(id).budget).toMatchObject({mode:'learn',limit:4096,cutoffs:1,calls:1});
  fixture.cutoff = false;
  await getTestPool().query(`UPDATE "CrawlSchedule" SET "responseBudget"=0`);
  const third = await crawl([id],{forceExtract:true});
  expect(third.entry(id).budget).toMatchObject({mode:'auto',limit:8192,cutoffs:0,calls:1,peak:409});
  expect(fixture.runtimes.flatMap(r=>r.requests).map(r=>(r as {maxOutputTokens:number}).maxOutputTokens))
    .toEqual([4096,4096,8192]);
});

it('reads a page in smaller parts once its whole answer is cut off at the largest limit', async () => {
  const id = await seedCamp();
  await getTestPool().query(`UPDATE "CrawlSchedule" SET "responseBudget"=0`);
  fixture.html = listingHtml();
  fixture.proposals = listingFields;
  fixture.cutoff = true;
  const read = (await crawl([id])).entry(id);
  // A page with no history starts with the largest limit, then is read again in two parts. No further try.
  expect(fixture.runtimes.flatMap(r=>r.requests).map(r=>(r as {maxOutputTokens:number}).maxOutputTokens))
    .toEqual([16384,16384,16384]);
  expect(read.budget).toMatchObject({mode:'auto',limit:16384,partSize:1200,raisedFrom:[16384],calls:3});
  expect(campLogModelLine(read)).toContain('asked again after a cut-off at 16384 · read in parts of 1,200 characters');
});

it('asks again with the most room when a limit the page had earned cuts its answer off', async () => {
  const id = await seedCamp();
  fixture.html = listingHtml();
  fixture.proposals = listingFields;
  fixture.cutoff = true;
  // A logged read cut off at 4,096 puts this page's next limit at 8,192.
  await crawl([id]);
  await getTestPool().query(`UPDATE "CrawlSchedule" SET "responseBudget"=0`);
  const read = (await crawl([id],{forceExtract:true})).entry(id);
  // 8,192 from its history, then the largest, then the largest again in two parts.
  expect(fixture.runtimes.flatMap(r=>r.requests).map(r=>(r as {maxOutputTokens:number}).maxOutputTokens))
    .toEqual([4096,8192,16384,16384,16384]);
  expect(read.budget).toMatchObject({mode:'auto',limit:16384,partSize:1200,raisedFrom:[8192,16384],calls:4});
  expect(campLogModelLine(read)).toContain('asked again after a cut-off at 8192, 16384 · read in parts of 1,200 characters');
});

it('rechecks only expired facts, logs their spend without learning from it, and leaves the next full read to extract', async () => {
  const { budgetHistory } = await import('@/lib/admin/budget-history');
  const pool = getTestPool();
  const id = await seedCamp();
  fixture.html = listingHtml();
  fixture.proposals = listingFields;
  await pool.query(`UPDATE "CrawlSchedule" SET "responseBudget"=0`);
  const recheck = () => crawl([id], { dueOnly: true, factRechecks: new Map([[id, { url: CAMP_URL, facts: ['pricing'] }]]) });
  // Each focused attempt below must be due on its own.
  const again = async () => {
    await pool.query(`DELETE FROM "CampChangeProposal" WHERE "campId"=$1`, [id]);
    await pool.query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=NULL,"lastCrawledAt"=NULL WHERE id=$1`, [id]);
  };
  // Provider matching suggests a candidate for an unlinked site.
  const { parseDomain } = await import('@/lib/admin/onboarding-validation');
  const domain = parseDomain(CAMP_URL);
  await pool.query(`DELETE FROM "ProviderCandidate" WHERE domain=$1`, [domain]);
  const providers = async () => (await pool.query<{ n: number }>(
    `SELECT (SELECT count(*) FROM "Provider")+(SELECT count(*) FROM "ProviderCandidate" WHERE domain=$1) AS n`, [domain])).rows[0]!.n;

  // A focused answer that hit its length limit: usage is logged, but it
  // suggests nothing and teaches the full read nothing.
  fixture.cutoff = true;
  const cut = (await recheck()).entry(id);
  expect(cut).toMatchObject({ facts: ['pricing'], budget: { mode: 'auto', limit: 16384, focused: false, calls: 1, cutoffs: 1, tokens: 409 } });
  expect(cut.budget!.recommendation).toBeUndefined();
  expect(campLogModelLine(cut)).not.toContain('suggested next limit');
  expect(await budgetHistory()).toEqual([]);
  fixture.cutoff = false;

  // A failed focused attempt still reports its model calls.
  await again();
  fixture.modelFails = true;
  const failed = (await recheck()).entry(id);
  expect(failed).toMatchObject({ status: 'error', facts: ['pricing'] });
  expect(failed.budget!.calls).toBeGreaterThan(0);
  expect(failed.budget!.errors).toBe(failed.budget!.calls);
  expect(await budgetHistory()).toEqual([]);
  fixture.modelFails = false;

  // A clean focused read asks for pricing plus the matching context only,
  // proposes only pricing with its citation, and changes no identity.
  await again();
  const before = modelRequests();
  const focused = (await recheck()).entry(id);
  expect(focused).toMatchObject({ status: 'ok', facts: ['pricing'], fieldsChanged: ['pricing'],
    budget: { mode: 'auto', limit: 16384, calls: 1, cutoffs: 0, tokens: 409 } });
  expect((focused as { providerAction?: string }).providerAction).toBeUndefined();
  const asked = fixture.runtimes.flatMap((r) => r.requests).slice(before);
  expect(asked).toHaveLength(1);
  const tools = JSON.stringify((asked[0] as { tools: unknown }).tools);
  expect(tools).toContain('items[].pricing[].amount');
  for (const other of ['items[].ageGroups', 'items[].schedules', 'items[].description', 'items[].registrationStatus'])
    expect(tools).not.toContain(other);
  const [proposal, ...rest] = await proposalsFor(id);
  expect(rest).toEqual([]);
  expect(proposal!.status).toBe('PENDING');
  expect(Object.keys(proposal!.proposedChanges)).toEqual(['pricing']);
  const raw = proposal!.rawExtraction as { factScope?: string[]; proposals: { fieldPath: string }[] };
  expect(raw.factScope).toEqual(['pricing']);
  expect(raw.proposals.some((p) => p.fieldPath.includes('.pricing['))).toBe(true);
  expect(raw.proposals.every((p) => /^items\[\d*\]\.(applicationUrl$|pricing\[)/.test(p.fieldPath))).toBe(true);
  const pricing = proposal!.proposedChanges.pricing!;
  expect(pricing.excerpt).toContain('$3,850');
  const parsed = parseSnapshotSourceRef(proposal!.snapshotRef!)!;
  const snapshot = (await (fixture.store as SnapshotStore).get(parsed.sourceId, parsed.bodyHash))!;
  const citation = resolveCitationText({ snapshotRef: proposal!.snapshotRef!, snapshot, preparedArtifact: proposal!.rawExtraction.preparedArtifact });
  expect(citation.ok).toBe(true);
  expect(resolveReviewExcerpt(pricing.excerpt!, (citation as { text: string }).text, pricing.locator).state).toBe('verified');
  expect((await campRow(id)).lastExtractedContentDigest).toBeNull();
  expect((await pool.query(`SELECT "providerId" FROM "Camp" WHERE id=$1`, [id])).rows[0]!.providerId).toBeNull();
  expect(Number(await providers())).toBe(0);
  expect(await budgetHistory()).toEqual([]);

  // The next routine full read is not skipped as unchanged, starts where a page
  // with no history starts (the focused cutoff taught it nothing) and reads everything.
  const full = (await crawl([id])).entry(id);
  expect(modelRequests()).toBe(before + 2);
  expect(full.skipped).toBeUndefined();
  expect(full.facts).toBeUndefined();
  expect(full).toMatchObject({ status: 'ok', budget: { mode: 'auto', limit: 16384, calls: 1, cutoffs: 0 } });
  expect((full as { providerAction?: string }).providerAction).toMatch(/^suggested → /);
  expect(Number(await providers())).toBe(1);
  const [latest] = (await proposalsFor(id)).filter((p) => p.status === 'PENDING');
  expect(Object.keys(latest!.proposedChanges).sort()).toEqual(['ageGroups', 'applicationUrl', 'pricing', 'schedules']);
  expect((await campRow(id)).lastExtractedContentDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect((await budgetHistory()).map((s) => s.budget.limit)).toEqual([16384]);
});

describe('program identity and citation checks before applying a proposal', () => {
  it('applies only the requested program from a strict answer with shared dates and prices', async () => {
    // Convert the old fixture's known row labels to the new tool format.
    // A live locator is always a citation and is never used to pick a camp.
    fixture.proposals = recorded.programs.map(p => {
      const { locator, ...fields } = p as { locator: string };
      const pathIndices = Array.from(locator.matchAll(/\[(\d+)\]/g), match => Number(match[1]));
      return { ...fields, locator: null, pathIndices };
    });
    fixture.html = listingHtml();
    const junior = await seedCamp('junior', 'Pine Ridge Junior Camp');
    const ranch = await seedCamp('ranch', 'Big Creek Ranch for Boys');
    const { entry } = await crawl([junior, ranch]);
    for (const id of [junior, ranch]) {
      expect(entry(id).status).toBe('ok');
      const [proposal] = await proposalsFor(id);
      expect(proposal!.rawExtraction.itemCount).toBe(3);
      expect((await approveAll(proposal!)).provenanceErrors).toEqual([]);
    }
    expect(await listRows(junior)).toEqual({
      ages: [{ minAge: 8, maxAge: 10 }],
      prices: [{ amount: 3850, unit: 'PER_SESSION' }],
      sessions: [{ start: '2027-06-06', end: '2027-06-20' }, { start: '2027-06-22', end: '2027-07-06' }],
    });
    expect(await listRows(ranch)).toEqual({
      ages: [{ minAge: 9, maxAge: 17 }],
      prices: [{ amount: 7400, unit: 'PER_SESSION' }],
      sessions: [{ start: '2027-06-06', end: '2027-07-06' }, { start: '2027-07-10', end: '2027-08-09' }],
    });
  });

  it('rejects missing model credentials before any run, listing or cooldown is written', async () => {
    const ids = [await seedCamp(), await seedCamp('second')];
    fixture.setupFails = true;
    await expect(crawl(ids)).rejects.toThrow('No listings were attempted');
    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });
    const response = await recrawlRoute(new Request('https://camp.fit', { method: 'POST' }), {
      params: Promise.resolve({ campId: ids[0] }),
    });
    // The page only queues it, and the button shows why it could not run.
    await expect(readQueued((await response.json()).waiting.id)).rejects.toThrow(/could not run: .*credentials/);
    const { error } = (await getTestPool().query('SELECT error FROM "StaffCrawl"')).rows[0];
    expect(error).not.toContain('private fixture detail');
    for (const id of ids) expect((await campRow(id)).lastCrawlAttemptAt).toBeNull();
    expect((await getTestPool().query('SELECT id FROM "CrawlRun"')).rowCount).toBe(0);
    expect(modelRequests()).toBe(0);
  });

  it('renders a loader before extraction and skips a second model call on identical rendered content', async () => {
    const id = await seedCamp();
    fixture.html = `<html><body><div hidden>Widget failed to load.</div>
      <div data-state="${'x'.repeat(5000)}"></div><app-root><div class="spinner-border"></div></app-root>
      <script src="main.js"></script></body></html>`;
    const unavailable = await crawl([id]);
    expect(classifyError(unavailable.entry(id).error!)).toBe('BROWSER_REQUIRED');
    expect(modelRequests()).toBe(0);
    const stalled = vi.fn(async () => ({ html: fixture.html }));
    const failed = await crawl([id], { fetchOptions: { renderImpl: stalled } });
    expect(stalled).toHaveBeenCalledOnce();
    expect(classifyError(failed.entry(id).error!)).toBe('BROWSER_REQUIRED');
    expect(modelRequests()).toBe(0);
    expect((await campRow(id)).lastCrawledAt).toBeNull();
    fixture.proposals = [
      { fieldPath: 'items[].name', value: CAMP_NAME, excerpt: CAMP_NAME, pathIndices: [0] },
      { fieldPath: 'items[].registrationStatus', value: 'CLOSED', excerpt: 'Registration closed', pathIndices: [0] },
    ];
    const renderImpl = vi.fn(async () => ({
      html: `<main><h2>2024 Music Summer Camps</h2><h2>${CAMP_NAME}</h2><p>Registration closed</p></main>`,
    }));
    const result = await crawl([id], { fetchOptions: { renderImpl } });
    expect(result.entry(id).error).toBeFalsy();
    expect(result.entry(id).calendarWarning).toContain('2024');
    expect(renderImpl).toHaveBeenCalledOnce();
    expect(modelRequests()).toBe(1);
    const repeated = await crawl([id], { fetchOptions: { renderImpl } });
    expect(repeated.entry(id).skipped).toBe('content_unchanged');
    expect(renderImpl).toHaveBeenCalledTimes(2);
    expect(modelRequests()).toBe(1);
    expect(await proposalsFor(id)).toEqual([]);
  });

  it('uses the workflow renderer for a provider that requires it and fails closed without one', async () => {
    const campId = await seedCamp();
    const db = getTestPool();
    await db.query(`INSERT INTO "Provider" (id, slug, name, domain, "communitySlug", "requiresRender")
      VALUES ('pine','pine','Pine Ridge Camps','pineridge.example.test','denver',true)`);
    await db.query(`UPDATE "Camp" SET "providerId"='pine' WHERE id=$1`, [campId]);
    fixture.proposals = [
      { fieldPath: 'items[].name', value: CAMP_NAME, excerpt: CAMP_NAME, pathIndices: [0] },
      { fieldPath: 'items[].city', value: 'Denver', excerpt: 'Denver', pathIndices: [0] },
    ];
    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });
    const request = () => new Request('http://localhost/', { method: 'POST', body: '{}' });
    const manual = await recrawlRoute(request(), { params: Promise.resolve({ campId }) });
    const provider = await providerRecrawl(request(), { params: Promise.resolve({ providerId: 'pine' }) });
    // The website only queues both.
    for (const response of [manual, provider]) {
      expect(response.status).toBe(202);
      expect((await response.json()).waiting).toMatchObject({ count: 1 });
    }
    expect((await db.query('SELECT camps FROM "StaffCrawl"')).rows).toEqual([{ camps: [campId] }, { camps: [campId] }]);
    expect((await db.query('SELECT id FROM "CrawlRun"')).rows).toHaveLength(0);
    const first = await crawl([campId]);
    expect(first.stored.errorCount).toBe(1);
    expect(classifyError(first.stored.errorLog[0]!.error)).toBe('BROWSER_REQUIRED');
    expect(modelRequests()).toBe(0);
    const stalled = await crawl([campId], { fetchOptions: { renderImpl: async () => ({
      html: '<body><app-root><div class="spinner-border"></div></app-root><script src="main.js"></script></body>',
    }) } });
    expect(classifyError(stalled.entry(campId).error!)).toBe('BROWSER_REQUIRED');
    expect(modelRequests()).toBe(0);
    const renderImpl = vi.fn(async () => ({ html: `<main><h1>${CAMP_NAME}</h1><p>Denver</p></main>` }));
    const next = await crawl([campId], { fetchOptions: { renderImpl } });
    expect(renderImpl).toHaveBeenCalledOnce();
    expect(next.entry(campId).fieldsChanged).toEqual(['city']);
    const [proposal] = await proposalsFor(campId);
    expect(proposal!.proposedChanges.city?.new).toBe('Denver');
  });

  it('recovers an empty municipal page on a full retry and protects its new review', async () => {
    const campId = await seedCamp();
    const retry = { retryUrls: new Map([[campId, CAMP_URL]]) };
    fixture.html = `<html><body><a href="#main">Skip to main content</a>
      <form method="post"><input type="hidden" name="__VIEWSTATE" value="form-state">
      <div role="main"><h1>${CAMP_NAME}</h1><p>Denver</p></div></form></body></html>`;
    fixture.proposals = [
      { fieldPath: 'items[].name', value: CAMP_NAME, excerpt: CAMP_NAME, pathIndices: [0] },
      { fieldPath: 'items[].city', value: 'Denver', excerpt: 'Denver', pathIndices: [0] },
    ];
    const changed = await crawl([campId], { retryUrls: new Map([[campId, CAMP_URL + '/old']]) });
    expect(changed.stored.processedCamps).toBe(0);
    const result = await crawl([campId], retry);
    expect(result.entry(campId).fieldsChanged).toEqual(['city']);
    const [proposal] = await proposalsFor(campId);
    const parsed = parseSnapshotSourceRef(proposal!.snapshotRef!)!;
    const snapshot = (await (fixture.store as SnapshotStore).get(parsed.sourceId, parsed.bodyHash))!;
    const citation = resolveCitationText({
      snapshotRef: proposal!.snapshotRef!, snapshot, preparedArtifact: proposal!.rawExtraction.preparedArtifact,
    });
    expect(citation.ok && citation.space).toBe('prepared');
    if (!citation.ok) throw new Error('Missing municipal page evidence');
    expect(citation.text).toContain('Denver');
    expect(citation.text).not.toContain('form-state');
    expect((await crawl([campId], retry)).stored.processedCamps).toBe(0);
    expect((await proposalsFor(campId)).map(p => p.id)).toEqual([proposal!.id]);
  });

  it('recovers the municipal article without citing feedback or bulk approving an earlier season', async () => {
    const campId = await seedCamp();
    await getTestPool().query(`UPDATE "Camp" SET "registrationStatus"='UNKNOWN' WHERE id=$1`, [campId]);
    const excerpt = 'Registration for 2024 camps is open now.';
    fixture.html = `<html><body><form method="post"><input type="hidden" name="__VIEWSTATE">
      <div role="main"><h1>${CAMP_NAME}</h1><p>${excerpt}</p>
      <div class="se-form-container"><div class="sc-feedback-form">
        <label>Rate this page</label><textarea>Private reply</textarea>
      </div></div></div></form></body></html>`;
    fixture.proposals = [
      { fieldPath: 'items[].name', value: CAMP_NAME, excerpt: CAMP_NAME, pathIndices: [0] },
      { fieldPath: 'items[].registrationStatus', value: 'OPEN', excerpt, pathIndices: [0] },
    ];
    const result = await crawl([campId], { retryUrls: new Map([[campId, CAMP_URL]]) });
    expect(result.entry(campId).fieldsChanged).toEqual(['registrationStatus']);
    const [proposal] = await proposalsFor(campId);
    const status = proposal!.proposedChanges.registrationStatus;
    expect(status.excerpt).toBe(excerpt);
    expect(isBatchSelectableFieldClaim(status, true, 'registrationStatus')).toBe(false);
    expect(JSON.stringify(proposal!.rawExtraction)).not.toMatch(/Rate this page|Private reply/);
    expect((await campRow(campId)).registrationStatus).toBe('UNKNOWN');
  });

  it('keeps a venue name on a focused retry and still reviews real eligibility changes', async () => {
    const campId = await seedCamp('north', 'Pine Ridge North • School Break');
    const db = getTestPool();
    await db.query(`INSERT INTO "CampAgeGroup" ("campId",label,"minAge","maxAge") VALUES ($1,'Ages 6–12',6,12)`, [campId]);
    const retry = async (min: number) => {
      await db.query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=now() WHERE id=$1`, [campId]);
      const excerpt = 'Ages: ' + min + '-12';
      const name = 'School Break Camps';
      fixture.html = `<main><h1>${name}</h1><p>${excerpt}</p></main>`;
      fixture.proposals = [
        { fieldPath: 'items[].name', value: name, excerpt: name, pathIndices: [0] },
        { fieldPath: 'items[].ageGroups[].minAge', value: min, excerpt, pathIndices: [0, 0] },
        { fieldPath: 'items[].ageGroups[].maxAge', value: 12, excerpt, pathIndices: [0, 0] },
      ];
      const { entry } = await crawl([campId], { retryExtraction: true, retryUrls: new Map([[campId, CAMP_URL]]) });
      return entry(campId);
    };
    const unchanged = await retry(6);
    expect(unchanged.status).toBe('no_changes');
    expect(unchanged.warnings).toContainEqual(expect.stringContaining('kept the listing name'));
    expect(await proposalsFor(campId)).toHaveLength(0);
    expect((await retry(7)).fieldsChanged).toEqual(['ageGroups']);
    const [proposal] = await proposalsFor(campId);
    expect(proposal!.proposedChanges.ageGroups?.rowCitations?.[0]?.excerpt).toBe('Ages: 7-12');
    expect((await campRow(campId)).name).toBe('Pine Ridge North • School Break');
    const secondId = await seedCamp('south', 'Pine Ridge South');
    await db.query(`UPDATE "Camp" SET "websiteUrl"=$1 WHERE id=$2`, ['https://pineridge.example.test/north', campId]);
    expect((await crawl([secondId])).entry(secondId).fieldsChanged).toContain('name');
  });

  it.each([
    ['Afterschool Programs 2026-27', 'Afterschool Programs 2026-27 Open For Enrollment'],
    ['Pine Ridge', 'After-school programs open for enrollment'],
    ['Winter Break Camp', 'Registration is open'],
    ['Spring Break Day Camps', 'Registration is open'],
  ])('withholds a different program from summer review on a unique URL (%s)', async (heading, enrollment) => {
    const campId = await seedCamp('summer', 'Pine Ridge');
    await getTestPool().query(`UPDATE "Camp" SET "campType"='SUMMER_DAY', "registrationStatus"='UNKNOWN' WHERE id=$1`, [campId]);
    fixture.html = `<main><h1>${heading}</h1><p>${enrollment}</p><p>We also offer STEAM Summer Camps.</p></main>`;
    fixture.proposals = [
      { fieldPath: 'items[].name', value: heading, excerpt: heading, pathIndices: [0] },
      { fieldPath: 'items[].registrationStatus', value: 'OPEN', excerpt: enrollment, pathIndices: [0] },
    ];
    const result = await crawl([campId]);
    expect(classifyError(result.entry(campId).error ?? '')).toBe('PROGRAM_MISMATCH');
    expect(classifyError('lookout-baseline:' + result.entry(campId).error)).toBe('PROGRAM_MISMATCH');
    const retry = await crawl([campId], { retryExtraction: true, retryUrls: new Map([[campId, CAMP_URL]]) });
    expect(classifyError(retry.entry(campId).error ?? '')).toBe('PROGRAM_MISMATCH');
    expect(await proposalsFor(campId)).toHaveLength(0);
    expect(await campRow(campId)).toMatchObject({ lastCrawledAt: null, registrationStatus: 'UNKNOWN' });
  });

  it.each([
    ['SUMMER_DAY', 'Pine Ridge Summer Camp'],
    ['WINTER_BREAK', 'Winter Break Camp'],
  ])('checks only evidence for the selected %s program on a mixed homepage', async (type, heading) => {
    const campId = await seedCamp('mixed', 'Pine Ridge');
    await getTestPool().query(`UPDATE "Camp" SET "campType"=$2, "registrationStatus"='UNKNOWN' WHERE id=$1`, [campId, type]);
    fixture.html = `<main><h1>${heading}</h1><p>${heading} registration is open</p><p>After school programs open for enrollment</p></main>`;
    fixture.proposals = [
      { fieldPath: 'items[].name', value: heading, excerpt: heading, pathIndices: [0] },
      { fieldPath: 'items[].registrationStatus', value: 'OPEN', excerpt: heading + ' registration is open', pathIndices: [0] },
    ];
    await crawl([campId]);
    expect((await proposalsFor(campId))[0]?.proposedChanges.registrationStatus?.new).toBe('OPEN');
  });

  it.each([
    ['SCHOOL_BREAK', 'Summer camp registration opens January 12'],
    ['WINTER_BREAK', 'Spring break registration is open'],
    ['SUMMER_DAY', 'Winter break enrollment is open. Summer dates to follow.'],
  ])('does not apply another season’s enrollment to %s', async (type, announcement) => {
    const id = await seedCamp();
    await getTestPool().query(`UPDATE "Camp" SET "campType"=$2,"registrationStatus"='UNKNOWN' WHERE id=$1`, [id, type]);
    fixture.html = `<main><h1>${CAMP_NAME}</h1><p>${announcement}</p></main>`;
    fixture.proposals = [
      { fieldPath: 'items[].name', value: CAMP_NAME, excerpt: CAMP_NAME, pathIndices: [0] },
      { fieldPath: 'items[].registrationStatus', value: 'OPEN', excerpt: announcement, pathIndices: [0] },
    ];
    const result = await crawl([id]);
    expect(classifyError(result.entry(id).error ?? '')).toBe('PROGRAM_MISMATCH');
    expect(await proposalsFor(id)).toHaveLength(0);
  });

  it.each([true, false])('holds a crawl with a malformed row (valid rows remain = %s)', async (partial) => {
    const id = await seedCamp();
    await getTestPool().query(`INSERT INTO "CampAgeGroup" ("campId",label,"minAge","maxAge") VALUES ($1,'Ages 5–12',5,12)`, [id]);
    fixture.html = `<main><h1>${CAMP_NAME}</h1><p>Ages 5-7</p><p>Ages 8-12</p></main>`;
    fixture.proposals = [
      { fieldPath: 'items[].name', value: CAMP_NAME, excerpt: CAMP_NAME, pathIndices: [0] },
      { fieldPath: 'items[].ageGroups[].minAge', value: 5, excerpt: 'Ages 5-7', pathIndices: [0, 0] },
      { fieldPath: 'items[].ageGroups[].maxAge', value: 7, excerpt: 'Ages 5-7', pathIndices: [0, 0] },
      { fieldPath: 'items[].ageGroups[].minAge', value: 8, excerpt: 'Ages 8-12', pathIndices: [1] },
      { fieldPath: 'items[].ageGroups[].maxAge', value: 12, excerpt: 'Ages 8-12', pathIndices: [1] },
    ];
    if (!partial) fixture.proposals = fixture.proposals.slice(-2);
    const result = await crawl([id]);
    expect(classifyError(result.entry(id).error ?? '')).toBe('AMBIGUOUS_MATCH');
    expect(classifyError('lookout-baseline:' + result.entry(id).error)).toBe('AMBIGUOUS_MATCH');
    expect(await proposalsFor(id)).toHaveLength(0);
    expect((await campRow(id)).lastExtractedContentDigest).toBeNull();
    expect((await listRows(id)).ages).toEqual([{ minAge: 5, maxAge: 12 }]);
  });

  const cityPage = 'https://www.lakewood.org/Government/Departments/Community-Resources/Programs-and-Activities/Camps';
  const cityGuide = `<main>
    <a href="/guide.pdf">View 2024 Camps Guide</a><p>Registration for 2024 camps is open now.</p>
    <h2>Camp Descriptions</h2>
    <h2>Camp Galaxy</h2><h3>For children ages 5-6</h3><p>Arts and crafts</p>
    <h2>Camp Odyssey</h2><h3>For children ages 7-9</h3><p>Sports</p>
    <h2>Camp E.C.O.&nbsp;</h2><h3>For youth ages 10-12</h3><p>Swimming</p>
    <h3>How to Register:</h3><p>Registration opens in February. Pay the $60 registration fee.</p>
    <h2>Camp Paha</h2><p>For individuals ages 6-25</p>
  </main>`;

  async function seedCityPrograms() {
    const programs = [
      ['galaxy-5-6', 'Camp Galaxy', 5, 6],
      ['odassy-7-9', 'Camp Odyssey', 7, 9],
      ['summer-day-camp', 'Camp E.C.O.', 10, 12],
    ] as const;
    const ids: string[] = [];
    for (const [slug, heading, min, max] of programs) {
      const id = await seedCamp(slug, 'Lakewood • ' + heading);
      ids.push(id);
      await getTestPool().query(`INSERT INTO "CampAgeGroup" ("campId",label,"minAge","maxAge")
        VALUES ($1,$2,$3,$4)`, [id, 'Ages ' + min + '–' + max, min, max]);
    }
    await getTestPool().query(`UPDATE "Camp" SET "websiteUrl"=$1,"campType"='SUMMER_DAY',"registrationStatus"='UNKNOWN'`, [cityPage]);
    return ids;
  }

  it('checks Brighton day programs under the right venue heading and refuses moved or duplicated sections', async () => {
    const { default: catalog } = await import('../../scripts/front-range-2027.json');
    const { SUMMER_YEAR } = await import('@/lib/types');
    const first = 1 + ((8 - new Date(Date.UTC(SUMMER_YEAR, 5, 1)).getUTCDay()) % 7);
    const ids: string[] = [];
    for (const program of catalog.programs.slice(0, 2)) ids.push(await seedCamp(program.slug, program.name));
    await getTestPool().query(`UPDATE "Camp" SET "websiteUrl"=$1, city='Brighton', "campType"='SUMMER_DAY'`, [
      catalog.source.url,
    ]);
    const sections = catalog.programs.slice(0, 2).map(
      (program, i) =>
        `<h3>${program.name.split(' at ')[0]}</h3><p>Ages: ${program.ages.join('-')}<br>
         When: June ${first + 7 * i}-${first + 7 * i + 4}, ${SUMMER_YEAR}. 9 a.m. to 4 p.m. Daily.<br>
         Tuition: $${program.weekly}/week; scholarships are available.<br>
         Location: Environmental Learning Center, 14500 Lark Bunting Lane, Brighton, CO</p>`,
    );
    const page = (parts: string[]) => '<main><h2>Day camps</h2>' + parts.join('') + '</main>';
    fixture.html = page(sections);
    const result = await crawl(ids, { pageCache: new Map() });
    expect(modelRequests()).toBe(0);
    for (const [i, id] of ids.entries()) {
      const entry = result.entry(id);
      expect(entry.error).toBeFalsy();
      expect(campLogModelLine(entry)).toContain('venue, ages, dates');
      const [proposal] = await proposalsFor(id);
      const { schedules, pricing, ageGroups } = proposal.proposedChanges;
      expect(proposal.proposedChanges.name).toBeUndefined();
      expect(schedules.new).toMatchObject([
        { label: catalog.programs[i].name, startTime: '9:00 AM', endTime: '4:00 PM' },
      ]);
      expect(pricing.new).toMatchObject([{ unit: 'PER_WEEK', amount: catalog.programs[i].weekly }]);
      expect(ageGroups.new).toMatchObject([{ minAge: catalog.programs[i].ages[0] }]);
      expect((await approveAll(proposal)).provenanceErrors).toEqual([]);
    }
    fixture.html = page([
      sections[0].replace('9 a.m.', '8 a.m.').replace('$375', '$390'),
      sections[1].replace(String(SUMMER_YEAR), String(SUMMER_YEAR - 1)),
    ]);
    const revised = await crawl(ids, { pageCache: new Map() });
    expect(revised.entry(ids[1]).error).toContain('ambiguous-multi-item');
    const [, edit] = await proposalsFor(ids[0]);
    expect(edit.proposedChanges.pricing.new).toMatchObject([{ amount: 390 }]);
    expect(edit.proposedChanges.schedules.new).toMatchObject([{ startTime: '8:00 AM' }]);
    expect((await approveAll(edit)).provenanceErrors).toEqual([]);
    fixture.html = page([sections[0], sections[0], sections[1].replace('Brighton, CO', 'Boulder, CO')]);
    const changed = await crawl(ids, { pageCache: new Map() });
    for (const id of ids) expect(changed.entry(id).error).toContain('ambiguous-multi-item');
    expect(modelRequests()).toBe(0);
  }, 30000);

  it('checks the moved Lakewood page without carrying undated registration into a new season', async () => {
    const ids = await seedCityPrograms();
    const url = 'https://www.lakewoodco.gov/Local-Government/Departments/Community-Resources/Programs-and-Activities/Camps';
    await getTestPool().query('UPDATE "Camp" SET "websiteUrl"=$1', [url]);
    const guide = `<main>
      <p>Registration for camps opens at noon February 16 for residents and February 18 for nonresidents.</p>
      <iframe src="https://e.issuu.com/embed.html?d=lakewood_2026_summer_camps_guide&amp;u=cityoflakewood"></iframe>
      <a href="/files/accessibility-copy-of-camps-guide-2026.pdf">Accessibility Copy</a>
      ${cityGuide.slice(cityGuide.indexOf('<h2>Camp Descriptions'))}`;
    fixture.html = guide;
    const result = await crawl(ids);
    expect(modelRequests()).toBe(0);
    for (const id of ids) {
      expect(result.entry(id).error).toBeFalsy();
      expect(campLogModelLine(result.entry(id))).toContain('headings and ages only');
      expect(result.entry(id).calendarWarning).toContain('2026');
      expect(await proposalsFor(id)).toEqual([]);
      expect((await campRow(id)).lastVerifiedAt).toBeNull();
    }
    // Only the iframe changes. Prepared text still contains the old PDF.
    // Both a newer guide and two disagreeing older guides need another read.
    for (const [i, year] of [2099, 2025].entries()) {
      const calls = modelRequests();
      fixture.html = guide.replace('lakewood_2026', 'lakewood_' + year);
      await crawl([ids[i]]);
      expect(modelRequests()).toBeGreaterThan(calls);
    }
  });

  it('reads the old Lakewood guide by section, keeps source citations and checks a new season again', async () => {
    const ids = await seedCityPrograms();
    fixture.html = cityGuide.replace('7-9', '7-10');
    const sleep = vi.fn(async (_ms: number) => {});
    const result = await crawl(ids, { pageCache: new Map(), fetchOptions: { sleep } });
    expect(sleep.mock.calls).toEqual([[2000], [2000]]);
    expect(modelRequests()).toBe(0);
    for (const id of ids) {
      const entry = result.entry(id);
      expect(entry.error).toBeFalsy();
      expect(entry.warnings?.join(' ')).toContain('Only program headings and ages');
      expect(campLogModelLine(entry)).toContain('headings and ages only');
      expect(entry.calendarWarning).toContain('2024');
      if (id !== ids[1]) expect(await proposalsFor(id)).toHaveLength(0);
    }
    const [proposal] = await proposalsFor(ids[1]);
    expect(Object.keys(proposal.proposedChanges)).toEqual(['ageGroups']);
    const ages = proposal.proposedChanges.ageGroups;
    expect(ages.new).toMatchObject([{ minAge: 7, maxAge: 10 }]);
    expect(ages.excerpt).toBe('ages 7-10');
    expect(ages.seasonWarning).toContain('2024');
    expect(ages.locator).toMatch(/^chars:\d+-\d+$/);
    expect(isBatchSelectableFieldClaim(ages, true, 'ageGroups')).toBe(false);
    expect((await approveAll(proposal)).provenanceErrors).toEqual([]);
    expect((await listRows(ids[1])).ages).toEqual([{ minAge: 7, maxAge: 10 }]);
    expect((await campRow(ids[0])).lastVerifiedAt).toBeNull();
    expect((await crawl([ids[0]])).entry(ids[0]).skipped).toBe('content_unchanged');

    fixture.html = cityGuide.replace('</main>', '<p>Summer 2099 registration coming soon</p></main>');
    fixture.proposals = [{ fieldPath: 'items[].name', value: 'Camp Galaxy', excerpt: 'Camp Galaxy', pathIndices: [0] }];
    const current = await crawl([ids[0]]);
    expect(modelRequests()).toBeGreaterThan(0);
    expect(current.entry(ids[0]).error).toBeFalsy();
  });

  it.each([
    ['missing', cityGuide.replace('<h2>Camp Odyssey</h2>', '')],
    ['duplicate', cityGuide.replace('</main>', '<h2>Camp Galaxy</h2></main>')],
    ['mixed', cityGuide.replace('Camp Galaxy', 'Camp Galaxy and Camp Odyssey')],
    ['reversed', cityGuide.replace('10-12', '12-10')],
    ['conflicting eligibility', cityGuide.replace('Sports', 'For ages 8-11 only')],
    ['additional band', cityGuide.replace('5-6', '5-6</h3><h3>For children ages 4-5')],
  ])('keeps Lakewood in the queue for a %s section', async (_, html) => {
    const [id] = await seedCityPrograms();
    fixture.html = html;
    const result = await crawl([id]);
    expect(modelRequests()).toBe(0);
    expect(classifyError(result.entry(id).error ?? '')).toBe('AMBIGUOUS_MATCH');
    expect(await proposalsFor(id)).toHaveLength(0);
  });

  it('preserves detailed eligibility on Lakewood’s earlier guide', async () => {
    const [id] = await seedCityPrograms();
    await getTestPool().query(`UPDATE "CampAgeGroup" SET "minGrade"=1 WHERE "campId"=$1`, [id]);
    fixture.html = cityGuide.replace('5-6', '5-7');
    const result = await crawl([id]);
    expect(result.entry(id).warnings?.join(' ')).toContain('Kept the existing eligibility rules');
    expect(await proposalsFor(id)).toHaveLength(0);
  });

  it('matches the three reviewed Lakewood headings without renaming listings or sharing old registration', async () => {
    const programs = [
      ['galaxy-5-6', 'Camp Galaxy', 'Galaxy crafts'],
      ['odassy-7-9', 'Camp Odyssey', 'Odyssey community projects'],
      ['summer-day-camp', 'Camp E.C.O.', 'Outdoor sports'],
    ];
    const ids = [];
    for (const [slug, heading] of programs) ids.push(await seedCamp(slug, 'Lakewood • ' + heading));
    const url = 'https://www.lakewood.org/Government/Departments/Community-Resources/Programs-and-Activities/Camps';
    await getTestPool().query(`UPDATE "Camp" SET "websiteUrl"=$1,"campType"='SUMMER_DAY',"registrationStatus"='UNKNOWN'`, [url]);
    const notice = 'Registration for 2024 camps is open now.';
    fixture.html = '<main><p>Summer 2099 dates coming soon</p><a href="/guide.pdf">2024 Camps Guide</a><p>' + notice + '</p>' +
      programs.map(([, heading, description]) => `<h2>${heading}</h2><p>${description}</p>`).join('') + '</main>';
    fixture.proposals = programs.flatMap(([, name, description], i) => [
      { fieldPath: 'items[].name', value: name, excerpt: name, pathIndices: [i] },
      { fieldPath: 'items[].description', value: description, excerpt: description, pathIndices: [i] },
      { fieldPath: 'items[].registrationStatus', value: 'OPEN', excerpt: notice, pathIndices: [i] },
    ]);
    const result = await crawl(ids, { pageCache: new Map() });
    expect(modelRequests()).toBe(1);
    for (const [i, id] of ids.entries()) {
      expect(result.entry(id).error).toBeFalsy();
      expect(result.entry(id).warnings?.join(' ')).toContain(programs[i][1]);
      const [proposal] = await proposalsFor(id);
      expect(proposal.proposedChanges.description?.new).toBe(programs[i][2]);
      expect(proposal.proposedChanges.name).toBeUndefined();
      expect(proposal.proposedChanges.registrationStatus).toBeUndefined();
    }
  });

  it('requires a positive match for a shared document even when links point to different sections', async () => {
    const target = await seedCamp('summer', 'Pine Ridge Summer');
    const other = await seedCamp('winter', 'Pine Ridge Winter');
    const db = getTestPool();
    await db.query(`UPDATE "Camp" SET "websiteUrl"="websiteUrl" || '#' || slug`);
    fixture.html = '<main><h1>Pine Ridge Winter</h1><p>Denver</p></main>';
    fixture.proposals = [
      { fieldPath: 'items[].name', value: 'Pine Ridge Winter', excerpt: 'Pine Ridge Winter', pathIndices: [0] },
      { fieldPath: 'items[].city', value: 'Denver', excerpt: 'Denver', pathIndices: [0] },
    ];
    const result = await crawl([target, other]);
    expect(classifyError(result.entry(target).error ?? '')).toBe('AMBIGUOUS_MATCH');
    expect(await proposalsFor(target)).toHaveLength(0);
    expect(result.entry(other).fieldsChanged).toContain('city');
  });

  it('withholds last summer’s registration but keeps independently sourced corrections', async () => {
    const id = await seedCamp();
    fixture.html = `<main><h1>2024 Summer Camp</h1><p>${CAMP_NAME}</p><p>Denver</p><p>Registration is closed</p>
      </main>`;
    fixture.proposals = [
      { fieldPath: 'items[].name', value: CAMP_NAME, excerpt: CAMP_NAME, pathIndices: [0] },
      { fieldPath: 'items[].city', value: 'Denver', excerpt: 'Denver', pathIndices: [0] },
      { fieldPath: 'items[].registrationStatus', value: 'CLOSED', excerpt: 'Registration is closed', pathIndices: [0] },
    ];
    const result = await crawl([id]);
    const [proposal] = await proposalsFor(id);
    const { registrationStatus, city } = proposal!.proposedChanges;
    expect(registrationStatus).toBeUndefined();
    expect(result.entry(id).calendarWarning).toContain('2024');
    expect(city.new).toBe('Denver');
  });

  it('keeps a prior guide warning on seasonal fields and out of unrelated corrections', async () => {
    const id = await seedCamp();
    fixture.html = `<main><h1>${CAMP_NAME}</h1><p>Denver</p><p>Registration is closed</p>
      <a href="/guide.pdf">2024 Camps Guide</a></main>`;
    fixture.proposals = [
      { fieldPath: 'items[].name', value: CAMP_NAME, excerpt: CAMP_NAME, pathIndices: [0] },
      { fieldPath: 'items[].city', value: 'Denver', excerpt: 'Denver', pathIndices: [0] },
      { fieldPath: 'items[].registrationStatus', value: 'CLOSED', excerpt: 'Registration is closed', pathIndices: [0] },
    ];
    const result = await crawl([id]);
    const [proposal] = await proposalsFor(id);
    const { registrationStatus, city } = proposal!.proposedChanges;
    expect(registrationStatus?.seasonWarning).toContain('2024');
    expect(registrationStatus.seasonWarning).toBe(result.entry(id).calendarWarning);
    expect(isBatchSelectableFieldClaim(registrationStatus, true, 'registrationStatus')).toBe(false);
    expect(city.seasonWarning).toBeUndefined();
    expect(isBatchSelectableFieldClaim(city, true, 'city')).toBe(true);
  });

  it('keeps linked schedule PDFs and local session lists as leads even when no programs match', async () => {
    const id = await seedCamp();
    fixture.html = `<main><h1>Registration opens in January</h1>
      <a href="/session-list#grade">Sessions</a>
      <a href="/session-list">Summer sessions</a>
      <a href="/sessions?key=private">Sessions</a>
      <a href="/calendar-login">Account</a>
      <a href="/MY-Denver-Recreation-Programs">Activities during school and summer breaks</a>
      <a href="/summer-camps-for-kids#dates">Summer camps</a>
      <a href="/summer-camps-for-kids">Camp</a>
      <a href="/ARCHIVE-Activities/kids-camps">Summer camps</a>
      <a href="/login/camps">Camp staff sign in</a>
      <a href="/camps?key=private">Summer camps</a>
      <a href="https://external.example/camps">Summer camps</a>
      <a href="https://other.example/session-list">Camp sessions</a>
      <a href="/calendar.PDF#page=2">Planning calendar</a>
      <a href="/calendar.PDF">Calendar</a>
      <a href="https://files.example/camps.pdf">Summer at a glance</a>
      <a href="/policies.pdf">Policies</a>
      <a href="/dates.pdf?private=1">Dates</a></main>`;
    fixture.proposals = [];
    const result = await crawl([id]);
    expect(result.entry(id).preparedCharacters).toBeGreaterThan(0);
    expect(result.entry(id).coverage?.complete).toBeGreaterThan(0);
    expect(result.entry(id).scheduleDocuments).toEqual([
      'https://pineridge.example.test/calendar.PDF', 'https://files.example/camps.pdf',
      'https://pineridge.example.test/session-list',
      'https://pineridge.example.test/MY-Denver-Recreation-Programs',
      'https://pineridge.example.test/summer-camps-for-kids',
    ]);
    expect(await proposalsFor(id)).toHaveLength(0);
  });

  it('retains grade-only eligibility through Survey approval without inventing ages', async () => {
    const campId = await seedCamp();
    const excerpt = 'children entering kindergarten through sixth grade';
    fixture.html = `<main><h1>${CAMP_NAME}</h1><p>Summer camp for ${excerpt}.</p></main>`;
    fixture.proposals = [
      { fieldPath: 'items[].name', value: CAMP_NAME, excerpt: CAMP_NAME, pathIndices: [0] },
      { fieldPath: 'items[].ageGroups[].minGrade', value: 0, excerpt, pathIndices: [0, 0] },
      { fieldPath: 'items[].ageGroups[].maxGrade', value: 6, excerpt, pathIndices: [0, 0] },
    ];
    const { entry } = await crawl([campId]);
    expect(entry(campId).status).toBe('ok');
    const [proposal] = await proposalsFor(campId);
    expect((await approveAll(proposal!)).provenanceErrors).toEqual([]);
    const result = await getTestPool().query(
      `SELECT "minGrade","maxGrade","minAge","maxAge" FROM "CampAgeGroup" WHERE "campId"=$1`, [campId]);
    expect(result.rows).toEqual([{ minGrade: 0, maxGrade: 6, minAge: null, maxAge: null }]);
  });

  it('refuses unassigned rows mixed into a numbered response', async () => {
    const campId = await seedCamp('junior', 'Pine Ridge Junior Camp');
    fixture.html = listingHtml();
    fixture.proposals = recorded.programs.map(p => {
      const field = p as { locator: string, fieldPath: string };
      return field.fieldPath === 'items[].name'
        ? { ...field, fieldPath: field.locator + '.name' }
        : field;
    });
    const { entry } = await crawl([campId]);
    expect(entry(campId).error).toContain('ambiguous-multi-item');
    expect(await proposalsFor(campId)).toHaveLength(0);
  });

  it('keeps an existing review when the model collapses several programs on a unique URL', async () => {
    const campId = await seedCamp('junior', 'Pine Ridge Junior Camp');
    fixture.html = listingHtml();
    fixture.proposals = recorded.programs.filter(p => (p as { locator: string }).locator.startsWith('items[0]'));
    await crawl([campId]);
    const [pending] = await proposalsFor(campId);
    expect(pending!.status).toBe('PENDING');

    fixture.proposals = recorded.programs;
    const retry = await crawl([campId], { forceExtract: true });
    expect(retry.entry(campId).error).toContain('ambiguous-multi-item');
    expect(retry.entry(campId).error).toContain('3 programs');
    const after = await proposalsFor(campId);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: pending!.id, status: 'PENDING', proposedChanges: pending!.proposedChanges });
  });

  it('applies page-level lists with exact citations and leaves the name alone', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();

    const { run, entry } = await crawl([campId]);
    expect(run.status).toBe('COMPLETED');
    expect(entry(campId).status).toBe('ok');
    // Model identity and coverage are recorded for every extraction.
    expect(entry(campId).modelSource).toBe('configured');
    expect(entry(campId).coverage).toEqual({ ranges: 1, complete: 1, unread: 0, outputTruncated: 0 });
    expect(campLogModelLine(entry(campId))).toBe('Model: traverse:gpt-6.1-sol (configured id; the provider did not report one) · read 1 of 1 text range(s) · 4096 tokens per answer · 0/1 cut off · peak 409 output tokens');

    const [proposal] = await proposalsFor(campId);
    expect(Object.keys(proposal!.proposedChanges).sort()).toEqual(['ageGroups', 'applicationUrl', 'pricing', 'schedules']);

    expect(proposal!.proposedChanges.name).toBeUndefined();
    // What assembly left out reaches the stored proposal, for the review page.
    expect(proposal!.rawExtraction.droppedEntries).toEqual([
      'schedules: "**First Session:** June 6th - July 6th, 2027" was left out because it has the same values as "**First Session:** June 6 - July 6th, 2027"',
    ]);
    expect(proposal!.rawExtraction.modelSource).toBe('configured');
    expect(proposal!.rawExtraction.coverage).toEqual({ ranges: 1, complete: 1, unread: 0, outputTruncated: 0 });

    // Excerpts are cut from the prepared Markdown, so they carry its markers
    // and do NOT occur in the raw HTML snapshot the check used to read.
    const schedules = proposal!.proposedChanges.schedules!;
    expect(schedules.excerpt).toBe('**First Session:** June 6th - June 20th, 2027');
    expect(proposal!.proposedChanges.applicationUrl!.excerpt).toBe('[Enroll Today!](https://register.pineridge.example/apply)');
    const parsed = parseSnapshotSourceRef(proposal!.snapshotRef!)!;
    const snapshot = (await (fixture.store as SnapshotStore).get(parsed.sourceId, parsed.bodyHash))!;
    expect(resolveReviewExcerpt(schedules.excerpt!, snapshot.body).state).toBe('approximate_stale');
    // They resolve exactly in the prepared text, which is bound by digest to that snapshot.
    const citation = resolveCitationText({ snapshotRef: proposal!.snapshotRef!, snapshot, preparedArtifact: proposal!.rawExtraction.preparedArtifact });
    expect(citation.ok && citation.space).toBe('prepared');
    for (const diff of Object.values(proposal!.proposedChanges)) {
      expect(diff.locator).toMatch(/^chars:\d+-\d+$/);
      expect(resolveReviewExcerpt(diff.excerpt!, (citation as { text: string }).text, diff.locator).state).toBe('verified');
    }

    const applied = await approveAll(proposal!);
    expect([...applied.appliedFields].sort()).toEqual(['ageGroups', 'applicationUrl', 'pricing', 'schedules']);
    expect(applied.provenanceErrors).toEqual([]);

    // The rows are the page's, once each: the two ranch programs share an age
    // band, a price and a second session, and none of those is written twice.
    expect((await campRow(campId)).name).toBe(CAMP_NAME);
    expect((await campRow(campId)).applicationUrl).toBe('https://register.pineridge.example/apply');
    expect(await listRows(campId)).toEqual({
      sessions: [
        { start: '2027-06-06', end: '2027-06-20' },
        { start: '2027-06-06', end: '2027-07-06' },
        { start: '2027-06-22', end: '2027-07-06' },
        { start: '2027-07-10', end: '2027-08-09' },
      ],
      prices: [{ amount: 3850, unit: 'PER_SESSION' }, { amount: 7400, unit: 'PER_SESSION' }],
      ages: [{ minAge: 8, maxAge: 10 }, { minAge: 9, maxAge: 17 }],
    });

    // The stored evidence says which text its locator indexes, and the public
    // trust read resolves it there.
    const bundle = await loadClaimBundle(getTestPool(), [{ subjectType: campfitVocabulary.subjectType, subjectId: campId }]);
    const evidence = bundle.evidence.find((item) => item.claimId === `camp.${campId}.field.applicationUrl`)!;
    expect(evidence.metadata?.citationSpace).toBe('prepared');
    expect(evidence.excerptOrSummary).toBe('[Enroll Today!](https://register.pineridge.example/apply)');
    const displays = await loadCampTrustDisplays(campId, ['applicationUrl', 'schedules']);
    expect(displays.fields.applicationUrl!.evidenceState).toBe('verified_current');
    expect(displays.fields.schedules!.evidenceState).toBe('verified_current');
  });

  it('refuses an excerpt that is not an exact citation, as a 422 naming the field, and applies nothing', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [created] = await proposalsFor(campId);

    // One character off: the page says "Enroll Today!".
    await getTestPool().query(
      `UPDATE "CampChangeProposal" SET "proposedChanges" = jsonb_set("proposedChanges", '{applicationUrl,excerpt}', $2::jsonb) WHERE id = $1`,
      [created!.id, JSON.stringify('[Enroll Today?](https://register.pineridge.example/apply)')],
    );
    const proposal = (await getProposal(created!.id))!;
    const session = await openSession(proposal);

    const refusal = await applyProposalReview({ proposalId: proposal.id, reviewSessionId: session.id, reviewer: REVIEWER, keepPending: false })
      .then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(ReviewApplyCitationError);
    expect((refusal as ReviewApplyCitationError).fields).toEqual(['applicationUrl']);

    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });
    const response = await approveRoute(
      new Request(`http://localhost/api/admin/review/${proposal.id}/approve`, { method: 'POST', body: JSON.stringify({ reviewSessionId: session.id }) }),
      { params: Promise.resolve({ id: proposal.id }) },
    );
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.fields).toEqual(['applicationUrl']);
    expect(body.error).toContain('"applicationUrl"');
    expect(body.error).toContain('does not match the stored source text exactly');

    // Nothing was written, and the proposal is still reviewable.
    expect((await campRow(campId)).applicationUrl).toBeNull();
    expect(await listRows(campId)).toEqual({ sessions: [], prices: [], ages: [] });
    expect((await getProposal(proposal.id))!.status).toBe('PENDING');
  });
});

/** The listing page with its call to action in French, so a cited excerpt holds latin1 characters. */
const LATIN1_CTA = 'Réservez dès maintenant!';
function latin1Fixture() {
  const html = listingHtml().replaceAll('Enroll Today!', LATIN1_CTA);
  const proposals = JSON.parse(JSON.stringify(listingFields).replaceAll('Enroll Today!', LATIN1_CTA)) as unknown[];
  // Every character is in latin1, so each byte is its code point.
  const bytes = [...html].map((ch) => {
    const code = ch.codePointAt(0)!;
    if (code > 0xff) throw new Error(`not latin1: ${ch}`);
    return code;
  });
  return { html, proposals, bytes };
}

describe('a page served in a charset other than UTF-8 (Traverse 5 hashes response bytes)', () => {
  it('captures the bytes, decodes them by the declared charset, and applies exact citations of the decoded text', async () => {
    const campId = await seedCamp();
    const page = latin1Fixture();
    fixture.proposals = page.proposals;
    fixture.responses = [{ bodyBytes: page.bytes, headers: { 'content-type': 'text/html; charset=iso-8859-1' }, repeat: true }];

    const { entry } = await crawl([campId]);
    expect(entry(campId).status).toBe('ok');
    const [proposal] = await proposalsFor(campId);
    expect(proposal!.proposedChanges.applicationUrl!.excerpt).toBe(`[${LATIN1_CTA}](https://register.pineridge.example/apply)`);

    // The reference covers the response bytes, not the UTF-8 of the decoded text.
    const parsed = parseSnapshotSourceRef(proposal!.snapshotRef!)!;
    const snapshot = (await (fixture.store as SnapshotStore).get(parsed.sourceId, parsed.bodyHash))!;
    expect(snapshot.declaredCharset).toBe('iso-8859-1');
    expect([...snapshot.bytes!]).toEqual(page.bytes);
    expect(snapshot.body).toBe(page.html);
    expect(parsed.bodyHash).toBe(createHash('sha256').update(Uint8Array.from(page.bytes)).digest('hex'));
    expect(parsed.bodyHash).not.toBe(createHash('sha256').update(snapshot.body, 'utf8').digest('hex'));

    // The shadow read resolves it (it rehashes on the bytes basis).
    expect(await resolveProposalSnapshot({
      snapshotRef: proposal!.snapshotRef,
      snapshotBodyHash: proposal!.snapshotBodyHash,
      proposedChanges: proposal!.proposedChanges,
      preparedArtifact: proposal!.rawExtraction.preparedArtifact,
    }, fixture.store as SnapshotStore)).toBe(true);

    // Apply checks each excerpt against the prepared text of the decoded page.
    const citation = resolveCitationText({ snapshotRef: proposal!.snapshotRef!, snapshot, preparedArtifact: proposal!.rawExtraction.preparedArtifact });
    expect(citation.ok && citation.space).toBe('prepared');
    expect((citation as { text: string }).text).toContain(LATIN1_CTA);
    const applied = await approveAll(proposal!);
    expect([...applied.appliedFields].sort()).toEqual(['ageGroups', 'applicationUrl', 'pricing', 'schedules']);
    const bundle = await loadClaimBundle(getTestPool(), [{ subjectType: campfitVocabulary.subjectType, subjectId: campId }]);
    const evidence = bundle.evidence.find((item) => item.claimId === `camp.${campId}.field.applicationUrl`)!;
    expect(evidence.excerptOrSummary).toBe(`[${LATIN1_CTA}](https://register.pineridge.example/apply)`);
  });

  it('refuses to apply a pending proposal whose snapshot can no longer be read, and writes nothing', async () => {
    const campId = await seedCamp();
    const page = latin1Fixture();
    fixture.proposals = page.proposals;
    fixture.responses = [{ bodyBytes: page.bytes, headers: { 'content-type': 'text/html; charset=iso-8859-1' }, repeat: true }];
    await crawl([campId]);
    const [proposal] = await proposalsFor(campId);
    const parsed = parseSnapshotSourceRef(proposal!.snapshotRef!)!;
    const stored = (await (fixture.store as SnapshotStore).get(parsed.sourceId, parsed.bodyHash))!;

    const refusals: unknown[] = [];
    // Lost: the store no longer has the record. Damaged: its text is not what its bytes decode to.
    for (const get of [
      async () => undefined,
      async () => ({ ...stored, body: stored.body.replace(LATIN1_CTA, 'Enroll Today!') }),
    ] satisfies SnapshotStore['get'][]) {
      fixture.store = { put: async () => undefined, latest: async () => undefined, list: async () => [], get } satisfies SnapshotStore;
      const session = await openSession(proposal!);
      refusals.push(await applyProposalReview({ proposalId: proposal!.id, reviewSessionId: session.id, reviewer: REVIEWER, keepPending: false })
        .then(() => null, (error: unknown) => error));
    }
    for (const refusal of refusals) {
      expect(refusal).toBeInstanceOf(ReviewApplyCitationError);
      expect((refusal as Error).message).toContain('missing or does not match its reference');
    }
    expect((await campRow(campId)).applicationUrl).toBeNull();
    expect(await listRows(campId)).toEqual({ sessions: [], prices: [], ages: [] });
    expect((await getProposal(proposal!.id))!.status).toBe('PENDING');
  });
});

describe('values outside a field\'s schema are flagged, never proposed, never reported as applied', () => {
  it('drops out-of-set enums and year-less dates from the proposal and names them for the reviewer', async () => {
    const campId = await seedCamp();
    fixture.proposals = [...listingFields, ...recorded.invalidValues];
    fixture.html = listingHtml();

    const { entry } = await crawl([campId]);
    const [proposal] = await proposalsFor(campId);

    expect(proposal!.proposedChanges.campTypes).toBeUndefined();
    expect(proposal!.proposedChanges.registrationStatus).toBeUndefined();
    expect(proposal!.proposedChanges.registrationOpenDate).toBeUndefined();
    const refused = Object.fromEntries(storedRefusedValues(proposal!.rawExtraction).map((r) => [r.field, r.values]));
    expect(refused).toEqual({
      registrationStatus: ['SOLD_OUT'],
      registrationOpenDate: ['January 14'],
      schedules: ['December 21', '2026-12-22'],
      campTypes: ['DAY_CAMP', 'DAY'],
    });
    expect(entry(campId).warnings).toContain(
      'campTypes: "DAY_CAMP", "DAY" not proposed — not one of the allowed values (SUMMER_DAY, SLEEPAWAY, FAMILY, VIRTUAL, WINTER_BREAK, SCHOOL_BREAK)',
    );
    // A session with no year is not a date. This listing has no sessions, so
    // nothing can be archived: the four that were read are proposed, and the
    // reviewer is told an entry was left out.
    expect(proposal!.proposedChanges.schedules).toMatchObject({ old: [], mode: 'populate' });
    expect(proposal!.proposedChanges.schedules!.new).toHaveLength(4);
    expect(entry(campId).warnings).toContain('4 session(s) proposed for a listing that had none. Another entry was dropped, so the list may be missing one.');
    expect(entry(campId).warnings?.some((w) => w.startsWith('sessions change withheld:'))).toBe(false);
    expect(storedDroppedEntries(proposal!.rawExtraction).some((note) => note.startsWith('sessions: 4 proposed, but at least one more entry'))).toBe(true);
    // Capitalised platform names are the declared ones; they are kept.
    expect(proposal!.proposedChanges.socialLinks!.new).toEqual({
      instagram: 'https://www.instagram.com/pineridgecamps/',
      x: 'https://x.com/pineridgecamps/',
      youtube: 'https://www.youtube.com/user/pineridgecamps',
    });

    const applied = await approveAll(proposal!);
    expect(applied.appliedFields).not.toContain('campTypes');
    expect((await campRow(campId)).campTypes).toEqual([]);
    expect((await campRow(campId)).registrationStatus).toBe('OPEN');
  });

  it('still withholds the whole session list when the listing already has sessions', async () => {
    const campId = await seedCamp();
    await getTestPool().query(
      `INSERT INTO "CampSchedule" ("campId", label, "startDate", "endDate") VALUES ($1, 'Earlier term', '2027-08-02', '2027-08-06')`,
      [campId],
    );
    fixture.proposals = [...listingFields, ...recorded.invalidValues];
    fixture.html = listingHtml();

    const { entry } = await crawl([campId]);
    const [proposal] = await proposalsFor(campId);
    // With some sessions unusable the whole list change waits, so approving cannot archive the stored one.
    expect(proposal!.proposedChanges.schedules).toBeUndefined();
    expect(entry(campId).warnings?.some((w) => w.startsWith('sessions change withheld: 4 complete session(s)'))).toBe(true);
    expect((await listRows(campId)).sessions).toEqual([{ start: '2027-08-02', end: '2027-08-06' }]);
  });

  it('refuses an approved campTypes value outside the allowed set (422) instead of reporting it applied', async () => {
    const campId = await seedCamp();
    // The exact proposal a live run produced before values were screened.
    const proposalId = await createProposal({
      campId,
      crawlRunId: await seedRun(),
      sourceUrl: CAMP_URL,
      rawExtraction: { via: 'traverse-recrawl' },
      proposedChanges: { campTypes: { old: [], new: ['DAY_CAMP', 'DAY'], mode: 'populate', confidence: 1, sourceUrl: CAMP_URL } },
      overallConfidence: 1,
      extractionModel: 'traverse:gpt-6.1-sol',
    });
    const proposal = (await getProposal(proposalId))!;
    const session = await openSession(proposal);

    const refusal = await applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: REVIEWER, keepPending: false })
      .then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(ReviewApplyValueError);
    expect((refusal as Error).message).toContain('"campTypes" has value(s) that are not allowed: "DAY_CAMP", "DAY"');

    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });
    const response = await approveRoute(
      new Request(`http://localhost/api/admin/review/${proposalId}/approve`, { method: 'POST', body: JSON.stringify({ reviewSessionId: session.id }) }),
      { params: Promise.resolve({ id: proposalId }) },
    );
    expect(response.status).toBe(422);
    expect((await response.json()).fields).toEqual(['campTypes']);

    expect((await campRow(campId)).campTypes).toEqual([]);
    const after = (await getProposal(proposalId))!;
    expect(after.status).toBe('PENDING');
    expect(after.appliedFields ?? []).toEqual([]);
  });

  it('refuses to empty an enum list', async () => {
    const campId = await seedCamp();
    await getTestPool().query(`UPDATE "Camp" SET "campTypes" = ARRAY['SLEEPAWAY'] WHERE id = $1`, [campId]);
    const proposalId = await createProposal({
      campId, crawlRunId: await seedRun(), sourceUrl: CAMP_URL, rawExtraction: { via: 'traverse-recrawl' },
      proposedChanges: { campTypes: { old: ['SLEEPAWAY'], new: [], mode: 'update', confidence: 1, sourceUrl: CAMP_URL } },
      overallConfidence: 1, extractionModel: 'traverse:gpt-6.1-sol',
    });
    const session = await openSession((await getProposal(proposalId))!);
    const refusal = await applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: REVIEWER, keepPending: false })
      .then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(ReviewApplyValueError);
    expect((refusal as Error).message).toContain('"campTypes" would be emptied');
    expect((await campRow(campId)).campTypes).toEqual(['SLEEPAWAY']);
  });

  it('writes an approved campTypes list to the column it reports as applied', async () => {
    const campId = await seedCamp();
    const propose = async (list: string[]) => createProposal({
      campId,
      crawlRunId: await seedRun(),
      sourceUrl: CAMP_URL,
      rawExtraction: { via: 'traverse-recrawl' },
      proposedChanges: { campTypes: { old: [], new: list, mode: 'populate', confidence: 1, sourceUrl: CAMP_URL } },
      overallConfidence: 1,
      extractionModel: 'traverse:gpt-6.1-sol',
    });
    const singular = async () => (await getTestPool().query(`SELECT "campType" FROM "Camp" WHERE id = $1`, [campId])).rows[0].campType;

    // The camp is seeded SLEEPAWAY. It stays the single type while the list still has it.
    const applied = await approveAll((await getProposal(await propose(['SUMMER_DAY', 'SLEEPAWAY'])))!);
    expect(applied.appliedFields).toEqual(['campTypes']);
    expect((await campRow(campId)).campTypes).toEqual(['SUMMER_DAY', 'SLEEPAWAY']);
    expect(await singular()).toBe('SLEEPAWAY');

    // A list without it: the single type follows the list instead of contradicting it.
    await approveAll((await getProposal(await propose(['FAMILY'])))!);
    expect((await campRow(campId)).campTypes).toEqual(['FAMILY']);
    expect(await singular()).toBe('FAMILY');
  });
});

describe('a crawl advances the crawl clock, not the verification clock', () => {
  it('records the crawl on lastCrawledAt, leaves lastVerifiedAt alone, and stops reselecting the camp', async () => {
    const crawled = await seedCamp();
    const waiting = await seedCamp('pine-ridge-waiting', 'Pine Ridge Waiting');
    // This test exercises rotation for two distinct provider pages.
    await getTestPool().query(`UPDATE "Camp" SET "websiteUrl" = 'https://waiting.example.test/camps' WHERE id = $1`, [waiting]);
    fixture.proposals = listingFields;
    fixture.html = listingHtml();

    expect((await resolveCrawlCandidates({ priority: 'never_crawled', limit: 10 })).map((c) => c.id).sort()).toEqual([crawled, waiting].sort());
    const before = Date.now();
    await crawl([crawled]);

    const row = await campRow(crawled);
    expect(new Date(row.lastCrawledAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(new Date(row.lastCrawlAttemptAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    // A crawl is not a verification.
    expect(row.lastVerifiedAt).toBeNull();
    expect(row.dataConfidence).toBe('PLACEHOLDER');

    expect((await resolveCrawlCandidates({ priority: 'never_crawled', limit: 10 })).map((c) => c.id)).toEqual([waiting]);
    // Same score otherwise: the camp that has waited longest is first.
    expect((await resolveCrawlCandidates({ priority: 'stale', limit: 10 })).map((c) => c.id)).toEqual([waiting, crawled]);
    expect((await resolveCrawlCandidates({ priority: 'stale', limit: 1 })).map((c) => c.id)).toEqual([waiting]);

    // Once both were crawled today, the one crawled longer ago goes first.
    // A reviewer verifying it in between changes nothing: the queue keys on
    // the crawl clock, not on "lastVerifiedAt".
    await crawl([waiting]);
    await getTestPool().query(`UPDATE "Camp" SET "lastVerifiedAt" = now() WHERE id = $1`, [crawled]);
    expect((await resolveCrawlCandidates({ priority: 'stale', limit: 10 })).map((c) => c.id)).toEqual([crawled, waiting]);
  });

  it('a failed crawl records the attempt only, so a failing camp rotates behind an untried one', async () => {
    const failing = await seedCamp();
    const untried = await seedCamp('pine-ridge-untried', 'Pine Ridge Untried');
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    fixture.providerFails = true;

    const { entry } = await crawl([failing]);
    expect(entry(failing).status).toBe('error');
    const row = await campRow(failing);
    expect(row.lastCrawledAt).toBeNull();
    expect(row.lastCrawlAttemptAt).not.toBeNull();
    expect(row.lastExtractedContentDigest).toBeNull();

    // Still never crawled, but no longer ahead of a camp that was never tried.
    expect((await resolveCrawlCandidates({ priority: 'never_crawled', limit: 10 })).map((c) => c.id)).toEqual([untried, failing]);
  });
});

describe('an unchanged page is not re-read by the model', () => {
  it('skips extraction when only per-request noise differs, and re-extracts when the content changes', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml({ request: '1790821483', cfEmail: '6201030f1222060f0c114c0d1005' });

    const first = await crawl([campId]);
    expect(first.entry(campId).status).toBe('ok');
    expect(modelRequests()).toBe(1);
    expect((await campRow(campId)).lastExtractedContentDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    const firstCrawledAt = (await campRow(campId)).lastCrawledAt as Date;

    // The same page fetched again: new script timings, new CDN email token.
    fixture.html = listingHtml({ request: '1790822331', cfEmail: '35565458457551585b461b5a4752' });
    const second = await crawl([campId]);
    const firstRef = parseSnapshotSourceRef((await proposalsFor(campId))[0]!.snapshotRef!)!;
    const stored = await (fixture.store as SnapshotStore).latest(campId);
    expect(stored!.bodyHash).not.toBe(firstRef.bodyHash); // the raw bytes did change
    expect(modelRequests()).toBe(1); // and still no second model call
    expect(second.entry(campId).status).toBe('no_changes');
    expect(second.entry(campId).skipped).toBe('content_unchanged');
    expect(campLogOutcomeNote(second.entry(campId))).toBe('Page text unchanged since the last complete extraction — not re-read by the model');
    expect(await proposalsFor(campId)).toHaveLength(1);
    expect(second.run.newProposals).toBe(0);
    expect(((await campRow(campId)).lastCrawledAt as Date).getTime()).toBeGreaterThanOrEqual(firstCrawledAt.getTime());

    // A real change (a price) is read again.
    fixture.html = listingHtml().replace('$3,850', '$3,950');
    const third = await crawl([campId]);
    expect(modelRequests()).toBe(2);
    expect(third.entry(campId).skipped).toBeUndefined();
  });

  it('extracts a page whose earlier crawl captured it but never finished extracting, even on a 304', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    // Served only if a request matches neither rule below, i.e. if a re-crawl
    // failed to send the validator. It has no programs, so that would fail.
    fixture.html = '<html><body><main><h1>Not the listing</h1></main></body></html>';
    fixture.responses = [
      { status: 304, whenHeaders: { 'if-none-match': '"listing-v1"' }, repeat: true },
      { body: listingHtml(), headers: { 'content-type': 'text/html; charset=utf-8', etag: '"listing-v1"' }, withoutHeaders: ['if-none-match'], repeat: true },
    ];

    // Crawl 1: snapshot captured (with a validator), extraction failed.
    fixture.providerFails = true;
    const first = await crawl([campId]);
    expect(first.entry(campId).status).toBe('error');
    expect(await (fixture.store as SnapshotStore).latest(campId)).toBeDefined();

    // Crawl 2: the server answers 304 to that snapshot's validator. The page
    // was never extracted, so it is extracted now instead of skipped forever.
    fixture.providerFails = false;
    const second = await crawl([campId]);
    expect(second.entry(campId).status).toBe('ok');
    expect(second.entry(campId).skipped).toBeUndefined();
    expect(await proposalsFor(campId)).toHaveLength(1);

    // Crawl 3: 304 again, and now the text on record was extracted: skipped.
    const before = modelRequests();
    const third = await crawl([campId]);
    expect(modelRequests()).toBe(before);
    expect(third.entry(campId).status).toBe('no_changes');
    expect(third.entry(campId).skipped).toBe('content_unchanged');
  });
});

describe('explicit crawl targets', () => {
  it('never expands an empty target set or an archived camp to a directory crawl', async () => {
    const id = await seedCamp();
    expect((await crawl([])).stored.totalCamps).toBe(0);
    expect((await crawl([], { campIds: undefined, providerIds: ['absent'] })).stored.totalCamps).toBe(0);
    await getTestPool().query('UPDATE "Camp" SET "archivedAt" = now() WHERE id = $1', [id]);
    expect((await crawl([id])).stored.totalCamps).toBe(0);
    expect(await proposalsFor(id)).toEqual([]);
  });
});

describe('a run never stays RUNNING after it stopped', () => {
  it('ends FAILED when the run itself throws', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();

    const thrown = await runCrawlPipeline({
      triggeredBy: 'test:real-crawl',
      trigger: 'SCHEDULED',
      campIds: [campId],
      onProgress: (event) => { if (event.type === 'camp_processing') throw new Error('progress stream closed'); },
    }).then(() => null, (error: unknown) => error);
    expect((thrown as Error).message).toBe('progress stream closed');

    const { rows } = await getTestPool().query(`SELECT status, "completedAt", "errorLog" FROM "CrawlRun"`);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('FAILED');
    expect(rows[0].completedAt).not.toBeNull();
    expect(rows[0].errorLog.at(-1).error).toBe('run aborted: progress stream closed');
  });

  it('closes out a run whose process died, when the next run starts, and leaves a live run alone', async () => {
    const pool = getTestPool();
    const dead = await pool.query<{ id: string }>(
      `INSERT INTO "CrawlRun" ("triggeredBy", trigger, "totalCamps", "startedAt") VALUES ('cron:scheduled-crawl', 'SCHEDULED', 3, now() - interval '2 hours') RETURNING id`,
    );
    // Old start, but it logged a camp a minute ago: still alive.
    const slow = await pool.query<{ id: string }>(
      `INSERT INTO "CrawlRun" ("triggeredBy", trigger, "totalCamps", "startedAt", "campLog")
       VALUES ('manual', 'MANUAL', 3, now() - interval '2 hours', $1::jsonb) RETURNING id`,
      [JSON.stringify([{ campId: 'c', processedAt: new Date(Date.now() - 60_000).toISOString() }])],
    );
    const fresh = await pool.query<{ id: string }>(
      `INSERT INTO "CrawlRun" ("triggeredBy", trigger, "totalCamps") VALUES ('manual', 'MANUAL', 3) RETURNING id`,
    );

    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);

    const status = async (id: string) => (await getCrawlRun(id))!;
    expect((await status(dead.rows[0]!.id)).status).toBe('FAILED');
    expect((await status(dead.rows[0]!.id)).completedAt).not.toBeNull();
    expect((await status(dead.rows[0]!.id)).errorLog.at(-1)!.error).toContain('never finished');
    expect((await status(slow.rows[0]!.id)).status).toBe('RUNNING');
    expect((await status(fresh.rows[0]!.id)).status).toBe('RUNNING');
    // Idempotent: nothing left to reap.
    expect(await failStaleCrawlRuns()).toEqual([]);
  });
});

/** Work the queue as the worker does until this request is done, and give its run. */
async function readQueued(id: string) {
  for (let i = 0; i < 100; i++) {
    await readNextStaffCrawl();
    const request = await getStaffCrawl(id);
    if (request?.finished) {
      if (!request.run) throw new Error('the crawl could not run: ' + request.error);
      return (await getCrawlRun(request.run))!;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the queued crawl did not finish');
}

describe('a recrawl a reviewer asks for never loses the pending proposal', () => {
  async function manualRecrawl(campId: string, body: Record<string, unknown> = {}) {
    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });
    const response = await recrawlRoute(
      new Request(`http://localhost/api/admin/camps/${campId}/crawl`, { method: 'POST', body: JSON.stringify(body) }),
      { params: Promise.resolve({ campId }) },
    );
    expect(response.status).toBe(202);
    return readQueued((await response.json()).waiting.id);
  }

  it('a full retry from follow-up checks all fields and rejects stale or date-only requests', async () => {
    const campId = await seedCamp();
    fixture.html = listingHtml();
    fixture.proposals = listingFields;
    const failedRunId = await seedRun();
    await getTestPool().query(`UPDATE "CrawlRun" SET status='FAILED', "errorLog"=$2 WHERE id=$1`,
      [failedRunId, JSON.stringify([{ campId, url: CAMP_URL, error: 'no usable answer' }])]);
    const retry = { failedRunId, websiteUrl: CAMP_URL, fullRecrawl: true };
    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });
    async function attempt(body: Record<string, unknown>) {
      const response = await recrawlRoute(new Request('http://localhost', {
        method: 'POST', body: JSON.stringify(body),
      }), { params: Promise.resolve({ campId }) });
      return response.status;
    }
    expect(await attempt({ ...retry, datesOnly: true })).toBe(400);
    expect(await attempt({ ...retry, failedRunId: 'earlier-run' })).toBe(409);
    expect(await attempt({ ...retry, websiteUrl: 'https://other.example' })).toBe(409);
    expect(modelRequests()).toBe(0);
    const run = await manualRecrawl(campId, retry);
    expect(run.processedCamps).toBe(1);
    expect(run.errorCount).toBe(0);
    expect(JSON.stringify(fixture.runtimes.at(-1)?.requests[0])).toContain('items[].contactPhone');
    expect(await attempt(retry)).toBe(409);
  });

  it('retries only the current failure and leaves the next full crawl eligible', async () => {
    const campId = await seedCamp();
    fixture.html = listingHtml();
    const failedRunId = await seedRun();
    const db = getTestPool();
    await db.query(`UPDATE "Camp" SET "lastCrawlAttemptAt" = now() WHERE id = $1`, [campId]);
    await db.query(`UPDATE "CrawlRun" SET status='FAILED', "errorLog"=$2 WHERE id=$1`,
      [failedRunId, JSON.stringify([{ campId, url: CAMP_URL, error: 'no usable answer' }])]);
    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });
    async function checkConflict(runId: string | undefined, websiteUrl: string, datesOnly = false) {
      const response = await recrawlRoute(new Request('http://localhost', {
        method: 'POST', body: JSON.stringify({ failedRunId: runId, websiteUrl, datesOnly }),
      }), { params: Promise.resolve({ campId }) });
      expect(response.status).toBe(409);
    }
    await checkConflict('old-run', CAMP_URL);
    await checkConflict(failedRunId, CAMP_URL, true);
    await checkConflict(undefined, CAMP_URL, true);
    await checkConflict(failedRunId, 'https://other.example');
    expect(modelRequests()).toBe(0);
    fixture.proposals = [recorded.programs[0]];
    const run = await manualRecrawl(campId, { failedRunId, websiteUrl: CAMP_URL });
    expect(run.processedCamps).toBe(1);
    expect(run.errorCount).toBe(0);
    expect(modelRequests()).toBe(1);
    const request = JSON.stringify(fixture.runtimes.at(-1)?.requests[0]);
    expect(request).toContain('items[].schedules[].startDate');
    expect(request).not.toContain('items[].contactPhone');
    await checkConflict(failedRunId, CAMP_URL);
    fixture.proposals = listingFields;
    await crawl([campId]);
    expect(modelRequests()).toBe(2);
  });

  it('extracts an unchanged page again and replaces the pending proposal only once the new one exists', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [pending] = await proposalsFor(campId);
    expect(modelRequests()).toBe(1);

    const run = await manualRecrawl(campId);
    expect(run.status).toBe('COMPLETED');
    // Forced: the unchanged page was read again, not skipped.
    expect(modelRequests()).toBe(2);
    expect(run.campLog[0]!.skipped).toBeUndefined();
    const after = await proposalsFor(campId);
    expect(after.map((p) => [p.id === pending!.id, p.status])).toEqual([[true, 'SKIPPED'], [false, 'PENDING']]);
  });

  it('leaves the pending proposal pending when the recrawl writes nothing', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [pending] = await proposalsFor(campId);

    fixture.providerFails = true;
    const run = await manualRecrawl(campId);
    expect(run.status).toBe('FAILED');
    const after = await proposalsFor(campId);
    expect(after.map((p) => [p.id, p.status])).toEqual([[pending!.id, 'PENDING']]);
  });

  it('keeps the pending proposal when the replacement cannot be written', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [pending] = await proposalsFor(campId);
    const pool = getTestPool();
    await pool.query(`CREATE OR REPLACE FUNCTION block_proposal_insert() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fixture: proposal insert blocked'; END $$ LANGUAGE plpgsql`);
    await pool.query(`CREATE TRIGGER block_proposal_insert BEFORE INSERT ON "CampChangeProposal" FOR EACH ROW EXECUTE FUNCTION block_proposal_insert()`);

    const run = await manualRecrawl(campId);
    expect(run.errorCount).toBe(1);
    // The insert failed, so nothing was superseded.
    expect((await proposalsFor(campId)).map((p) => [p.id, p.status])).toEqual([[pending!.id, 'PENDING']]);
  });

  it('leaves exactly one pending proposal when two recrawls finish together', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);

    for (let round = 0; round < 4; round++) {
      await Promise.all([manualRecrawl(campId), manualRecrawl(campId)]);
      const statuses = (await proposalsFor(campId)).map((p) => p.status);
      expect(statuses.filter((status) => status === 'PENDING')).toHaveLength(1);
      expect(statuses.filter((status) => status === 'SKIPPED')).toHaveLength(statuses.length - 1);
    }

    // The same guarantee at the write itself, with nothing else in the way.
    const runId = await seedRun();
    await Promise.all(Array.from({ length: 8 }, () => createProposal({
      campId, crawlRunId: runId, sourceUrl: CAMP_URL, rawExtraction: { via: 'traverse-recrawl' },
      proposedChanges: { city: { old: 'Florissant', new: 'Divide', mode: 'update', sourceUrl: CAMP_URL } },
      overallConfidence: 1, extractionModel: 'traverse:gpt-6.1-sol',
    })));
    expect((await proposalsFor(campId)).filter((p) => p.status === 'PENDING')).toHaveLength(1);
  });
});

describe('model evaluations replay reviewed pages without touching listings', () => {
  const startRun = async (limit = 10, ruleReviews = false) => (await getTestPool().query<{ id: string }>(
    `INSERT INTO "EvalRun"(model, "answerLimit", "caseLimit", "ruleReviews", "startedBy") VALUES ('stand-in@test', 4096, $1, $2, $3) RETURNING id`,
    [limit, ruleReviews, REVIEWER])).rows[0]!.id;
  const totals = async (runId: string) => (await evalOverview()).runs.find((run) => run.id === runId)!;

  it('builds a case from a review, scores a model that reads the page the same way, and one that reads less', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [proposal] = await proposalsFor(campId);
    const fields = Object.keys(proposal!.proposedChanges);
    // Nothing reviewed yet: no case. A stale request for a model that is not offered is refused.
    expect(await addCasesFromReviews(REVIEWER)).toMatchObject({ considered: 0, added: 0 });
    await expect(createRun({ model: 'not-registered@nowhere', answerLimit: 4096, caseLimit: 5, ruleReviews: false }, REVIEWER)).rejects.toBeInstanceOf(EvalRequestError);
    await approveAll(proposal!);
    const listingBefore = JSON.stringify([await campRow(campId), await listRows(campId)]);

    expect(await addCasesFromReviews(REVIEWER)).toMatchObject({ considered: 1, added: 1, pageMissing: 0 });
    expect(await addCasesFromReviews(REVIEWER)).toMatchObject({ considered: 0, added: 0 });
    const overview = await evalOverview();
    expect(overview.cases).toMatchObject({ active: 1, reviewed: 1, rules: 0, applied: fields.length });
    expect(overview.caseList[0]).toMatchObject({ origin: 'review', applied: fields.length, kept: 0, retired: false });

    // The same answers as the reviewed read: every applied value is read again.
    const same = await startRun();
    expect(await runEvaluation(same, { provider: createReplayProvider(listingFields).provider })).toBe('finished');
    expect(await runEvaluation(same, { provider: createReplayProvider(listingFields).provider })).toBe(false);
    expect(await totals(same)).toMatchObject({ status: 'DONE', cases: 1, read: 1, scored: fields.length, matched: fields.length, accuracy: 1 });

    // A model that never reports a price or a session misses exactly those.
    const partial = (listingFields as { fieldPath: string }[]).filter((answer) => !/pricing|schedules/.test(answer.fieldPath));
    const less = await startRun();
    await runEvaluation(less, { provider: createReplayProvider(partial).provider });
    const lessTotals = await totals(less);
    expect(lessTotals).toMatchObject({ read: 1, scored: fields.length, readScored: fields.length, matched: fields.length - 2 });
    expect(lessTotals.accuracy).toBeCloseTo((fields.length - 2) / fields.length);
    const detail = await evalRunDetail(less);
    expect(detail[0]!.fields).toMatchObject({ pricing: 'missing', schedules: 'missing' });
    expect(overview.fields).toEqual([]);
    expect((await evalOverview()).fields.find((row) => row.run === less && row.field === 'pricing')).toMatchObject({ scored: 1, matched: 0 });

    // A model that cannot answer: the page counts as unread and nothing as right.
    const broken = await startRun();
    await runEvaluation(broken, { provider: { name: 'stand-in:broken', extract: async () => { throw new Error('Provider rejected the request', { cause: new Error('secret provider detail') }); } } });
    const brokenTotals = await totals(broken);
    expect(brokenTotals).toMatchObject({ read: 0, matched: 0, scored: fields.length, readScored: 0 });
    expect(JSON.stringify(await evalRunDetail(broken))).not.toContain('secret provider detail');
    expect((await evalRunDetail(broken))[0]!.reason).toBe('The provider rejected the request. Check that the account can use this model and has credit.');

    // No run changed the listing, asked a provider for a page, or left a proposal.
    expect(JSON.stringify([await campRow(campId), await listRows(campId)])).toBe(listingBefore);
    expect((await proposalsFor(campId)).map((p) => p.status)).toEqual(['APPROVED']);

    // Out of time before the first page: the run waits, the open page asks for
    // the next step, and that step reads what is left. A stopped run takes no more.
    const stepped = await startRun();
    expect(await runEvaluation(stepped, { deadlineMs: -1, provider: createReplayProvider(listingFields).provider })).toBe('paused');
    expect(await totals(stepped)).toMatchObject({ status: 'QUEUED', cases: 0 });
    expect(await runEvaluation(stepped, { provider: createReplayProvider(listingFields).provider })).toBe('finished');
    expect(await totals(stepped)).toMatchObject({ status: 'DONE', cases: 1, matched: fields.length, reason: null });
    const stopped = await startRun();
    expect(await stopRun(stopped)).toBe(true);
    expect(await stopRun(stopped)).toBe(false);
    expect(await runEvaluation(stopped, { provider: createReplayProvider(listingFields).provider })).toBe(false);
    expect(await totals(stopped)).toMatchObject({ status: 'DONE', cases: 0 });
    // Stopped while a page was being read: that page's result is not kept.
    const midway = await startRun();
    const slow = createReplayProvider(listingFields).provider;
    await runEvaluation(midway, { provider: { ...slow, extract: async (...args: Parameters<typeof slow.extract>) => { await stopRun(midway); return slow.extract(...args); } } });
    expect(await totals(midway)).toMatchObject({ status: 'DONE', cases: 0, reason: 'Stopped by an admin. The pages read so far are scored.' });

    // A retired case is skipped, and a run with nothing to read says so.
    const caseId = overview.caseList[0]!.id;
    expect(await setCaseRetired(caseId, true, REVIEWER)).toBe(true);
    expect(await setCaseRetired(caseId, true, REVIEWER)).toBe(false);
    const empty = await startRun();
    await runEvaluation(empty, { provider: createReplayProvider(listingFields).provider });
    expect(await totals(empty)).toMatchObject({ status: 'FAILED', cases: 0, reason: 'There are no cases to run.' });
    expect(await setCaseRetired(caseId, false, REVIEWER)).toBe(true);
  });

  it('replays a page the way the crawl first asked: a retry as a retry, a fact recheck for its facts', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    const { run } = await crawl([campId]);
    const [proposal] = await proposalsFor(campId);
    await approveAll(proposal!);
    // The crawl's own log says how the page was read. Here: as a retry of a failed read.
    await getTestPool().query(`UPDATE "CrawlRun" SET "campLog" = jsonb_set("campLog", '{0,budget,focused}', 'true') WHERE id = $1`, [run.id]);
    await addCasesFromReviews(REVIEWER);
    const stored = async () => (await getTestPool().query<{ id: string; read: unknown }>(`SELECT id, read FROM "EvalCase"`)).rows[0]!;
    expect((await stored()).read).toEqual({ focused: true });

    const asked: Parameters<typeof runTraverseRecrawlForCamp>[0][] = [];
    const reader: typeof runTraverseRecrawlForCamp = async (options) => { asked.push(options); return runTraverseRecrawlForCamp(options); };
    const replay = async () => {
      const id = await startRun();
      await runEvaluation(id, { reader, provider: createReplayProvider(listingFields).provider });
      return asked.at(-1)!;
    };
    expect(await replay()).toMatchObject({ catalog: true, askAgain: true, mode: 'replay' });
    // The replay really read the page: nothing here is an error swallowed by the run.
    expect((await evalOverview()).runs[0]).toMatchObject({ cases: 1, errors: 0 });
    expect((await replay()).facts).toBeUndefined();
    await getTestPool().query(`UPDATE "EvalCase" SET read = '{"facts":["schedules","pricing"]}'`);
    expect(await replay()).toMatchObject({ catalog: false, facts: ['schedules', 'pricing'] });
    expect((await replay()).askAgain).toBeUndefined();
    // A listing with a saved heading is never asked for facts alone.
    await getTestPool().query(`UPDATE "EvalCase" SET listing = listing || '{"programHeading":"Summer Camps"}'`);
    expect(await replay()).toMatchObject({ catalog: false, askAgain: true });
    expect((await replay()).facts).toBeUndefined();
    await getTestPool().query(`UPDATE "EvalCase" SET read = '{}', listing = listing - 'programHeading'`);
    expect(await replay()).toMatchObject({ catalog: false, askAgain: true });
  });

  it('keeps cases from the rule-based pass apart and scores a turned-down suggestion made again', async () => {
    const campId = await seedCamp();
    fixture.proposals = [...listingFields];
    fixture.html = listingHtml();
    await crawl([campId]);
    const [proposal] = await proposalsFor(campId);
    const session = await getOrCreateSurveyReviewSessionForProposal(proposal!, { actorId: REVIEWER });
    const events = buildReviewSessionEvents({
      ...(session.snapshot as ReviewQueueSessionState),
      decisionsByItemName: Object.fromEntries(session.snapshot.items.map((item) =>
        [item.metadata.name, item.metadata.name.includes('applicationUrl') ? 'accept-proposed' as const : 'keep-current' as const])),
    });
    await replaceSurveyReviewEvents({ proposalId: proposal!.id, reviewSessionId: session.id, proposal: proposal!, events, actorEmail: REVIEWER });
    await applyProposalReview({ proposalId: proposal!.id, reviewSessionId: session.id, reviewer: REVIEWER, keepPending: false,
      notes: "Checked pineridge.example.test on Dec 17, 2026 against today's page. Applied: applicationUrl." });
    expect(await addCasesFromReviews(REVIEWER)).toMatchObject({ added: 1 });
    expect((await evalOverview()).cases).toMatchObject({ active: 1, reviewed: 0, rules: 1, applied: 1 });

    // Left out unless asked for.
    const without = await startRun(10, false);
    await runEvaluation(without, { provider: createReplayProvider(listingFields).provider });
    expect(await totals(without)).toMatchObject({ status: 'FAILED', cases: 0 });
    const kept = Object.keys(proposal!.proposedChanges).length - 1;
    const withRules = await startRun(10, true);
    await runEvaluation(withRules, { provider: createReplayProvider(listingFields).provider });
    // The one applied value is read again, and every turned-down suggestion is made again.
    expect(await totals(withRules)).toMatchObject({ read: 1, scored: 1, matched: 1, declined: kept, repeated: kept });
  });
});

describe('a crawl after an approval does not ask the reviewer again about the same page', () => {
  type Answer = { fieldPath: string; value: unknown; excerpt: string };
  /** The same reading, worded the way a second model run words it. */
  function reworded(proposals: readonly unknown[]): unknown[] {
    return (proposals as Answer[]).map((proposal) => {
      // Same excerpt, a slightly different value.
      if (proposal.fieldPath === 'items[].applicationUrl') return { ...proposal, value: 'https://register.pineridge.example/apply/' };
      // Same value, cited with a line more of the page.
      if (proposal.fieldPath.startsWith('items[].ageGroups[].') && proposal.excerpt === 'Ages 8 - 10') return { ...proposal, excerpt: '15 Day Sessions\n*Ages 8 - 10*' };
      return proposal;
    });
  }
  // Two camp types, each cited from the page.
  const campTypes = [
    { fieldPath: 'items[].campTypes[]', value: 'SLEEPAWAY', confidence: 1, excerpt: 'Month-long Sessions', locator: null, occurrenceHint: 1 },
    { fieldPath: 'items[].campTypes[]', value: 'SUMMER_DAY', confidence: 1, excerpt: '15 Day Sessions', locator: null, occurrenceHint: 1 },
  ];

  it('withholds a different reading of the same page text, says so, and proposes everything once the page changes', async () => {
    const campId = await seedCamp();
    fixture.proposals = [...listingFields, ...campTypes];
    fixture.html = listingHtml();
    await crawl([campId]);
    const [first] = await proposalsFor(campId);
    // Every row of a proposed list carries its own citation.
    expect(first!.proposedChanges.schedules!.rowCitations).toHaveLength((first!.proposedChanges.schedules!.new as unknown[]).length);
    expect(first!.rawExtraction.contentFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    await approveAll(first!);

    // The approval changed the camp, so the page is read once more. The
    // second answer also leaves one camp type out, as a real model did.
    fixture.proposals = [...reworded(listingFields), campTypes[0]];
    const after = await crawl([campId]);
    expect(modelRequests()).toBe(2);
    expect(after.entry(campId).status).toBe('no_changes');
    expect(after.run.newProposals).toBe(0);
    expect((await proposalsFor(campId)).map((p) => p.status)).toEqual(['APPROVED']);
    // What was withheld is named on the crawl log, and the row is labelled.
    expect([...after.entry(campId).notProposedAgain!].sort()).toEqual(['ageGroups', 'applicationUrl', 'campTypes']);
    expect(campLogHeldBackLabel(after.entry(campId))).toBe('3 not re-proposed');
    expect(campLogOutcomeNote(after.entry(campId))).toMatch(/^No new proposal — 3 field\(s\) were read differently but not proposed again/);
    expect(after.entry(campId).warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/^campTypes: read differently this time but not proposed again — the page text is unchanged since a reviewer approved this field on \d{4}-\d{2}-\d{2}$/),
    ]));
    expect((await campRow(campId)).applicationUrl).toBe('https://register.pineridge.example/apply');
    expect((await campRow(campId)).campTypes).toEqual(['SLEEPAWAY', 'SUMMER_DAY']);

    // A reviewer's recrawl asks again: nothing is withheld.
    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });
    const forced = await recrawlRoute(new Request(`http://localhost/api/admin/camps/${campId}/crawl`, { method: 'POST', body: '{}' }), { params: Promise.resolve({ campId }) });
    const forcedRun = await readQueued((await forced.json()).waiting.id);
    expect(forcedRun!.campLog[0]!.status).toBe('ok');
    expect(forcedRun!.campLog[0]!.notProposedAgain).toBeUndefined();
    const asked = (await proposalsFor(campId)).at(-1)!;
    expect(Object.keys(asked.proposedChanges).sort()).toEqual(['ageGroups', 'applicationUrl', 'campTypes']);
    await updateProposalStatus(asked.id, 'REJECTED', REVIEWER, 'already decided');
    expect(modelRequests()).toBe(3);

    // After the rejection the page is read once more (the settled-result
    // rule), and the approved fields are withheld again; then it is settled.
    const afterReject = await crawl([campId]);
    expect(afterReject.entry(campId).notProposedAgain).toBeDefined();
    expect(modelRequests()).toBe(4);
    const settled = await crawl([campId]);
    expect(settled.entry(campId).skipped).toBe('content_unchanged');

    // The page changes (a price). Nothing is withheld any more: every field
    // the model now reads differently is proposed, the reworded ones included.
    fixture.html = listingHtml().replace('$3,850', '$3,950');
    fixture.proposals = ([...reworded(listingFields), ...campTypes] as Answer[]).map((proposal) => ({
      ...proposal,
      value: proposal.value === 3850 ? 3950 : proposal.value,
      excerpt: proposal.excerpt.replace('$3,850', '$3,950'),
    }));
    const changed = await crawl([campId]);
    expect(modelRequests()).toBe(5);
    expect(changed.entry(campId).status).toBe('ok');
    expect(changed.entry(campId).notProposedAgain).toBeUndefined();
    const proposals = await proposalsFor(campId);
    expect(proposals.map((p) => p.status)).toEqual(['APPROVED', 'REJECTED', 'PENDING']);
    expect(Object.keys(proposals[2]!.proposedChanges).sort()).toEqual(['ageGroups', 'applicationUrl', 'pricing']);
  });

  it('does not ask again about suggestions a reviewer turned down, until the page changes or the value is edited', async () => {
    const campId = await seedCamp();
    fixture.proposals = [...listingFields, ...campTypes];
    fixture.html = listingHtml();
    await crawl([campId]);
    const [first] = await proposalsFor(campId);
    const fields = Object.keys(first!.proposedChanges);
    expect(fields.length).toBeGreaterThan(3);
    const kept = (await campRow(campId));

    // The reviewer approves one field and keeps the listing's value for the rest.
    const session = await getOrCreateSurveyReviewSessionForProposal(first!, { actorId: REVIEWER });
    const events = buildReviewSessionEvents({
      ...(session.snapshot as ReviewQueueSessionState),
      decisionsByItemName: Object.fromEntries(session.snapshot.items.map((item) =>
        [item.metadata.name, item.metadata.name.includes('campTypes') ? 'accept-proposed' as const : 'keep-current' as const])),
    });
    await replaceSurveyReviewEvents({ proposalId: first!.id, reviewSessionId: session.id, proposal: first!, events, actorEmail: REVIEWER });
    const applied = await applyProposalReview({ proposalId: first!.id, reviewSessionId: session.id, reviewer: REVIEWER, keepPending: false });
    expect(applied.appliedFields).toEqual(['campTypes']);
    const remembered = async () => (await getTestPool().query<{ reviewKept: Record<string, { at: string; fingerprint: string }> }>(
      `SELECT "reviewKept" FROM "Camp" WHERE id = $1`, [campId])).rows[0]!.reviewKept;
    expect(Object.keys(await remembered()).sort()).toEqual(fields.filter((field) => field !== 'campTypes').sort());
    expect(Object.values(await remembered()).every((entry) => entry.fingerprint === first!.rawExtraction.contentFingerprint)).toBe(true);
    expect((await campRow(campId)).applicationUrl).toBe(kept.applicationUrl);

    // The approval changed the camp, so the page is read once more. Nothing
    // is asked again: one field was approved and the rest were kept.
    const after = await crawl([campId]);
    expect(after.entry(campId).status).toBe('no_changes');
    expect(after.run.newProposals).toBe(0);
    expect(after.entry(campId).warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/not proposed again — the page text is unchanged since a reviewer kept the listing's value on \d{4}-\d{2}-\d{2}$/),
    ]));
    expect((await crawl([campId])).entry(campId).skipped).toBe('content_unchanged');

    // Editing a kept field by hand forgets that decision for that field only.
    await updateAdminCampFields(campId, [['applicationUrl', 'https://pineridge.example.test/old-form']], REVIEWER);
    expect(Object.keys(await remembered())).not.toContain('applicationUrl');
    const edited = await crawl([campId]);
    expect(Object.keys((await proposalsFor(campId)).at(-1)!.proposedChanges)).toEqual(['applicationUrl']);
    expect(edited.run.newProposals).toBe(1);

    // Rejecting what is left keeps the listing's value for it too.
    const again = (await proposalsFor(campId)).at(-1)!;
    const rejectSession = await getOrCreateSurveyReviewSessionForProposal(again, { actorId: REVIEWER });
    expect(await rejectCurrentProposal({ id: again.id, reviewer: REVIEWER, reviewSessionId: rejectSession.id, expectedEventCount: 0, appliedFields: [] })).toBe(true);
    expect(Object.keys(await remembered())).toContain('applicationUrl');
    const settled = await crawl([campId]);
    expect(settled.run.newProposals).toBe(0);

    // A changed page asks about everything it now reads differently.
    fixture.html = listingHtml().replace('$3,850', '$3,950');
    fixture.proposals = ([...listingFields, ...campTypes] as Answer[]).map((proposal) => ({
      ...proposal,
      value: proposal.value === 3850 ? 3950 : proposal.value,
      excerpt: proposal.excerpt.replace('$3,850', '$3,950'),
    }));
    await crawl([campId]);
    const reopened = (await proposalsFor(campId)).at(-1)!;
    expect(reopened.status).toBe('PENDING');
    expect(Object.keys(reopened.proposedChanges).length).toBeGreaterThan(3);
  });

  it('proposes a changed price on a changed page even when its row cites text that does not hold the price', async () => {
    const campId = await seedCamp();
    // The junior tier is cited by its header, which states no amount.
    const headerCited = (amount: number) => (listingFields as Answer[]).map((proposal) =>
      proposal.fieldPath.startsWith('items[].pricing[].') && proposal.excerpt.startsWith('15 Day Sessions')
        ? { ...proposal, excerpt: '15 Day Sessions', value: proposal.value === 3850 ? amount : proposal.value }
        : proposal);
    fixture.proposals = headerCited(3850);
    fixture.html = listingHtml();
    await crawl([campId]);
    await approveAll((await proposalsFor(campId))[0]!);
    expect((await listRows(campId)).prices.map((row) => row.amount)).toEqual([3850, 7400]);

    fixture.html = listingHtml().replace('$3,850', '$3,950');
    fixture.proposals = headerCited(3950);
    const changed = await crawl([campId]);

    expect(changed.entry(campId).status).toBe('ok');
    const [, second] = await proposalsFor(campId);
    expect(second!.status).toBe('PENDING');
    expect((second!.proposedChanges.pricing!.new as { amount: number }[]).map((row) => row.amount).sort()).toEqual([3850, 7400].map((n) => (n === 3850 ? 3950 : n)));
  });

  it('never treats a list approved from an incomplete read as the page\'s list', async () => {
    const campId = await seedCamp();
    // The part of the page that was read held only the first program.
    fixture.proposals = (listingFields as (Answer & { locator: string })[]).filter((proposal) => proposal.locator.startsWith('items[0]'));
    fixture.html = listingHtml();
    process.env.TRAVERSE_CHUNK_SIZE = '1000';
    fixture.failAfterFirstCall = true;
    const partial = await crawl([campId]);
    expect(partial.entry(campId).incomplete?.reason).toBe('provider-failure');
    const [first] = await proposalsFor(campId);
    // An incomplete read records no page fingerprint for an approval to copy.
    expect(first!.rawExtraction.contentFingerprint).toBeUndefined();
    await approveAll(first!);
    const sources = (await getTestPool().query<{ fieldSources: Record<string, { contentFingerprint?: string }> }>(`SELECT "fieldSources" FROM "Camp" WHERE id = $1`, [campId])).rows[0]!.fieldSources;
    expect(Object.values(sources).some((source) => source.contentFingerprint !== undefined)).toBe(false);
    const partialRows = await listRows(campId);

    // The same page, read in full: what the partial read missed is proposed.
    fixture.failAfterFirstCall = false;
    delete process.env.TRAVERSE_CHUNK_SIZE;
    fixture.proposals = listingFields;
    const full = await crawl([campId]);
    expect(full.entry(campId).incomplete).toBeUndefined();
    expect(full.entry(campId).status).toBe('ok');
    expect(full.entry(campId).notProposedAgain).toBeUndefined();
    const [, second] = await proposalsFor(campId);
    expect(second!.status).toBe('PENDING');
    const proposedSessions = (second!.proposedChanges.schedules?.new as unknown[] | undefined)?.length ?? 0;
    expect(proposedSessions).toBeGreaterThan(partialRows.sessions.length);
  });

  it('returns the re-derived verification from the approve route', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [proposal] = await proposalsFor(campId);
    const session = await openSession(proposal!);
    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });

    const response = await approveRoute(
      new Request(`http://localhost/api/admin/review/${proposal!.id}/approve`, { method: 'POST', body: JSON.stringify({ reviewSessionId: session.id }) }),
      { params: Promise.resolve({ id: proposal!.id }) },
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.verification.dataConfidence).toBe('PLACEHOLDER');
    expect(body.verification.missingRequirements.map((requirement: { id: string }) => requirement.id)).toEqual(
      ['description', 'campType', 'category', 'registrationStatus', 'city', 'websiteUrl', 'sessions-verified'],
    );
  });
});

describe('crawl timestamps come from the database clock', () => {
  it('stamps a proposal after the per-camp lock, so the last writer is the latest proposal', async () => {
    const campId = await seedCamp();
    const runId = await seedRun();
    const holder = await getTestPool().connect();
    let released: Date;
    let writing: Promise<string>;
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`camp-proposal:${campId}`]);
      // The writer's transaction starts now and waits for the lock.
      writing = createProposal({
        campId, crawlRunId: runId, sourceUrl: CAMP_URL, rawExtraction: { via: 'traverse-recrawl' },
        proposedChanges: { city: { old: 'Florissant', new: 'Divide', mode: 'update', sourceUrl: CAMP_URL } },
        overallConfidence: 1, extractionModel: 'traverse:gpt-6.1-sol',
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      released = (await holder.query<{ at: Date }>('SELECT clock_timestamp() AS at')).rows[0]!.at;
      await holder.query('COMMIT');
    } finally {
      holder.release();
    }
    const id = await writing!;
    const { rows } = await getTestPool().query<{ createdAt: Date }>(`SELECT "createdAt" FROM "CampChangeProposal" WHERE id = $1`, [id]);
    // Stamped after the lock was granted, not when the transaction began.
    expect(rows[0]!.createdAt.getTime()).toBeGreaterThanOrEqual(released!.getTime());
  });

  it('records an unchanged page\'s freshness on the database clock, whatever the application clock says', async () => {
    const pool = getTestPool();
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);

    // Every value written to "lastCrawledAt" from here on, with the database time of the write.
    await pool.query(`CREATE TABLE crawled_at_log (written TIMESTAMPTZ, at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp())`);
    await pool.query(`CREATE OR REPLACE FUNCTION log_crawled_at() RETURNS trigger AS $$ BEGIN INSERT INTO crawled_at_log (written) VALUES (NEW."lastCrawledAt"); RETURN NEW; END $$ LANGUAGE plpgsql`);
    await pool.query(`CREATE TRIGGER log_crawled_at BEFORE UPDATE OF "lastCrawledAt" ON "Camp" FOR EACH ROW EXECUTE FUNCTION log_crawled_at()`);
    try {
      // An application clock one hour ahead of the database.
      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now: Date.now() + 3_600_000 });
      const second = await crawl([campId]);
      expect(second.entry(campId).skipped).toBe('content_unchanged');
      const { rows } = await pool.query<{ off: number }>(`SELECT abs(extract(epoch FROM (written - at)))::float AS off FROM crawled_at_log`);
      // The unchanged-page write and the attempt write.
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row.off).toBeLessThan(60);
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS log_crawled_at ON "Camp"`);
      await pool.query(`DROP TABLE IF EXISTS crawled_at_log`);
    }
  });
});

describe('the unchanged-page skip only applies to a settled result', () => {
  it('retries a crawl whose proposal could not be written', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    const pool = getTestPool();
    await pool.query(`CREATE OR REPLACE FUNCTION block_proposal_insert() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fixture: proposal insert blocked'; END $$ LANGUAGE plpgsql`);
    await pool.query(`CREATE TRIGGER block_proposal_insert BEFORE INSERT ON "CampChangeProposal" FOR EACH ROW EXECUTE FUNCTION block_proposal_insert()`);

    const first = await crawl([campId]);
    expect(first.run.errorCount).toBe(1);
    expect(first.stored.errorLog.at(-1)!.error).toContain('proposal insert blocked');
    expect(await proposalsFor(campId)).toHaveLength(0);
    // Nothing durable came of this crawl, so nothing says the page was read.
    const row = await campRow(campId);
    expect(row.lastExtractedContentDigest).toBeNull();
    expect(row.lastCrawledAt).toBeNull();
    expect(row.lastCrawlAttemptAt).not.toBeNull();

    await pool.query(`DROP TRIGGER block_proposal_insert ON "CampChangeProposal"`);
    const second = await crawl([campId]);
    expect(second.entry(campId).status).toBe('ok');
    expect(second.entry(campId).skipped).toBeUndefined();
    expect(await proposalsFor(campId)).toHaveLength(1);
  });

  it('does not record an incomplete read as the text that was extracted', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    process.env.TRAVERSE_CHUNK_SIZE = '1000';
    fixture.failAfterFirstCall = true;

    const first = await crawl([campId]);
    expect(first.entry(campId).incomplete?.reason).toBe('provider-failure');
    expect((await campRow(campId)).lastExtractedContentDigest).toBeNull();

    // Same page, provider healthy: it is read in full, not skipped.
    fixture.failAfterFirstCall = false;
    delete process.env.TRAVERSE_CHUNK_SIZE;
    const before = modelRequests();
    const second = await crawl([campId]);
    expect(modelRequests()).toBeGreaterThan(before);
    expect(second.entry(campId).skipped).toBeUndefined();
    expect(second.entry(campId).incomplete).toBeUndefined();
    expect((await campRow(campId)).lastExtractedContentDigest).toMatch(/^sha256:/);
  });

  // The rule compares "last crawl" with "decided/changed since". Both are
  // stamped by the database, so an application clock that runs behind or
  // ahead of it (here by 25 ms and by 5 s) changes nothing.
  it.each([0, -25, 25, -5000, 5000])('proposes again after a rejection, and once more after the camp data changes (app clock %i ms off the database)', async (skewMs) => {
    if (skewMs !== 0) vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now: Date.now() + skewMs });
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [first] = await proposalsFor(campId);

    // Pending: the proposal already carries this page's reading.
    await crawl([campId]);
    expect(modelRequests()).toBe(1);

    // Rejected: the page still says it, so it is read and proposed again.
    await updateProposalStatus(first!.id, 'REJECTED', REVIEWER, 'not now');
    const afterReject = await crawl([campId]);
    expect(modelRequests()).toBe(2);
    expect(afterReject.entry(campId).status).toBe('ok');
    const [, second] = await proposalsFor(campId);
    expect(second!.status).toBe('PENDING');
    expect(Object.keys(second!.proposedChanges).sort()).toEqual(['ageGroups', 'applicationUrl', 'pricing', 'schedules']);

    // Approved: the stored data changed after the last crawl, so the page is
    // compared against it once more. Nothing differs now, and that settles it.
    await approveAll(second!);
    const afterApprove = await crawl([campId]);
    expect(modelRequests()).toBe(3);
    expect(afterApprove.entry(campId).status).toBe('no_changes');
    expect(afterApprove.entry(campId).skipped).toBeUndefined();
    const settled = await crawl([campId]);
    expect(modelRequests()).toBe(3);
    expect(settled.entry(campId).skipped).toBe('content_unchanged');
    expect(await proposalsFor(campId)).toHaveLength(2);
  });
});

describe('batch accept runs the same checks as a single approve', () => {
  async function twoCorroboratingProposals(campId: string) {
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    await crawl([campId], { forceExtract: true });
    const proposals = await proposalsFor(campId);
    expect(proposals).toHaveLength(2);
    return proposals;
  }
  const batch = async (campId: string, proposalId: string, field: string) =>
    applyBatchAcceptedClaims(getTestPool(), {
      selections: [{ proposalId, field }],
      actor: REVIEWER,
      historyByCamp: await getCampProposalHistoryBatch(getTestPool(), [campId]),
    });

  it('protects an empty field from batch approval even if a caller bypasses the queue', async () => {
    const campId = await seedCamp();
    const [, second] = await twoCorroboratingProposals(campId);
    const result = await batch(campId, second!.id, 'applicationUrl');
    expect(result.outcomes[0]?.status).toBe('excluded_not_corroborated');
    expect((await campRow(campId)).applicationUrl).toBeNull();
  });

  it('applies a corroborated field whose excerpt cites the prepared text', async () => {
    const campId = await seedCamp();
    await getTestPool().query(`UPDATE "Camp" SET "applicationUrl"='https://pineridge.example/old' WHERE id=$1`, [campId]);
    const [, second] = await twoCorroboratingProposals(campId);
    const result = await batch(campId, second!.id, 'applicationUrl');
    expect(result.outcomes).toEqual([{ proposalId: second!.id, field: 'applicationUrl', status: 'applied' }]);
    expect((await campRow(campId)).applicationUrl).toBe('https://register.pineridge.example/apply');
  });

  it('refuses an inexact citation and writes nothing', async () => {
    const campId = await seedCamp();
    await getTestPool().query(`UPDATE "Camp" SET "applicationUrl"='https://pineridge.example/old' WHERE id=$1`, [campId]);
    const [, second] = await twoCorroboratingProposals(campId);
    await getTestPool().query(
      `UPDATE "CampChangeProposal" SET "proposedChanges" = jsonb_set("proposedChanges", '{applicationUrl,excerpt}', $2::jsonb) WHERE id = $1`,
      [second!.id, JSON.stringify('[Enroll Today?](https://register.pineridge.example/apply)')],
    );
    const result = await batch(campId, second!.id, 'applicationUrl');
    expect(result.outcomes).toHaveLength(1);
    expect(result.outcomes[0]!.status).toBe('error');
    expect(result.outcomes[0]!.message).toContain('does not match the stored source text exactly');
    expect((await campRow(campId)).applicationUrl).toBe('https://pineridge.example/old');
  });

  it('refuses a value outside the allowed set with the same message as a single approve', async () => {
    const campId = await seedCamp();
    const changes = { registrationStatus: { old: 'OPEN', new: 'SOLD_OUT', mode: 'update' as const, confidence: 1, sourceUrl: CAMP_URL } };
    const make = async () => createProposal({
      campId, crawlRunId: await seedRun(), sourceUrl: CAMP_URL, rawExtraction: { via: 'traverse-recrawl' },
      proposedChanges: changes, overallConfidence: 1, extractionModel: 'traverse:gpt-6.1-sol',
    });
    await make();
    const second = await make();
    const result = await batch(campId, second, 'registrationStatus');
    expect(result.outcomes[0]!.status).toBe('error');
    expect(result.outcomes[0]!.message).toContain('"registrationStatus" has value(s) that are not allowed: "SOLD_OUT"');
    expect((await campRow(campId)).registrationStatus).toBe('OPEN');
  });
});

describe('a database that has not had the crawl-state migration', () => {
  it('fails the crawl with an instruction and a FAILED run, from the pipeline and from the cron route', async () => {
    const campId = await seedCamp();
    const pool = getTestPool();
    await pool.query(`ALTER TABLE "Camp" DROP COLUMN "lastCrawlAttemptAt", DROP COLUMN "lastExtractedContentDigest"`);

    const thrown = await runCrawlPipeline({ triggeredBy: 'test:real-crawl', trigger: 'MANUAL', campIds: [campId] })
      .then(() => null, (error: unknown) => error);
    expect(thrown).toBeInstanceOf(CrawlSchemaOutdatedError);
    expect((thrown as Error).message).toContain('npm run db:migrate');

    process.env.CRON_SECRET = 'test-secret';
    await pool.query(`INSERT INTO "CrawlSchedule" (id, enabled, priority, "batchSize") VALUES ('default', true, 'stale', 1)
                      ON CONFLICT (id) DO UPDATE SET enabled = true, priority = 'stale', "batchSize" = 1`);
    const response = await cronRoute(new Request('http://localhost/api/cron/crawl', { headers: { authorization: 'Bearer test-secret' } }));
    expect(response.status).toBe(500);
    expect((await response.json()).error).toContain('migration 022_camp_crawl_attempt_and_content_digest');

    requireAdminAccessMock.mockResolvedValue({ access: { email: REVIEWER } });
    const manual = await recrawlRoute(
      new Request(`http://localhost/api/admin/camps/${campId}/crawl`, { method: 'POST', body: '{}' }),
      { params: Promise.resolve({ campId }) },
    );
    await expect(readQueued((await manual.json()).waiting.id)).rejects.toThrow(/npm run db:migrate/);

    const runs = await pool.query(`SELECT status, trigger, "errorLog" FROM "CrawlRun" ORDER BY "startedAt"`);
    expect(runs.rows.map((row) => [row.trigger, row.status])).toEqual([['MANUAL', 'FAILED'], ['SCHEDULED', 'FAILED'], ['MANUAL', 'FAILED']]);
    expect(runs.rows[0].errorLog[0].error).toContain('npm run db:migrate');
  });
});

describe('what the skip is keyed on', () => {
  const settled = { lastExtractedContentDigest: 'sha256:abc', latestProposalStatus: null, latestProposalDecidedSinceCrawl: null, changedSinceCrawl: false };

  it('decides each case of the settled-result rule', () => {
    expect(skipEligibleFingerprint(settled, false)).toBe('sha256:abc');
    expect(skipEligibleFingerprint(settled, true)).toBeNull();
    expect(skipEligibleFingerprint({ ...settled, lastExtractedContentDigest: null }, false)).toBeNull();
    expect(skipEligibleFingerprint({ ...settled, latestProposalStatus: 'REJECTED', latestProposalDecidedSinceCrawl: true }, false)).toBeNull();
    expect(skipEligibleFingerprint({ ...settled, latestProposalStatus: 'SKIPPED', latestProposalDecidedSinceCrawl: true }, false)).toBeNull();
    // Rejected before the last crawl: that crawl already read the page again.
    expect(skipEligibleFingerprint({ ...settled, latestProposalStatus: 'REJECTED', latestProposalDecidedSinceCrawl: false }, false)).toBe('sha256:abc');
    expect(skipEligibleFingerprint({ ...settled, latestProposalStatus: 'APPROVED', changedSinceCrawl: true }, false)).toBeNull();
    // Pending wins over "data changed": the pending proposal carries this page's reading.
    expect(skipEligibleFingerprint({ ...settled, latestProposalStatus: 'PENDING', changedSinceCrawl: true }, false)).toBe('sha256:abc');
    // A listing that may have lost dates or a price to a dropped quote is read once more.
    expect(skipEligibleFingerprint({ ...settled, underRead: true }, false)).toBeNull();
    expect(skipEligibleFingerprint({ ...settled, underRead: false }, false)).toBe('sha256:abc');
    expect(skipEligibleFingerprint({ ...settled, latestProposalStatus: 'PENDING', underRead: true }, false)).toBe('sha256:abc');
  });

  it('keeps skipping a camp with a pending proposal after its data changes (a partial approval)', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [pending] = await proposalsFor(campId);
    await getTestPool().query(
      `INSERT INTO "CampChangeLog" ("campId", "proposalId", "changedBy", "fieldName", "oldValue", "newValue") VALUES ($1, $2, $3, 'applicationUrl', NULL, 'x')`,
      [campId, pending!.id, REVIEWER],
    );

    const again = await crawl([campId]);
    expect(modelRequests()).toBe(1);
    expect(again.entry(campId).skipped).toBe('content_unchanged');
    expect((await proposalsFor(campId)).map((p) => p.status)).toEqual(['PENDING']);
  });

  it('reads an unchanged page again when the model changes', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    await crawl([campId]);
    expect(modelRequests()).toBe(1);

    fixture.model = 'gpt-7-next';
    const other = await crawl([campId]);
    expect(modelRequests()).toBe(2);
    expect(other.entry(campId).skipped).toBeUndefined();
  });
});

describe('test isolation', () => {
  it('writes snapshots under a temp directory, not the developer\'s local store', () => {
    expect(SNAPSHOT_STORE_ROOT.startsWith(os.tmpdir())).toBe(true);
    expect(SNAPSHOT_STORE_ROOT).not.toContain('.kontourai');
  });
});

describe('directory-wide refresh', () => {
  it('shares one extraction across batches but refuses a different program at the same URL', async () => {
    const junior = await seedCamp('junior', 'Pine Ridge Junior Camp');
    const other = await seedCamp('other', 'Winter Lessons');
    fixture.proposals = recorded.programs.filter(p => (p as {locator:string}).locator.startsWith('items[0]'));
    fixture.html = listingHtml();
    const pageCache = new Map();
    const first = await crawl([junior], { pageCache, dueOnly: true });
    expect(first.entry(junior).status).toBe('ok');
    const second = await crawl([other], { pageCache, dueOnly: true });
    expect(second.entry(other).error).toContain('ambiguous-multi-item');
    expect(await proposalsFor(other)).toHaveLength(0);
    expect(modelRequests()).toBe(1);
  });

  it('re-reads stale snapshots and treats a guarded review as preserved rather than a failed crawl', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [pending] = await proposalsFor(campId);
    const pool = getTestPool();
    await pool.query(`UPDATE "CampChangeProposal" SET "createdAt"=now()-interval '60 days',
      "proposedChanges"="proposedChanges" || '{"contactPhone":{"old":null,"new":"555"}}'::jsonb WHERE id=$1`, [pending!.id]);
    await pool.query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=now()-interval '2 days' WHERE id=$1`, [campId]);
    const next = await crawl([campId], { staleReviewsOnly: true });
    expect(modelRequests()).toBe(2);
    expect(next.stored).toMatchObject({ errorCount: 0, newProposals: 0, status: 'COMPLETED' });
    expect(next.entry(campId).status).toBe('review_preserved');
    expect((await getProposal(pending!.id))!.status).toBe('PENDING');
  });

  it('retains unread sections when an incomplete refresh cannot replace a saved review', async () => {
    const campId = await seedCamp();
    fixture.proposals = listingFields;
    fixture.html = listingHtml();
    await crawl([campId]);
    const [pending] = await proposalsFor(campId);
    const pool = getTestPool();
    await pool.query(`UPDATE "CampChangeProposal" SET "createdAt"=now()-interval '60 days' WHERE id=$1`, [pending!.id]);
    await pool.query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=now()-interval '2 days' WHERE id=$1`, [campId]);
    process.env.TRAVERSE_CHUNK_SIZE = '1000';
    fixture.failAfterFirstCall = true;
    const next = await crawl([campId], { staleReviewsOnly: true });
    expect(next.entry(campId).status).toBe('review_preserved');
    expect(next.entry(campId).incomplete?.reason).toBe('provider-failure');
    expect(next.entry(campId).coverage?.unread).toBeGreaterThan(0);
    expect(next.stored.newProposals).toBe(0);
    expect((await getProposal(pending!.id))!.status).toBe('PENDING');
  });

  it('keeps reviewer work on failed refresh and replaces only the exact saved version on success', async () => {
    const campId = await seedCamp();
    const input = {
      campId, crawlRunId: await seedRun(), sourceUrl: CAMP_URL, overallConfidence: 0.8,
      rawExtraction: {}, extractionModel: 'fixture', snapshotRef: 'snapshot', snapshotBodyHash: 'hash',
      proposedChanges: { city: { old: 'Florissant', new: 'Denver', mode: 'update' as const } },
    };
    const id = await createProposal(input);
    const session = await openSession((await getProposal(id))!);
    const count = await getTestPool().query('SELECT count(*)::int AS n FROM "SurveyReviewEvent" WHERE "proposalId"=$1',[id]);
    const version = { id, reviewSessionId: session.id, expectedEventCount: count.rows[0].n, appliedFields: [] };
    const refresh = { ...input, crawlRunId: await seedRun(), refreshGuard: version };
    await expect(createProposal({ ...refresh, snapshotRef: null })).rejects.toThrow('review-preserved');
    await expect(createProposal({ ...refresh, proposedChanges: {} })).rejects.toThrow('review-preserved');
    await expect(createProposal({ ...refresh, rawExtraction: { incomplete: {} } })).rejects.toThrow('review-preserved');
    await expect(createProposal({ ...refresh, refreshGuard: { ...version, expectedEventCount: 0 } })).rejects.toThrow('review-preserved');
    expect((await getProposal(id))?.status).toBe('PENDING');
    const replacement = await createProposal(refresh);
    expect((await getProposal(id))?.status).toBe('SKIPPED');
    expect((await getProposal(replacement))?.status).toBe('PENDING');
    expect((await getTestPool().query('SELECT id FROM "SurveyReviewEvent" WHERE "proposalId"=$1',[id])).rowCount).toBe(version.expectedEventCount);
    await expect(createProposal(refresh)).rejects.toThrow('review-preserved');
  });

  it('requires a fresh season check before applying an older saved registration choice', async () => {
    const campId = await seedCamp();
    const id = await createProposal({
      campId, crawlRunId: await seedRun(), sourceUrl: CAMP_URL, overallConfidence: 0.99,
      rawExtraction: {}, extractionModel: 'fixture',
      proposedChanges: { registrationOpenDate: { old: null, new: '2020-01-07' } },
    });
    await expect(approveAll((await getProposal(id))!)).rejects.toThrow('confirm the season');
    expect((await getProposal(id))?.status).toBe('PENDING');
  });

  it('rolls back the listing and the decision if its edit history cannot be saved', async () => {
    const campId = await seedCamp();
    const pool = getTestPool();
    const id = await createProposal({
      campId, crawlRunId: await seedRun(), sourceUrl: CAMP_URL, overallConfidence: 0.9,
      rawExtraction: {}, extractionModel: 'fixture',
      proposedChanges: { name: { old: CAMP_NAME, new: 'Change Log Test' } },
    });
    await pool.query(`ALTER TABLE "CampChangeLog" ADD CONSTRAINT test_refuse_log CHECK ("fieldName" <> 'name') NOT VALID`);
    try {
      await expect(approveAll((await getProposal(id))!)).rejects.toThrow('test_refuse_log');
      expect((await getProposal(id))?.status).toBe('PENDING');
      expect((await campRow(campId)).name).toBe(CAMP_NAME);
    } finally {
      await pool.query('ALTER TABLE "CampChangeLog" DROP CONSTRAINT test_refuse_log');
    }
  });

  it('refreshes untouched reviews only when every omitted field has a direct later edit before the crawl', async () => {
    const campId = await seedCamp();
    const pool = getTestPool();
    const input = {
      campId, crawlRunId: await seedRun(), sourceUrl: CAMP_URL, overallConfidence: 0.8,
      rawExtraction: {}, extractionModel: 'fixture', snapshotRef: 'snapshot', snapshotBodyHash: 'hash',
      proposedChanges: { city: { old: 'Florissant', new: 'Denver' } },
    };
    const id = await createProposal(input);
    await pool.query(`UPDATE "CampChangeProposal" SET "createdAt" = now() - interval '40 days' WHERE id = $1`, [id]);
    const stale = { ...input, refreshGuard: 'stale' as const, proposedChanges: { name: { old: CAMP_NAME, new: 'New Name' } } };
    await pool.query(`INSERT INTO "CampChangeLog" ("campId","changedBy","fieldName","changedAt")
      VALUES ($1,'reviewer','address',now()-interval '1 day')`, [campId]);
    await expect(createProposal(stale)).rejects.toThrow('review-preserved');
    await pool.query(`INSERT INTO "CampChangeLog" ("campId","changedBy","fieldName","changedAt")
      VALUES ($1,'reviewer','city',clock_timestamp())`, [campId]);
    await expect(createProposal(stale)).rejects.toThrow('review-preserved');
    await createProposal({ ...stale, crawlRunId: await seedRun() });
    expect((await getProposal(id))?.status).toBe('SKIPPED');
  });

  it('only supersedes an untouched old review with complete, captured evidence for every field', async () => {
    const campId = await seedCamp();
    const input = {
      campId, crawlRunId: await seedRun(), sourceUrl: CAMP_URL, overallConfidence: 0.8,
      rawExtraction: {}, extractionModel: 'fixture', snapshotRef: 'snapshot', snapshotBodyHash: 'hash',
      proposedChanges: { city: { old: null, new: 'Denver', mode: 'populate' as const } },
    };
    const id = await createProposal(input);
    await getTestPool().query(`UPDATE "CampChangeProposal" SET "createdAt" = now() - interval '40 days' WHERE id = $1`, [id]);
    const stale = { ...input, refreshGuard: 'stale' as const };
    expect(await resolveCrawlCandidates({ priority: 'all', limit: 2, staleReviewsOnly: true })).toHaveLength(1);
    await expect(createProposal({ ...input, refreshGuard: 'empty' })).rejects.toThrow('review-preserved');
    await expect(createProposal({ ...stale, proposedChanges: {} })).rejects.toThrow('review-preserved');
    await expect(createProposal({ ...stale, rawExtraction: { incomplete: {} } })).rejects.toThrow('review-preserved');
    await expect(createProposal({ ...stale, snapshotRef: null })).rejects.toThrow('review-preserved');
    expect((await getProposal(id))!.status).toBe('PENDING');
    await getTestPool().query(`UPDATE "CampChangeProposal" SET "appliedFields" = ARRAY['city'] WHERE id = $1`, [id]);
    await expect(createProposal({ ...input, refreshGuard: 'manual' })).rejects.toThrow('review-preserved');
    await getTestPool().query(`UPDATE "CampChangeProposal" SET "appliedFields" = '{}' WHERE id = $1`, [id]);
    const candidates = () => resolveCrawlCandidates({priority:'all',limit:2,staleReviewsOnly:true});
    await getTestPool().query(`UPDATE "CampChangeProposal" SET "feedbackTags"=ARRAY['check'] WHERE id=$1`,[id]);
    expect(await candidates()).toEqual([]);
    await expect(createProposal(stale)).rejects.toThrow('review-preserved');
    await getTestPool().query(`UPDATE "CampChangeProposal" SET "feedbackTags"=NULL,"sourceUrl"='https://other.example/' WHERE id=$1`,[id]);
    expect(await candidates()).toEqual([]);
    await expect(createProposal(stale)).rejects.toThrow('review-preserved');
    await getTestPool().query(`UPDATE "CampChangeProposal" SET "sourceUrl"=$2 WHERE id=$1`,[id,CAMP_URL]);
    const fresh = await createProposal(stale);
    expect((await getProposal(id))!.status).toBe('SKIPPED');
    expect((await getProposal(fresh))!.status).toBe('PENDING');
    await expect(createProposal(stale)).rejects.toThrow('review-preserved');
    await getTestPool().query(`UPDATE "CampChangeProposal" SET "createdAt" = now() - interval '40 days' WHERE id = $1`, [fresh]);
    await openSession((await getProposal(fresh))!);
    await expect(createProposal(stale)).rejects.toThrow('review-preserved');
    expect(await resolveCrawlCandidates({ priority: 'all', limit: 2, staleReviewsOnly: true })).toEqual([]);
  });
});

it('checks the bound winter programs from one captured page without model calls, approval or a proposal', async () => {
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(new Date('2026-12-14T20:00Z'));
  const pool = getTestPool();
  const url = 'https://www.campelim.com/winter';
  const first = await seedCamp('camp-elim-high-school','Camp Elim · High School Winter Camp');
  const second = await seedCamp('camp-elim-simulcamp','Camp Elim · Winter SimulCamp');
  await pool.query(`UPDATE "Camp" SET "communitySlug"='pikes-peak',city='Woodland Park',"websiteUrl"=$1,"lastExtractedContentDigest"='old' WHERE id=ANY($2)`,[url,[first,second]]);
  await pool.query(`INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate") VALUES
    ($1,'Weekend','2027-01-29','2027-01-31'), ($2,'Weekend','2027-02-05','2027-02-07')`,[first,second]);
  const dateCaptures = new Map();
  const options = {
    dateChecks:{ids:new Set([first,second]),captures:dateCaptures}, retryUrls:new Map([[first,url],[second,url]]),
    fetchOptions: {
      sleep:async()=>{},
      egressResolver:async()=>[{address:'93.184.216.34',family:4 as const}],
      egressResponseOracle:{responses:[
        {urlSuffix:'/robots.txt',body:'User-agent: *\nDisallow:',headers:{'content-type':'text/plain'},repeat:true},
        {body:'<h2>High School Winter Camp</h2><p>January 29-31, 2027</p><img src="https://test.example/2025.jpg" alt="Camp"><h2>Winter SimulCamp</h2><p>February 5-7, 2027</p>',headers:{'content-type':'text/html'}, repeat:true},
      ]},
    },
  };
  const result = await crawl([first,second],options);
  expect(dateCaptures.size).toBe(1);
  for (const id of [first,second]) {
    expect(result.entry(id)).toMatchObject({status:'no_changes',fieldsChanged:[]});
    expect(campLogModelLine(result.entry(id))).toContain('2027 dates only');
    expect(await proposalsFor(id)).toEqual([]);
  }
  expect((await pool.query(`SELECT id FROM "Camp" WHERE id=ANY($1) AND "lastCrawledAt" IS NOT NULL
    AND "lastVerifiedAt" IS NULL AND "lastExtractedContentDigest" IS NULL`,[[first,second]])).rowCount).toBe(2);
  const previous = await pool.query('SELECT "lastCrawledAt", "lastCrawlAttemptAt" FROM "Camp" WHERE id=$1', [first]);
  const editedHours = await crawl([first], {
    ...options,
    onProgress: async event => {
      if (event.type === 'camp_processing') {
        await pool.query(`UPDATE "CampSchedule" SET "startTime"='8:00 AM' WHERE "campId"=$1`, [first]);
      }
    },
  });
  expect(editedHours.entry(first).error).toContain('changed during the check');
  const raced = await crawl([first], {
    ...options,
    onProgress: async event => {
      if (event.type === 'camp_processing') {
        await pool.query(`UPDATE "CampSchedule" SET "startDate"='2027-01-28' WHERE "campId"=$1`, [first]);
      }
    },
  });
  expect(raced.entry(first).error).toContain('changed during the check');
  expect(raced.run.errorCount).toBe(1);
  expect((await pool.query('SELECT "lastCrawledAt", "lastCrawlAttemptAt" FROM "Camp" WHERE id=$1', [first])).rows).toEqual(previous.rows);
  const drift = await crawl([first],options);
  expect(drift.entry(first).error).toContain('program-mismatch');
  const { refreshPlan } = await import('@/lib/admin/refresh-plan');
  const plan = await refreshPlan(['pikes-peak']);
  // A later failure must not make the last successful date check look comprehensive.
  for (const id of [first, second]) {
    expect(plan.find(row => row.id === id)?.limited).toBe('Program heading and 2027 dates only');
  }
  await pool.query(`UPDATE "Camp" SET name='Changed program' WHERE id=$1`,[first]);
  const changed = await crawl([first],options);
  expect(changed.run.errorCount).toBe(1);
  expect(fixture.runtimes).toHaveLength(0);
});

it('refuses conflicting retry modes before setting up a paid provider', async()=>{
  const id=await seedCamp();
  fixture.setupFails=true;
  await expect(crawl([id],{
    dateChecks:{ids:new Set([id]),captures:new Map()},
    retryExtraction:true,retryUrls:new Map([[id,CAMP_URL]]),
  })).rejects.toThrow('without model extraction');
  expect(modelRequests()).toBe(0);
});

it('automatically skips only wholly redundant, untouched crawl proposals on published listings', async () => {
  const { resolveRedundantReviews } = await import('@/lib/admin/review-resolution');
  const pool = getTestPool();
  const run = await seedRun();
  const make = async (slug: string, changes: CampChangeProposal['proposedChanges']) => {
    const campId = await seedCamp(slug);
    return createProposal({
      campId,
      sourceUrl: CAMP_URL,
      rawExtraction: {},
      crawlRunId: run,
      extractionModel: 'fixture',
      overallConfidence: 0.5,
      proposedChanges: changes,
    });
  };
  const same = { name: { old: 'Before', new: CAMP_NAME } };
  const id = await make('matched', same);
  await make('mixed', { ...same, city: { old: 'Florissant', new: 'Denver' } });
  await make('unknown', { id: { old: null, new: 'unknown' } });
  await make('empty', {});
  await make('lists', { schedules: { old: [], new: [] } });
  await make('draft', same);
  await pool.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE slug='draft'`);
  await make('changed', same);
  await pool.query(`UPDATE "Camp" SET "websiteUrl"='https://other.example' WHERE slug='changed'`);
  const opened = await make('opened', same);
  await getOrCreateSurveyReviewSessionForProposal((await getProposal(opened))!, { actorId: REVIEWER });
  const feedback = await make('feedback', same);
  await pool.query(`UPDATE "CampChangeProposal" SET "feedbackTags"=ARRAY['review'] WHERE id=$1`, [feedback]);
  expect(await resolveRedundantReviews(20, true)).toMatchObject({ eligible: 1, skipped: 0 });
  expect((await getProposal(id))!.status).toBe('PENDING');
  expect(await resolveRedundantReviews(20, false)).toMatchObject({ eligible: 1, skipped: 1 });
  expect(await getProposal(id)).toMatchObject({ status: 'SKIPPED', reviewedBy: null, appliedFields: [] });
  expect(await resolveRedundantReviews(20, false)).toMatchObject({ eligible: 0, skipped: 0 });
  expect((await pool.query('SELECT * FROM "CampChangeLog"')).rows).toHaveLength(0);
});

it('stages only cited extra options and keeps all dates, times, prices and confidence unchanged', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T20:00Z'));
  const id = await seedCamp(
    'knight-school-wulf-recreation-center',
    'The Knight School • Wulf Recreation Center',
  );
  const pool = getTestPool();
  const url = 'https://tksdenver.jumbula.com/chess-camps';
  await pool.query(`UPDATE "Camp" SET "websiteUrl"=$2,city='Evergreen' WHERE id=$1`, [id, url]);
  await pool.query(
    `INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","startTime","endTime")
    VALUES ($1,'Full day','2027-06-14','2027-06-18','9:00 AM','4:00 PM')`,
    [id],
  );
  const row =
    '<tr><td>Week 2: TKS Elementary Summer Chess Camp at the Wulf Recreation Center!</td>' +
    '<td>Wulf Recreation Center, 5300 S Olive Rd, Evergreen, CO 80439, USA</td><td>Jun 14, 2027 - Jun 18, 2027</td><td>' +
    ['Full Day', 'Morning', 'Afternoon']
      .map((k) => '$245 Tuition - ' + k + ' Camp (06/14/2027-06/18/2027)')
      .join(' ') +
    '</td><td>Enroll</td></tr>';
  const html = '<h2>Summer 2027 Chess Camp Registration</h2><table>' + row + '</table>';
  const options = (body: string, stageAdditions = true) => ({
    retryUrls: new Map([[id, url]]),
    dateChecks: { ids: new Set([id]), captures: new Map(), stageAdditions },
    fetchOptions: {
      sleep: async () => {},
      egressResolver: async () => [{ address: '93.184.216.34', family: 4 as const }],
      egressResponseOracle: {
        responses: [
          {
            urlSuffix: '/robots.txt',
            body: 'User-agent: *\nDisallow:',
            headers: { 'content-type': 'text/plain' },
            repeat: true,
          },
          { body, headers: { 'content-type': 'text/html' }, repeat: true },
        ],
      },
    },
  });
  expect((await crawl([id], options(html, false))).entry(id).status).toBe('error');
  for (const bad of [
    html.replaceAll('18', '19'),
    html.replace('Morning', 'Evening'),
    html.replace('</table>', row + '</table>'),
    html + 'Cancelled',
  ])
    expect((await crawl([id], options(bad))).entry(id).status).toBe('error');
  const race = await crawl([id], {
    ...options(html),
    onProgress: async (event) => {
      if (event.type === 'camp_processing')
        await pool.query(`UPDATE "CampSchedule" SET "earlyDropOff"='8 AM' WHERE "campId"=$1`, [id]);
    },
  });
  expect(race.entry(id).status, race.entry(id).error ?? undefined).toBe('review_preserved');
  expect(await proposalsFor(id)).toEqual([]);
  await pool.query(`UPDATE "CampSchedule" SET "earlyDropOff"=NULL WHERE "campId"=$1`, [id]);
  const result = await crawl([id], options(html));
  expect(result.entry(id)).toMatchObject({ status: 'ok', fieldsChanged: ['schedules'], proposals: 1 });
  expect(result.run.newProposals).toBe(1);
  const [item] = await proposalsFor(id);
  expect(item.status).toBe('PENDING');
  expect(item.proposedChanges.schedules).toMatchObject({
    mode: 'add_items',
    new: [
      { label: 'Full day', startTime: '9:00 AM', endTime: '4:00 PM' },
      { label: 'Morning', startTime: null, endTime: null },
      { label: 'Afternoon', startTime: null, endTime: null },
    ],
  });
  const { exactProposalSnapshot } = await import('@/lib/admin/review-apply');
  const proof = await exactProposalSnapshot(item);
  expect(item.proposedChanges.schedules.rowCitations).toHaveLength(3);
  for (const quote of item.proposedChanges.schedules.rowCitations!)
    expect(proof.citation.text).toContain(quote.excerpt);
  expect((await pool.query('SELECT * FROM "CampSchedule" WHERE "campId"=$1', [id])).rows).toHaveLength(1);
  expect(
    (
      await pool.query(
        'SELECT * FROM "Camp" WHERE id=$1 AND "lastCrawledAt" IS NOT NULL AND "lastVerifiedAt" IS NULL',
        [id],
      )
    ).rowCount,
  ).toBe(1);
  expect(isBatchSelectableFieldClaim(item.proposedChanges.schedules, true, 'schedules')).toBe(false);
  await pool.query(`UPDATE "CampChangeProposal" SET status='REJECTED' WHERE id=$1`, [item.id]);
  const declined = await crawl([id], options(html));
  expect(declined.entry(id).status).toBe('review_preserved');
  expect(await proposalsFor(id)).toHaveLength(1);
  expect(modelRequests()).toBe(0);
});
