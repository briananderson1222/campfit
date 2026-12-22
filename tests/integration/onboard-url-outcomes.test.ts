/**
 * tests/integration/onboard-url-outcomes.test.ts — R5/AC5 (campfit#90 Wave 2
 * Task C) acceptance suite for `POST /api/admin/crawl/onboard-url`'s
 * created/skipped breakdown.
 *
 * This route calls two `lib/ingestion/**` boundary functions
 * (`discoverCampsFromUrl`/`filterNewDiscoveries` from `llm-discovery`, and
 * `runCrawlPipeline` from `crawl-pipeline`, which it must never call: it only
 * queues the first crawl) plus `requireAdminAccess`
 * (`lib/admin/access`) for a real Supabase session — none of which this
 * task's lane may touch or exercise for real (LLM discovery, a real fetch,
 * and a real logged-in session are all out of scope for a route test). Per
 * the plan's explicit note that no route-handler-via-HTTP or `vi.mock`
 * precedent exists yet in this repo, this file introduces the smallest
 * credible harness: import the route's exported `POST` directly, call it
 * with a real `Request`, and `vi.mock` only those three *import boundaries*
 * with deterministic stubs — `lib/ingestion/**` source is never modified,
 * only its import is swapped for this test file. Every `Provider`/`Camp`
 * assertion below goes through the real test DB via `getTestPool()`, per
 * `tests/integration/test-db.ts`'s safety contract.
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { readNextStaffCrawl } from '@/lib/admin/staff-crawl-worker';

// ── Import-boundary mocks (lib/ingestion/** untouched — only the import is stubbed) ──

const discoverCampsFromUrl = vi.fn();
const evaluateEgressUrl = vi.fn();
const runCrawlPipeline = vi.fn();
const ROUTE_FIXTURE_SNAPSHOT_REF = 'traverse-snapshot:campfit-discovery%3Ahttps%3A%2F%2Ffixture.example%2Fprograms?url=https%3A%2F%2Ffixture.example%2Fprograms&sha256=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&fetchedAt=2026-07-10T00%3A00%3A00.000Z';

const queued = async (id: string) => (await getTestPool().query('SELECT * FROM "StaffCrawl" WHERE id = $1', [id])).rows[0];

vi.mock('@/lib/ingestion/llm-discovery', () => ({
  discoverCampsFromUrl: (...args: unknown[]) => discoverCampsFromUrl(...args),
  buildDiscoveryFieldSources: (stub: { name: string }) => ({
    name: {
      excerpt: stub.name,
      locator: 'chars:0-10',
      sourceUrl: 'https://fixture.example/programs',
      sourceRef: ROUTE_FIXTURE_SNAPSHOT_REF,
    },
  }),
  // Deterministic stand-in for the real Dice-coefficient fuzzy matcher: a
  // stub is "new" iff its name isn't an exact (case-insensitive) match for
  // an existing camp name. Good enough to exercise the created/skipped
  // breakdown without depending on the real similarity threshold.
  filterNewDiscoveries: (stubs: { name: string }[], existingNames: string[]) =>
    stubs.filter((s) => !existingNames.some((n) => n.toLowerCase() === s.name.toLowerCase())),
}));

vi.mock('@/lib/ingestion/resolve-extraction-provider', () => ({
  resolveExtractionProvider: () => ({ provider: { name: 'route-test-provider' } }),
}));

vi.mock('@/lib/ingestion/traverse-snapshot-store', () => ({
  createCampfitSnapshotStore: () => ({}),
}));

vi.mock('@/lib/ingestion/crawl-pipeline', () => ({
  runCrawlPipeline: (...args: unknown[]) => runCrawlPipeline(...args as [never]),
}));

vi.mock('@/lib/admin/access', () => ({
  requireAdminAccess: vi.fn(async () => ({
    access: {
      userId: 'admin-1',
      email: 'admin@campfit.test',
      isAdmin: true,
      isModerator: false,
      communities: ['denver'],
    },
  })),
}));

vi.mock('@/lib/security/egress-url-policy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/security/egress-url-policy')>();
  return { ...actual, evaluateEgressUrl: (...args: unknown[]) => evaluateEgressUrl(...args) };
});

import { POST as crawlProvider } from '@/app/api/admin/providers/[providerId]/crawl/route';
import { GET, POST } from '@/app/api/admin/crawl/onboard-url/route';
import { recentIntake, scoreIntake, settleIntake, waitingLinks } from '@/lib/admin/link-intake';
import { EgressUrlPolicyError } from '@/lib/security/egress-url-policy';

function postRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/admin/crawl/onboard-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function insertProvider(
  pool: Pool,
  input: { name: string; domain: string; communitySlug?: string },
): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO "Provider" (name, slug, domain, "communitySlug")
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [input.name, `prov-${randomUUID()}`, input.domain, input.communitySlug ?? 'denver'],
  );
  return rows[0].id;
}

async function insertCamp(
  pool: Pool,
  input: { name: string; websiteUrl: string; providerId: string; communitySlug?: string },
): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO "Camp" (name, slug, "websiteUrl", "communitySlug", "dataConfidence", "campType", category, "campTypes", "categories", "providerId")
     VALUES ($1, $2, $3, $4, 'PLACEHOLDER', 'SUMMER_DAY', 'OTHER', ARRAY['SUMMER_DAY'], ARRAY['OTHER'], $5)
     RETURNING id`,
    [input.name, `camp-${randomUUID()}`, input.websiteUrl, input.communitySlug ?? 'denver', input.providerId],
  );
  return rows[0].id;
}

async function campCountForProvider(pool: Pool, providerId: string): Promise<number> {
  const { rows } = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM "Camp" WHERE "providerId" = $1`,
    [providerId],
  );
  return Number(rows[0].count);
}

let pool: Pool;

beforeAll(async () => {
  await assertTestDatabase();
  pool = getTestPool();
});

afterEach(async () => {
  await pool.query(`TRUNCATE "Camp", "Provider", "LinkIntake", "StaffCrawl" CASCADE`);
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

afterAll(async () => {
  await closeTestPool();
});

describe('POST /api/admin/crawl/onboard-url — created/skipped breakdown (R5/AC5)', () => {
  it('(a) brand-new domain with all-new programs: providerCreated true, created == discovered, no skips', async () => {
    discoverCampsFromUrl.mockResolvedValue({
      isListingPage: true,
      model: 'test',
      stubs: [
        { name: 'Camp Alpha', detailUrl: null, snippet: null },
        { name: 'Camp Beta', detailUrl: null, snippet: null },
      ],
    });

    const res = await POST(postRequest({ url: 'https://brand-new-domain.example/programs' }));
    expect(res.status).toBe(202);
    const data = await res.json();

    expect(await queued(data.waiting.id)).toMatchObject({ actor: expect.any(String), options: { intake: expect.any(String) } });
    expect(data.providerCreated).toBe(true);
    expect(data.discovered).toBe(2);
    expect(data.created).toBe(2);
    expect(data.createdNames.sort()).toEqual(['Camp Alpha', 'Camp Beta']);
    expect(data.skipped).toBe(0);
    expect(data.skippedNames).toEqual([]);
    expect(evaluateEgressUrl).toHaveBeenCalledOnce();
    expect(evaluateEgressUrl).toHaveBeenCalledWith('https://brand-new-domain.example/programs', 'operatorDiscovery');

    const { rows: providerRows } = await pool.query(
      `SELECT id FROM "Provider" WHERE domain = 'brand-new-domain.example'`,
    );
    expect(providerRows).toHaveLength(1);
    expect(await campCountForProvider(pool, providerRows[0].id)).toBe(2);
    const { rows: evidenceRows } = await pool.query<{ dataConfidence: string; fieldSources: Record<string, Record<string, unknown>> }>(
      `SELECT "dataConfidence", "fieldSources" FROM "Camp" WHERE "providerId" = $1 ORDER BY name`,
      [providerRows[0].id],
    );
    expect(evidenceRows).toHaveLength(2);
    for (const row of evidenceRows) {
      expect(row.dataConfidence).toBe('PLACEHOLDER');
      expect(row.fieldSources.name).toMatchObject({
        locator: 'chars:0-10',
        sourceUrl: 'https://fixture.example/programs',
        sourceRef: ROUTE_FIXTURE_SNAPSHOT_REF,
      });
      expect(row.fieldSources.name.approvedAt).toBeUndefined();
    }
  });

  it('(b) existing domain with a mix of new and duplicate programs: providerCreated false, partial created/skipped breakdown', async () => {
    const providerId = await insertProvider(pool, {
      name: 'Existing Provider',
      domain: 'existing-domain.example',
    });
    await insertCamp(pool, {
      name: 'Camp Existing',
      websiteUrl: 'https://existing-domain.example/camp-existing',
      providerId,
    });

    discoverCampsFromUrl.mockResolvedValue({
      isListingPage: true,
      model: 'test',
      stubs: [
        { name: 'Camp Existing', detailUrl: null, snippet: null },
        { name: 'Camp New', detailUrl: null, snippet: null },
      ],
    });

    const res = await POST(postRequest({ url: 'https://existing-domain.example/programs' }));
    expect(res.status).toBe(202);
    const data = await res.json();

    expect(await queued(data.waiting.id)).toMatchObject({ actor: expect.any(String), options: { intake: expect.any(String) } });
    expect(data.providerId).toBe(providerId);
    expect(data.providerCreated).toBe(false);
    expect(data.discovered).toBe(2);
    expect(data.created).toBe(1);
    expect(data.createdNames).toEqual(['Camp New']);
    expect(data.skipped).toBe(1);
    expect(data.skippedNames).toEqual(['Camp Existing']);
    expect(evaluateEgressUrl).toHaveBeenCalledOnce();
    expect(evaluateEgressUrl).toHaveBeenCalledWith('https://existing-domain.example/programs', 'operatorDiscovery');

    // 1 pre-seeded + 1 newly created == 2.
    expect(await campCountForProvider(pool, providerId)).toBe(2);
  });

  it('(c) existing domain where every discovered program already exists: 200 (not 422), created:0, full skipped-names list, no crawl triggered', async () => {
    const providerId = await insertProvider(pool, {
      name: 'All Duplicate Provider',
      domain: 'dup-domain.example',
    });
    await insertCamp(pool, {
      name: 'Camp Existing',
      websiteUrl: 'https://dup-domain.example/camp-existing',
      providerId,
    });

    discoverCampsFromUrl.mockResolvedValue({
      isListingPage: true,
      model: 'test',
      stubs: [{ name: 'Camp Existing', detailUrl: null, snippet: null }],
    });

    const res = await POST(postRequest({ url: 'https://dup-domain.example/programs' }));
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.error).toBeUndefined();
    expect(data.providerCreated).toBe(false);
    expect(data.discovered).toBe(1);
    expect(data.created).toBe(0);
    expect(data.createdNames).toEqual([]);
    expect(data.skipped).toBe(1);
    expect(data.skippedNames).toEqual(['Camp Existing']);
    // No crawl triggered for the all-duplicate case.
    expect(data.waiting).toBeUndefined();
    expect(evaluateEgressUrl).toHaveBeenCalledOnce();
    expect(evaluateEgressUrl).toHaveBeenCalledWith('https://dup-domain.example/programs', 'operatorDiscovery');

    // No new Camp row was inserted — still just the one pre-seeded row.
    expect(await campCountForProvider(pool, providerId)).toBe(1);
  });

  it('keeps genuine discovery failures on their existing 422 error branch, distinguishable from the all-duplicate 200 case', async () => {
    const upstreamSecret = 'Fetch failed: HTTP 404 secret=discovery-sentinel';
    discoverCampsFromUrl.mockResolvedValue({
      isListingPage: false,
      model: 'test',
      stubs: [],
      error: upstreamSecret,
    });

    const res = await POST(postRequest({ url: 'https://unreachable-domain.example/programs' }));
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.error).toMatch(/Could not read programs/);
    expect(JSON.stringify(data)).not.toContain(upstreamSecret);
    expect(data.created).toBeUndefined();
  });

  it('blocks hosted discovery before it can create placeholders without storage', async () => {
    vi.stubEnv('CAMPFIT_ENV', 'production');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', undefined);
    const res = await POST(postRequest({ url: 'https://example.org/programs' }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/storage is unavailable/);
    expect(discoverCampsFromUrl).not.toHaveBeenCalled();
    expect(runCrawlPipeline).not.toHaveBeenCalled();
  });

  it('distinguishes an unreadable page from a successful empty result', async () => {
    discoverCampsFromUrl.mockRejectedValueOnce(new Error('private details'));
    const res = await POST(postRequest({ url: 'https://example.org/programs' }));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/Could not read programs/);
  });

  it('saves a page with no readable camps for the browser crawler instead of dropping it', async () => {
    discoverCampsFromUrl.mockResolvedValue({ isListingPage: false, model: 'test', stubs: [] });
    const res = await POST(postRequest({ url: 'https://empty-domain.example/programs' }));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 'queued',
      reason: 'No camps found on that page. Try the camp\'s programs or schedule page.',
    });
    expect(runCrawlPipeline).not.toHaveBeenCalled();
    expect((await pool.query('SELECT id FROM "Provider"')).rows).toHaveLength(0);
    expect((await pool.query('SELECT id FROM "Camp"')).rows).toHaveLength(0);
  });

  it('returns 422 before provider, discovery, or crawl work when egress policy rejects the URL', async () => {
    evaluateEgressUrl.mockRejectedValueOnce(
      new EgressUrlPolicyError('DENIED_ADDRESS', 'operatorDiscovery', 'blocked.example'),
    );

    const res = await POST(postRequest({ url: 'https://blocked.example/private' }));

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'URL is not permitted for server-side discovery.' });
    expect(evaluateEgressUrl).toHaveBeenCalledOnce();
    expect(evaluateEgressUrl).toHaveBeenCalledWith('https://blocked.example/private', 'operatorDiscovery');
    expect(discoverCampsFromUrl).not.toHaveBeenCalled();
    expect(runCrawlPipeline).not.toHaveBeenCalled();
    expect(await pool.query(`SELECT COUNT(*)::int AS count FROM "Provider"`)).toMatchObject({ rows: [{ count: 0 }] });
    expect(await pool.query(`SELECT COUNT(*)::int AS count FROM "Camp"`)).toMatchObject({ rows: [{ count: 0 }] });
  });
});

it('targets only newly discovered camps on a provider’s first crawl, even with an external listing domain', async () => {
  const other = await insertProvider(pool, { name: 'Other', domain: 'elsewhere.example' });
  await insertCamp(pool, { name: 'Outside', websiteUrl: 'https://elsewhere.example', providerId: other });
  const providerId = await insertProvider(pool, { name: 'New', domain: 'new.example', communitySlug: 'boulder' });
  await pool.query(`UPDATE "Provider" SET "crawlRootUrl" = 'https://listing.example/programs' WHERE id = $1`, [providerId]);
  discoverCampsFromUrl.mockResolvedValue({ isListingPage: true, stubs: [{ name: 'First' }] });
  const response = await crawlProvider(postRequest({ discover: true }), { params: Promise.resolve({ providerId }) });
  expect(response.status).toBe(202);
  const { rows } = await pool.query(`SELECT id, "communitySlug" FROM "Camp" WHERE "providerId" = $1`, [providerId]);
  expect(rows).toMatchObject([{ communitySlug: 'boulder' }]);
  // The programs were just found, so the crawl does not look for them again.
  expect(await queued((await response.json()).waiting.id)).toMatchObject({
    camps: [rows[0].id], options: { discoveryRoots: { [providerId]: 'https://listing.example/programs' } } });
});

it('imports a listing only once when two discovery requests overlap', async () => {
  discoverCampsFromUrl.mockResolvedValue({ isListingPage: true, stubs: [{ name: 'Clay' }] });
  const submit = async () => (await POST(postRequest({ url: 'https://clay.example/programs' }))).json();
  const results = await Promise.all([submit(), submit()]);
  expect(results.map(result => result.created).sort()).toEqual([0, 1]);
  expect(results[0].providerId).toBe(results[1].providerId);
  expect(await campCountForProvider(pool, results[0].providerId)).toBe(1);
  expect((await pool.query('SELECT id FROM "StaffCrawl"')).rows).toHaveLength(1);
});

it('ignores archived providers and unrelated websites when matching a program', async () => {
  const archived = await insertProvider(pool, { name: 'Archived', domain: 'clay.example' });
  await pool.query(`UPDATE "Provider" SET "archivedAt" = now() WHERE id = $1`, [archived]);
  await pool.query(`INSERT INTO "Camp" (name, slug, "websiteUrl", "communitySlug", "campType", category)
    VALUES ('Clay', 'other-clay', 'https://otherclay.example/', 'denver', 'SUMMER_DAY', 'OTHER'),
           ('Pottery', 'pottery', 'https://www.clay.example/old', 'denver', 'SUMMER_DAY', 'OTHER')`);
  discoverCampsFromUrl.mockResolvedValue({ isListingPage: true, stubs: [{ name: 'Clay' }, { name: 'Pottery' }] });
  const response = await POST(postRequest({ url: 'https://clay.example/programs' }));
  const result = await response.json();
  expect(result).toMatchObject({ providerCreated: true, createdNames: ['Clay'], skippedNames: ['Pottery'] });
  expect(result.providerId).not.toBe(archived);
});

it('rolls back the provider and all new camps if one camp cannot be saved', async () => {
  discoverCampsFromUrl.mockResolvedValue({ isListingPage: true, stubs: [{ name: 'Clay' }, { name: 'Bad\u0000name' }] });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await POST(postRequest({ url: 'https://clay.example/programs' }));
    expect(response.status).toBe(500);
    expect((await pool.query('SELECT id FROM "Provider"')).rows).toHaveLength(0);
    expect((await pool.query('SELECT id FROM "Camp"')).rows).toHaveLength(0);
    expect(runCrawlPipeline).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

describe('handing over a link', () => {
  const REF = ROUTE_FIXTURE_SNAPSHOT_REF;
  const quoted = (name: string) => ({ name, excerpt: name, locator: 'chars:0-10' });
  const linked = (name: string, detailUrl: string) => ({
    name, detailUrl, snippet: null, excerpt: name, locator: 'chars:0-10', nameExcerpt: name, nameLocator: 'chars:0-10',
    detailUrlExcerpt: `[${name}](${detailUrl})`, detailUrlLocator: 'chars:0-10', sourceUrl: 'https://fixture.example/programs', sourceRef: REF,
  });

  it('drafts a page about one camp as that camp, under a provider named by the site', async () => {
    discoverCampsFromUrl.mockResolvedValue({
      isListingPage: false, model: 'test', stubs: [], sourceRef: REF,
      page: { siteName: 'Shwayder Camp', title: 'Shwayder Camp', campName: quoted('Shwayder Camp') },
    });
    const data = await (await POST(postRequest({ url: 'https://www.shwayder.example/' }))).json();

    expect(data).toMatchObject({
      status: 'added', waiting: { count: 1 }, pageKind: 'camp', providerCreated: true, providerName: 'Shwayder Camp',
      createdCamps: [{ name: 'Shwayder Camp', url: 'https://www.shwayder.example/' }],
    });
    const { rows } = await pool.query(`SELECT name, "websiteUrl", "directoryStatus" FROM "Camp"`);
    expect(rows).toEqual([{ name: 'Shwayder Camp', websiteUrl: 'https://www.shwayder.example/', directoryStatus: 'DRAFT' }]);
    expect((await pool.query(`SELECT name, "crawlRootUrl" FROM "Provider"`)).rows)
      .toEqual([{ name: 'Shwayder Camp', crawlRootUrl: 'https://www.shwayder.example/' }]);
  });

  it('recognises a camp already listed at that page, whatever each is called', async () => {
    const providerId = await insertProvider(pool, { name: 'Invent', domain: 'invent.example' });
    const campId = await insertCamp(pool, {
      name: 'Summer Invention Program', providerId, websiteUrl: 'https://www.invent.example/programs/camp-invention?fbclid=abc',
    });
    discoverCampsFromUrl.mockResolvedValue({
      isListingPage: false, model: 'test', stubs: [], sourceRef: REF, page: { campName: quoted('Camp Invention') },
    });
    const data = await (await POST(postRequest({ url: 'https://invent.example/programs/camp-invention/' }))).json();

    expect(data).toMatchObject({
      status: 'listed', created: 0, providerCreated: false,
      skippedCamps: [{ name: 'Camp Invention', campId, listedAs: 'Summer Invention Program' }],
    });
    expect(data.waiting).toBeUndefined();
    expect(await campCountForProvider(pool, providerId)).toBe(1);
    expect(runCrawlPipeline).not.toHaveBeenCalled();
  });

  it('drafts each camp on a listing once, with its own page to crawl, and skips ones already listed', async () => {
    const providerId = await insertProvider(pool, { name: 'Dream Big', domain: 'dream.example' });
    await insertCamp(pool, { name: 'Old name for cooking', providerId, websiteUrl: 'https://dream.example/programs/cooking-camp/' });
    discoverCampsFromUrl.mockResolvedValue({
      isListingPage: true, model: 'test', sourceRef: REF, page: { siteName: 'Dream Big Day Camp' },
      stubs: [
        linked('Baseball Camp', 'https://dream.example/programs/baseball-camp/'),
        linked('Baseball', 'https://dream.example/programs/baseball-camp'),
        linked('Cooking Camp', 'https://dream.example/programs/cooking-camp'),
        linked('Summer Camp', 'https://us06web.zoom.us/meeting/register/abc'),
      ],
    });
    const data = await (await POST(postRequest({ url: 'https://dream.example/' }))).json();

    expect(data).toMatchObject({ status: 'added', pageKind: 'listing', providerName: 'Dream Big', created: 2 });
    expect(data.skippedCamps).toMatchObject([{ name: 'Cooking Camp', listedAs: 'Old name for cooking' }]);
    const { rows } = await pool.query(`SELECT name, "websiteUrl" FROM "Camp" WHERE "directoryStatus" = 'DRAFT' ORDER BY name`);
    expect(rows).toEqual([
      { name: 'Baseball Camp', websiteUrl: 'https://dream.example/programs/baseball-camp/' },
      // A meeting sign-up is not the camp's page, so the listing is crawled for it.
      { name: 'Summer Camp', websiteUrl: 'https://dream.example/' },
    ]);
  });

  it('drafts a camp with its own page beside a listed camp of the same name with another page, as the kind its name says', async () => {
    const providerId = await insertProvider(pool, { name: 'Nike Sports Camps', domain: 'sports.example' });
    await insertCamp(pool, { name: 'Nike Soccer Camp', providerId, websiteUrl: 'https://sports.example/soccer/regis-june' });
    await insertCamp(pool, { name: 'Nike Girls Lacrosse Camp', providerId, websiteUrl: 'https://sports.example/welcome/regis' });
    discoverCampsFromUrl.mockResolvedValue({
      isListingPage: true, model: 'test', sourceRef: REF,
      stubs: [
        linked('Nike Soccer Camp', 'https://sports.example/soccer/regis-june'),
        // The same name on a page of its own: another camp, not the one listed.
        linked('Nike Soccer Camp', 'https://sports.example/soccer/regis-august'),
        // Listed under the hub page itself, so its name is all there is to go on.
        linked('Nike Girls Lacrosse Camp', 'https://sports.example/lacrosse/girls-regis'),
        linked('Winter Break Clinic', 'https://sports.example/winter-clinic'),
      ],
    });
    const data = await (await POST(postRequest({ url: 'https://sports.example/welcome/regis' }))).json();
    expect(data).toMatchObject({ status: 'added', created: 2, skipped: 2 });
    const { rows } = await pool.query(`SELECT name, "websiteUrl", "campType", "campTypes" FROM "Camp" WHERE "directoryStatus" = 'DRAFT' ORDER BY name`);
    expect(rows).toEqual([
      { name: 'Nike Soccer Camp', websiteUrl: 'https://sports.example/soccer/regis-august', campType: 'SUMMER_DAY', campTypes: ['SUMMER_DAY'] },
      { name: 'Winter Break Clinic', websiteUrl: 'https://sports.example/winter-clinic', campType: 'WINTER_BREAK', campTypes: ['WINTER_BREAK'] },
    ]);
  });

  it('does not bring back a draft staff already turned down', async () => {
    const providerId = await insertProvider(pool, { name: 'Curious', domain: 'curious.example' });
    const campId = await insertCamp(pool, { name: 'Toy Design', providerId, websiteUrl: 'https://curious.example/camp/' });
    await pool.query(`UPDATE "Camp" SET "archivedAt" = now() WHERE id = $1`, [campId]);
    discoverCampsFromUrl.mockResolvedValue({ isListingPage: true, model: 'test', sourceRef: REF, stubs: [{ name: 'Toy Design', detailUrl: null }] });
    const data = await (await POST(postRequest({ url: 'https://curious.example/themes' }))).json();
    expect(data).toMatchObject({ status: 'listed', created: 0, skippedNames: ['Toy Design'] });
    expect(await campCountForProvider(pool, providerId)).toBe(1);
  });

  it('keeps a page it cannot open waiting once, and lets the browser crawler settle it', async () => {
    discoverCampsFromUrl.mockResolvedValue({ isListingPage: false, model: 'test', stubs: [], needsBrowser: true });
    const first = await (await POST(postRequest({ url: 'www.gnome.example/summer-camps.' }))).json();
    await POST(postRequest({ url: 'https://www.gnome.example/summer-camps' }));

    expect(first).toMatchObject({ status: 'queued', reason: 'This page only shows its camps in a browser.' });
    expect(first.message).toMatch(/browser crawler/);
    const waiting = await waitingLinks(10);
    expect(waiting).toMatchObject([{ url: 'https://www.gnome.example/summer-camps', area: 'denver', actor: 'admin@campfit.test' }]);
    expect((await pool.query('SELECT id FROM "Provider"')).rows).toHaveLength(0);

    await settleIntake(waiting[0].id, { status: 'failed', detail: 'No camps found.' });
    expect(await waitingLinks(10)).toEqual([]);
    const [row] = await recentIntake(undefined);
    expect(row).toMatchObject({ status: 'failed', browser: true, detail: 'No camps found.', camps: [] });
  });

  it('reports how each drafted camp fared, for the page and for Ask CampFit', async () => {
    discoverCampsFromUrl.mockResolvedValue({
      isListingPage: true, model: 'test', sourceRef: REF, page: { siteName: 'Regis University' },
      stubs: [linked('Research Camp', 'https://regis.example/research'), linked('Health Camp', 'https://regis.example/health'), linked('Leadership Academy', 'https://regis.example/lead')],
    });
    const posted = await (await POST(postRequest({ url: 'https://regis.example/summer-camps/' }))).json();
    // The link points at its first crawl once the worker has started it.
    runCrawlPipeline.mockResolvedValueOnce({ id: 'test-run-id', errorLog: [] });
    expect(await readNextStaffCrawl()).toMatchObject({ camps: 3 });
    const ids = Object.fromEntries(posted.createdCamps.map((camp: { id: string; name: string }) => [camp.name, camp.id]));
    await pool.query(`UPDATE "Camp" SET "lastCrawlAttemptAt" = now() WHERE id = ANY($1::text[])`, [[ids['Health Camp'], ids['Leadership Academy']]]);
    await pool.query(`UPDATE "Camp" SET "lastCrawledAt" = now() WHERE id = $1`, [ids['Leadership Academy']]);
    await pool.query(`UPDATE "Camp" SET "archivedAt" = now() WHERE id = $1`, [ids['Leadership Academy']]);

    const response = await GET();
    expect(response.status).toBe(200);
    const { links, score } = await response.json();
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      url: 'https://regis.example/summer-camps/', status: 'added', run: 'test-run-id', providerName: 'Regis University', browser: false,
      camps: [
        { name: 'Health Camp', state: 'failed', archived: false },
        { name: 'Leadership Academy', state: 'read', archived: true },
        { name: 'Research Camp', state: 'waiting', archived: false },
      ],
    });
    expect(score).toEqual(scoreIntake(links));
    expect(score).toMatchObject({ links: 1, added: 1, camps: 2, campFailed: 1, waiting: 1, read: 0 });
  });
});
