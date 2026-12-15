/**
 * tests/integration/crawl-priority-resolver.test.ts — AC1 (campfit#92,
 * Wave 1) for `resolveCrawlCandidates` (lib/admin/crawl-priority.ts),
 * against a real throwaway Postgres.
 *
 * This is the first regression guard for the base-priority SQL that used to
 * live inline in `app/api/admin/crawl/preview/route.ts` (no existing test
 * covered that route before this extraction) — cross-checked against the
 * pre-extraction query's literal WHERE/ORDER BY/scoring text (still visible
 * in `preview/route.ts`'s git history) rather than re-deriving the rule a
 * second, independent way.
 *
 * F1 defense-in-depth: all seed/truncate/assert SQL goes through
 * `./test-db`'s `getTestPool()`; `beforeAll` awaits `assertTestDatabase()`.
 * The module under test keeps using `@/lib/db`'s production pool, remapped
 * to the test database by `global-setup.ts`.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { resolveCrawlCandidates } from "@/lib/admin/crawl-priority";

import { assertTestDatabase, closeTestPool, getTestPool } from "./test-db";

interface Seed {
  slug: string;
  communitySlug: string;
  websiteUrl: string;
  lastVerifiedAt: string | null;
  /** When a crawl last completed for this camp (also its last attempt). Omitted = never crawled. */
  lastCrawledAt?: string;
  registrationStatus: "UNKNOWN" | "OPEN" | "COMING_SOON" | "CLOSED";
  dataConfidence: "PLACEHOLDER" | "STALE" | "VERIFIED";
  description: string;
  neighborhood: string;
}

// Known-by-construction seed set exercising every branch the pre-extraction
// SQL had: never_crawled (lastCrawledAt IS NULL), coming_soon, missing
// (blank description/neighborhood/UNKNOWN status), and plain staleness
// scoring for the rest.
const SEEDS: Seed[] = [
  {
    slug: "never-crawled-1",
    communitySlug: "denver",
    websiteUrl: "https://never-1.example.com",
    lastVerifiedAt: null,
    registrationStatus: "UNKNOWN",
    dataConfidence: "PLACEHOLDER",
    description: "",
    neighborhood: "",
  },
  {
    slug: "never-crawled-2",
    communitySlug: "denver",
    websiteUrl: "https://never-2.example.com",
    lastVerifiedAt: null,
    registrationStatus: "OPEN",
    dataConfidence: "STALE",
    description: "has a description",
    neighborhood: "capitol-hill",
  },
  {
    slug: "very-stale",
    communitySlug: "denver",
    websiteUrl: "https://very-stale.example.com",
    lastVerifiedAt: "2020-01-01T00:00:00.000Z",
    lastCrawledAt: "2020-01-01T00:00:00.000Z",
    registrationStatus: "OPEN",
    dataConfidence: "STALE",
    description: "has a description",
    neighborhood: "five-points",
  },
  {
    slug: "recently-verified",
    communitySlug: "denver",
    websiteUrl: "https://recent.example.com",
    lastVerifiedAt: new Date().toISOString(),
    lastCrawledAt: new Date().toISOString(),
    registrationStatus: "OPEN",
    dataConfidence: "VERIFIED",
    description: "has a description",
    neighborhood: "lodo",
  },
  {
    // Crawled, and no reviewer has verified anything yet. A crawl is not a
    // verification, so "lastVerifiedAt" stays NULL — and that must not make
    // the scheduler think the camp was never crawled.
    slug: "crawled-not-verified",
    communitySlug: "denver",
    websiteUrl: "https://crawled-not-verified.example.com",
    lastVerifiedAt: null,
    lastCrawledAt: new Date().toISOString(),
    registrationStatus: "OPEN",
    dataConfidence: "VERIFIED",
    description: "has a description",
    neighborhood: "baker",
  },
  {
    // The reverse: verified by a person (e.g. seeded from a curated sheet),
    // never crawled.
    slug: "verified-never-crawled",
    communitySlug: "denver",
    websiteUrl: "https://verified-never-crawled.example.com",
    lastVerifiedAt: new Date().toISOString(),
    registrationStatus: "OPEN",
    dataConfidence: "VERIFIED",
    description: "has a description",
    neighborhood: "wash-park",
  },
  {
    slug: "coming-soon",
    communitySlug: "boulder",
    websiteUrl: "https://coming-soon.example.com",
    lastVerifiedAt: "2024-06-01T00:00:00.000Z",
    lastCrawledAt: "2024-06-01T00:00:00.000Z",
    registrationStatus: "COMING_SOON",
    dataConfidence: "VERIFIED",
    description: "has a description",
    neighborhood: "downtown",
  },
  {
    slug: "missing-fields",
    communitySlug: "boulder",
    websiteUrl: "https://missing.example.com",
    lastVerifiedAt: "2024-06-01T00:00:00.000Z",
    lastCrawledAt: "2024-06-01T00:00:00.000Z",
    registrationStatus: "UNKNOWN",
    dataConfidence: "VERIFIED",
    description: "",
    neighborhood: "",
  },
  {
    // No crawlable URL — must never appear in any resolver result, for any
    // priority (mirrors the pre-extraction route's own base WHERE clause).
    slug: "no-website",
    communitySlug: "denver",
    websiteUrl: "",
    lastVerifiedAt: null,
    registrationStatus: "UNKNOWN",
    dataConfidence: "PLACEHOLDER",
    description: "",
    neighborhood: "",
  },
];

async function seedCamps(): Promise<void> {
  const pool = getTestPool();
  for (const s of SEEDS) {
    await pool.query(
      `INSERT INTO "Camp"
        (id, slug, name, "campType", category, "communitySlug", "websiteUrl",
         "lastVerifiedAt", "registrationStatus", "dataConfidence", description, neighborhood,
         "lastCrawledAt", "lastCrawlAttemptAt")
       VALUES ($1, $2, $2, 'SUMMER_DAY', 'SPORTS', $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [
        randomUUID(),
        s.slug,
        s.communitySlug,
        s.websiteUrl,
        s.lastVerifiedAt,
        s.registrationStatus,
        s.dataConfidence,
        s.description,
        s.neighborhood,
        s.lastCrawledAt ?? null,
      ],
    );
  }
}

beforeAll(async () => {
  await assertTestDatabase();
});

afterEach(async () => {
  await getTestPool().query(`TRUNCATE TABLE "Camp" CASCADE`);
});

afterAll(async () => {
  await closeTestPool();
});

describe("resolveCrawlCandidates (AC1)", () => {
  it("applies an exact selection before ranking and keeps the community and cooldown filters", async () => {
    await seedCamps();
    const opts = { priority: "stale" as const, limit: 1, dueOnly: true, communitySlug: "boulder" };
    const campSlugs = ["coming-soon", "never-crawled-1", "missing-%"];
    expect(await sluggify(await resolveCrawlCandidates({ ...opts, campSlugs }))).toEqual(["coming-soon"]);
    expect(await resolveCrawlCandidates({ ...opts, campSlugs: [] })).toEqual([]);
    await getTestPool().query(`UPDATE "Camp" SET "lastCrawlAttemptAt" = now() WHERE slug = 'coming-soon'`);
    expect(await resolveCrawlCandidates({ ...opts, campSlugs })).toEqual([]);
  });

  it("never_crawled: only camps no crawl has completed for, whatever their verification state, and only crawlable ones", async () => {
    await seedCamps();

    const rows = await resolveCrawlCandidates({ priority: "never_crawled", limit: 10 });

    // Look up ids by slug since ids are DB-generated randomUUID()s.
    const slugs = await sluggify(rows);
    // "verified-never-crawled" is in (verified is not crawled);
    // "crawled-not-verified" is out (it was crawled).
    expect(slugs.sort()).toEqual(["never-crawled-1", "never-crawled-2", "verified-never-crawled"].sort());
  });

  it("never_crawled: excludes camps without a crawlable websiteUrl", async () => {
    await seedCamps();
    const rows = await resolveCrawlCandidates({ priority: "never_crawled", limit: 10 });
    const slugs = await sluggify(rows);
    expect(slugs).not.toContain("no-website");
  });

  it("coming_soon: only COMING_SOON camps", async () => {
    await seedCamps();
    const rows = await resolveCrawlCandidates({ priority: "coming_soon", limit: 10 });
    const slugs = await sluggify(rows);
    expect(slugs).toEqual(["coming-soon"]);
  });

  it("finds missing prices and future dates in both staff views, including expired and archived dates", async () => {
    const { getAdminCampsWithQuality } = await import('@/lib/admin/camp-repository');
    await seedCamps();
    const db = getTestPool();
    await db.query(`
      INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","archivedAt")
      SELECT id,'Ended',CURRENT_DATE - 5,CURRENT_DATE - 1,NULL FROM "Camp" WHERE slug='very-stale';
      INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","archivedAt")
      SELECT id,'Archived',CURRENT_DATE + 1,CURRENT_DATE + 2,now() FROM "Camp" WHERE slug='very-stale';
      INSERT INTO "CampPricing" ("campId",label,amount,unit)
      SELECT id,'Free',0,'PER_WEEK' FROM "Camp" WHERE slug='very-stale';
    `);
    const missing = () => resolveCrawlCandidates({ priority: "missing", limit: 20 });
    const rows = await missing();
    expect(rows.find(c => c.name === 'very-stale')?.missingFields).toEqual(['upcoming dates']);
    expect(rows.find(c => c.name === 'never-crawled-1')?.missingFieldCount).toBe(5);
    expect(rows.some(c => c.name === 'no-website')).toBe(false);
    const records = await getAdminCampsWithQuality('active', ['denver']);
    expect(records.find(c => c.slug === 'very-stale')).toMatchObject({ missingFieldCount: 1, missingFields: ['upcoming dates'] });
    expect(records.find(c => c.slug === 'no-website')?.missingFields).toContain('website');
    await db.query(`UPDATE "CampSchedule" SET "archivedAt"=NULL WHERE label='Archived'`);
    expect((await missing()).some(c => c.name === 'very-stale')).toBe(false);
  });

  it("puts imminent openings first, while keeping the cooldown and manual access to hidden names", async () => {
    await seedCamps();
    const db = getTestPool();
    await db.query(`
      UPDATE "Camp" SET "registrationOpenDate"=(now() AT TIME ZONE 'America/Denver')::date + 1,
        "directoryStatus"='PUBLISHED' WHERE slug='coming-soon';
      UPDATE "Camp" SET name='Untitled item 3' WHERE slug='never-crawled-1';
    `);
    const due = () => resolveCrawlCandidates({ priority: 'stale', limit: 20, dueOnly: true });
    const rows = await due();
    expect(rows[0].name).toBe('coming-soon');
    expect(rows[0].openingSoon).toBeTruthy();
    expect(rows.some(c => c.name === 'Untitled item 3')).toBe(false);
    expect((await resolveCrawlCandidates({ priority: 'all', limit: 20 })).some(c => c.name === 'Untitled item 3')).toBe(true);
    expect((await getQueueSummary()).ready).toBe(rows.length);
    await db.query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=now() WHERE slug='coming-soon'`);
    expect((await due()).some(c => c.name === 'coming-soon')).toBe(false);
  });

  it("stale: ordered by priorityScore DESC, then longest since a crawl attempt first, and limit applied", async () => {
    await seedCamps();
    const rows = await resolveCrawlCandidates({ priority: "stale", limit: 2 });
    expect(rows).toHaveLength(2);

    // Never-crawled camps (no crawl attempt → 180pt staleness ceiling)
    // score at least as high as any dated row, and NULLS FIRST breaks ties
    // among equal top scores — so the top of a stale-priority ranking must
    // be dominated by the never-crawled/highest-scoring rows, matching the
    // pre-extraction ORDER BY.
    const scores = rows.map((r) => r.priorityScore);
    expect(scores[0]).toBeGreaterThanOrEqual(scores[1]);

    const all = await resolveCrawlCandidates({ priority: "stale", limit: 100 });
    const allScores = all.map((r) => r.priorityScore);
    const sorted = [...allScores].sort((a, b) => b - a);
    expect(allScores).toEqual(sorted);
    // Same crawlable-only exclusion as every other priority.
    const slugs = await sluggify(all);
    expect(slugs).not.toContain("no-website");
  });

  it("all: behaves like stale (no extra WHERE clause), same crawlable-only base filter", async () => {
    await seedCamps();
    const stale = await resolveCrawlCandidates({ priority: "stale", limit: 100 });
    const all = await resolveCrawlCandidates({ priority: "all", limit: 100 });
    expect(all.map((r) => r.id)).toEqual(stale.map((r) => r.id));
  });

  it("communitySlug as a single string scopes to one community (the route's `community` query param)", async () => {
    await seedCamps();
    const rows = await resolveCrawlCandidates({ priority: "all", limit: 100, communitySlug: "boulder" });
    const slugs = await sluggify(rows);
    expect(slugs.sort()).toEqual(["coming-soon", "missing-fields"].sort());
  });

  it("communitySlug as an array scopes to a moderator's assigned communities", async () => {
    await seedCamps();
    const rows = await resolveCrawlCandidates({
      priority: "all",
      limit: 100,
      communitySlug: ["boulder"],
    });
    const slugs = await sluggify(rows);
    expect(slugs.sort()).toEqual(["coming-soon", "missing-fields"].sort());
  });

  it("communitySlug as an empty array matches zero rows (moderator with no assigned communities), not 'no filter'", async () => {
    await seedCamps();
    const rows = await resolveCrawlCandidates({ priority: "all", limit: 100, communitySlug: [] });
    expect(rows).toEqual([]);
  });
});

/** Resolve seeded ids back to slugs (ids are DB-generated randomUUID()s). */
async function sluggify(rows: { id: string }[]): Promise<string[]> {
  if (rows.length === 0) return [];
  const result = await getTestPool().query<{ slug: string }>(
    `SELECT slug FROM "Camp" WHERE id = ANY($1)`,
    [rows.map((r) => r.id)],
  );
  return result.rows.map((r) => r.slug);
}

import { getQueueSummary } from '@/lib/admin/crawl-queue';
import { getCrawlPreviewCampsByIds, searchCrawlPreviewCamps } from '@/lib/admin/crawl-repository';
import { canRetryExtraction, crawlRetryBlocker, extractionRetryBlocker, getUncrawlableCamps } from '@/lib/admin/crawl-failure-repository';
import { retryTargets } from '@/app/admin/crawls/camp-log-view';

it('rotates due work, scopes counts, and leaves open reviews available only for deliberate retries', async () => {
  await seedCamps();
  const db = getTestPool();
  await db.query(`
    UPDATE "Camp" SET "lastCrawlAttemptAt" = now() WHERE slug = 'never-crawled-1';
    UPDATE "Camp" SET "websiteUrl" = 'https://bad.test https://second.test' WHERE slug = 'very-stale';
    INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence")
      SELECT id, "websiteUrl", '{"schedules":{"new":[{"startDate":"2099-07-19"}]}}', 0.5 FROM "Camp" WHERE slug = 'never-crawled-2';
  `);
  expect(await getQueueSummary(['denver'])).toMatchObject({ active: 7, ready: 1, failed: 0, preserved: 0, pending: 1, needsUrl: 2, recent: 2, upcomingReviews: 1 });
  expect((await getQueueSummary(['boulder'])).upcomingReviews).toBe(0);
  await db.query(`UPDATE "CampChangeProposal" SET "appliedFields" = ARRAY['schedules'] WHERE "campId" =
    (SELECT id FROM "Camp" WHERE slug = 'never-crawled-2')`);
  expect((await getQueueSummary(['denver'])).upcomingReviews).toBe(0);
  expect((await getQueueSummary([])).active).toBe(0);
  const rows = await resolveCrawlCandidates({ priority: 'stale', limit: 20, dueOnly: true, communitySlug: 'denver' });
  expect(await sluggify(rows)).toEqual(['verified-never-crawled']);
  const [pending] = await searchCrawlPreviewCamps('never-crawled-2', 1, ['denver']);
  expect(pending.pendingReview).toBe(true);
  expect(await getCrawlPreviewCampsByIds([pending.id], ['boulder'])).toEqual([]);
  expect(await searchCrawlPreviewCamps('very-stale', 1, null)).toEqual([]);
});

it('limits failed extraction retries before ranking and rejects stale websites and pending reviews', async () => {
  await seedCamps();
  const db = getTestPool();
  const { rows } = await db.query(`SELECT id, slug, "websiteUrl" FROM "Camp" WHERE slug LIKE 'never-crawled-%' ORDER BY slug`);
  const failures = rows.map(c => ({ campId: c.id, url: c.websiteUrl, error: 'no usable answer' }));
  const { rows: [run] } = await db.query(`INSERT INTO "CrawlRun" (status,"errorLog") VALUES ('FAILED',$1) RETURNING id`,
    [JSON.stringify([...failures, failures[1]])]);
  try {
    const opts = { communitySlugs: ['denver'], campSlugs: [rows[0].slug], limit: 1 };
    const [failure] = await getUncrawlableCamps(opts);
    expect(failure.campId).toBe(rows[0].id);
    expect(canRetryExtraction(failure)).toBe(true);
    expect(extractionRetryBlocker(failure)).toBeNull();
    const setup = { ...failure, latestError: 'traverse-recrawl:provider-unavailable: Unknown role' };
    expect(crawlRetryBlocker(setup, 'CONFIG_ERROR')).toBeNull();
    expect(crawlRetryBlocker({ ...setup, pendingReview: true }, 'CONFIG_ERROR')).toBe('pendingReview');
    expect(crawlRetryBlocker({ ...setup, websiteUrl: 'https://new.example' }, 'CONFIG_ERROR')).toBe('changedWebsite');
    expect(crawlRetryBlocker({ ...setup, latestError: 'invalid-config: source' }, 'CONFIG_ERROR')).toBe('otherFailure');
    const empty = { ...failure, latestError: 'traverse-recrawl:no-items: empty page' };
    const ambiguous = { ...failure, latestError: 'traverse-recrawl:ambiguous-multi-item: shared page' };
    expect(crawlRetryBlocker(ambiguous, 'AMBIGUOUS_MATCH')).toBeNull();
    expect(crawlRetryBlocker(empty, 'AMBIGUOUS_MATCH')).toBe('otherFailure');
    expect(crawlRetryBlocker({ ...ambiguous, pendingReview: true }, 'AMBIGUOUS_MATCH')).toBe('pendingReview');
    expect(crawlRetryBlocker({ ...ambiguous, websiteUrl: 'https://other.example' }, 'AMBIGUOUS_MATCH')).toBe('changedWebsite');
    expect(crawlRetryBlocker(empty, 'NO_ITEMS')).toBeNull();
    expect(canRetryExtraction(empty)).toBe(false);
    expect(crawlRetryBlocker(failure, 'NO_ITEMS')).toBe('otherFailure');
    expect(crawlRetryBlocker({ ...empty, latestError: 'review-preserved: protected' }, 'NO_ITEMS')).toBe('otherFailure');
    expect(crawlRetryBlocker({ ...empty, pendingReview: true }, 'NO_ITEMS')).toBe('pendingReview');
    expect(crawlRetryBlocker({ ...empty, websiteUrl: 'https://other.example' }, 'NO_ITEMS')).toBe('changedWebsite');
    expect(extractionRetryBlocker({ ...failure, latestError: 'network: failed' })).toBe('otherFailure');
    expect(extractionRetryBlocker({ ...failure, websiteUrl: null })).toBe('missingWebsite');
    expect(extractionRetryBlocker({ ...failure, pendingReview: true })).toBe('pendingReview');
    expect(extractionRetryBlocker({ ...failure, websiteUrl: 'https://other.example' })).toBe('changedWebsite');
    expect(await getUncrawlableCamps({ ...opts, campSlugs: [] })).toEqual([]);
    expect(await getUncrawlableCamps({ ...opts, communitySlugs: [] })).toEqual([]);
    expect(await getUncrawlableCamps({ ...opts, campId: rows[1].id })).toEqual([]);
    expect(canRetryExtraction({ ...failure, latestError: 'network: failed' })).toBe(false);
    expect(canRetryExtraction({ ...failure, pendingReview: true })).toBe(false);
    expect(canRetryExtraction({ ...failure, websiteUrl: 'https://other.example' })).toBe(false);
  } finally {
    await db.query(`DELETE FROM "CrawlRun" WHERE id = $1`, [run.id]);
  }
});

it('clears resolved failures and excludes archived providers across queue surfaces', async () => {
  await seedCamps();
  const db = getTestPool();
  const { rows: [camp] } = await db.query(`SELECT id FROM "Camp" WHERE slug = 'never-crawled-1'`);
  const { rows: [run] } = await db.query(`INSERT INTO "CrawlRun" (status,"errorLog") VALUES ('FAILED',$1) RETURNING id`,
    [JSON.stringify([{ campId: camp.id, error: 'network: failed' }])]);
  const { rows: [owner] } = await db.query(`INSERT INTO "Provider" (name,slug,"archivedAt") VALUES ('Retired',$1,now()) RETURNING id`, [randomUUID()]);
  try {
    expect((await getUncrawlableCamps()).some(c => c.campId === camp.id)).toBe(true);
    await db.query(`UPDATE "Camp" SET "lastCrawledAt" = now() WHERE id = $1`, [camp.id]);
    expect((await getUncrawlableCamps()).some(c => c.campId === camp.id)).toBe(false);
    await db.query(`UPDATE "Camp" SET "lastCrawledAt" = NULL, "providerId" = $2 WHERE id = $1`, [camp.id, owner.id]);
    expect((await getUncrawlableCamps()).some(c => c.campId === camp.id)).toBe(false);
    expect(await getCrawlPreviewCampsByIds([camp.id], null)).toEqual([]);
    expect((await resolveCrawlCandidates({ priority: 'all', limit: 100 })).some(c => c.id === camp.id)).toBe(false);
  } finally {
    await db.query(`DELETE FROM "CrawlRun" WHERE id = $1`, [run.id]);
    await db.query(`DELETE FROM "Provider" WHERE id = $1`, [owner.id]);
  }
});

it('offers only failed or interrupted targets, never a successful camp or synthetic source ID', () => {
  const run = {
    campIds: ['done', 'broken', 'unstarted'],
    errorLog: ['source:guide', 'broken', 'run'].map(campId => ({ campId, url: '', error: 'failed' })),
    campLog: [{ campId: 'done', status: 'no_changes' }, { campId: 'broken', status: 'error' }] as Parameters<typeof retryTargets>[0]['campLog'],
  };
  expect(retryTargets({ ...run, status: 'COMPLETED' })).toEqual(['broken']);
  expect(retryTargets({ ...run, status: 'FAILED' })).toEqual(['broken', 'unstarted']);
  expect(retryTargets({ ...run, status: 'RUNNING' })).toEqual([]);
});

it('keeps placeholder names in the staff queue and out of the public directory until corrected', async () => {
  const { getCampSlugs } = await import('@/lib/camp-repository');
  const { getAdminCampsWithQuality } = await import('@/lib/admin/camp-repository');
  await seedCamps();
  const db = getTestPool();
  await db.query(`UPDATE "Camp" SET name = ' Untitled item 0 ' WHERE slug = 'never-crawled-1'`);
  expect((await getQueueSummary(['denver'])).needsName).toBe(1);
  expect((await getAdminCampsWithQuality('active', ['denver'])).find(c => c.slug === 'never-crawled-1')?.hasName).toBe(false);
  expect((await getCampSlugs()).some(c => c.slug === 'never-crawled-1')).toBe(false);
  await db.query(`UPDATE "Camp" SET name = 'Renamed, see that row.' WHERE slug = 'never-crawled-1'`);
  expect((await getCampSlugs()).some(c => c.slug === 'never-crawled-1')).toBe(false);
  const { looksLikeArtifactName } = await import('@/lib/ingestion/content-guards');
  for (const name of ['Camp – DEPOSIT', 'Camp – Full Payment', ' Camp: FULL payment ', 'Camp - Deposit']) {
    expect(looksLikeArtifactName(name)).toBe(true);
    await db.query(`UPDATE "Camp" SET name = $1 WHERE slug = 'never-crawled-1'`, [name]);
    expect((await getCampSlugs()).some(c => c.slug === 'never-crawled-1')).toBe(false);
    expect((await getQueueSummary(['denver'])).needsName).toBe(1);
  }
  expect(looksLikeArtifactName('Camp Deposit Creek')).toBe(false);
  await db.query(`UPDATE "Camp" SET name = 'Camp Deposit Creek' WHERE slug = 'never-crawled-1'`);
  expect((await getCampSlugs()).some(c => c.slug === 'never-crawled-1')).toBe(true);
});

it('puts a corrected website back in rotation and records the exact link change', async () => {
  const { updateAdminCampFields } = await import('@/lib/admin/camp-repository');
  const { isValidHttpUrl } = await import('@/lib/admin/onboarding-validation');
  expect(isValidHttpUrl('https://a.example/list https://b.example/list')).toBe(false);
  await seedCamps();
  const db = getTestPool();
  const { rows: [camp] } = await db.query(`UPDATE "Camp" SET "lastCrawlAttemptAt" = now() - interval '10 minutes'
    WHERE slug = 'never-crawled-1' RETURNING id`);
  const due = async () => (await resolveCrawlCandidates({ priority: 'all', limit: 20, dueOnly: true })).some(c => c.id === camp.id);
  expect(await due()).toBe(false);
  await updateAdminCampFields(camp.id, [['websiteUrl', 'https://never-1.example.com/summer']], 'moderator');
  expect(await due()).toBe(true);
  expect((await db.query(`SELECT "oldValue"::jsonb AS "oldValue", "newValue"::jsonb AS "newValue" FROM "CampChangeLog" WHERE "campId" = $1`, [camp.id])).rows)
    .toEqual([{ oldValue: 'https://never-1.example.com', newValue: 'https://never-1.example.com/summer' }]);
});

it('counts protected reviews separately and supersedes obsolete retry targets across both log formats', async () => {
  await seedCamps();
  const db = getTestPool();
  const { rows: [a,b] } = await db.query(`SELECT id FROM "Camp" WHERE slug IN ('never-crawled-1','never-crawled-2') ORDER BY slug`);
  const ids = [randomUUID(),randomUUID(),randomUUID()];
  try {
    await db.query(`INSERT INTO "CrawlRun" (id,"startedAt","errorLog","campLog") VALUES
      ($1,now()-interval '3 days',$4,'[]'),
      ($2,now()-interval '2 days','[]',$5),
      ($3,now()-interval '1 day',$6,'[]')`, [
      ...ids,
      JSON.stringify([{campId:a.id,error:'network: failed'}, {campId:b.id,error:'review-preserved: previous'}]),
      JSON.stringify([{campId:a.id,status:'review_preserved',url:'https://never-1.example.com'}]),
      JSON.stringify([{campId:b.id,error:'network: failed'}]),
    ]);
    const [row] = await getUncrawlableCamps({campId:a.id});
    expect(row).toMatchObject({latestRunId:ids[1],pendingReview:false, failureCount:1});
    expect(extractionRetryBlocker(row)).toBe('otherFailure');
    expect((await getUncrawlableCamps({campId:b.id}))[0]).toMatchObject({latestRunId:ids[2],failureCount:1});
    expect(await getQueueSummary(['denver'])).toMatchObject({failed:1,preserved:1});
    expect(await getQueueSummary(['boulder'])).toMatchObject({failed:0,preserved:0});
    await db.query(`UPDATE "Camp" SET "lastCrawledAt"=now() WHERE id=$1`,[a.id]);
    expect(await getUncrawlableCamps({campId:a.id})).toEqual([]);
    expect(await getQueueSummary(['denver'])).toMatchObject({failed:1,preserved:0});
  } finally {
    await db.query(`DELETE FROM "CrawlRun" WHERE id=ANY($1)`, [ids]);
  }
});
