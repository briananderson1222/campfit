import { POST as postReport } from '@/app/api/camps/[slug]/report/route';
import { getPendingReports } from '@/lib/admin/review-repository';
import { beforeAll, afterAll, afterEach, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { GET as me } from '@/app/api/me/route';
import { POST as startCrawl } from '@/app/api/admin/crawl/start/route';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { GET as status } from '@/app/api/admin/crawl/[runId]/status-json/route';
import { PUT as replaceAges } from '@/app/api/admin/camps/[campId]/age-groups/route';
import { PATCH as patchCamp } from '@/app/api/admin/camps/[campId]/route';
import { getAdminCampDetail } from '@/lib/admin/camp-repository';
import { PATCH as patchUser } from '@/app/api/admin/users/[userId]/route';
import { PATCH as patchReport } from '@/app/api/admin/reports/[reportId]/route';
import { GET as preview } from '@/app/api/admin/crawl/preview/route';
import { getRecentCrawlRuns } from '@/lib/admin/crawl-repository';
import { getCommunitySummaries } from '@/lib/admin/community-repository';
import { requireAdminAccess } from '@/lib/admin/access';

vi.mock('next/server', async (importOriginal) => ({
  ...await importOriginal<typeof import('next/server')>(),
  after: vi.fn(),
}));
vi.mock('@/lib/ingestion/crawl-pipeline', () => ({
  runCrawlPipeline: vi.fn(async ({ onProgress }) => onProgress({ type: 'started', runId: 'retry' })),
}));

const actor = vi.hoisted(() => ({ id: 'operator', email: 'operator@campfit.test' }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: actor } }) } }),
}));

beforeAll(async () => {
  await assertTestDatabase();
  vi.stubEnv('ADMIN_EMAILS', 'operator@campfit.test');
});
afterEach(async () => {
  actor.id = 'operator';
  actor.email = 'operator@campfit.test';
  await getTestPool().query(`TRUNCATE "User", "Camp", "Provider", "CrawlRun" CASCADE`);
});
afterAll(async () => { vi.unstubAllEnvs(); await closeTestPool(); });

const request = (body: unknown) => new Request('http://localhost/', { method: 'PATCH', body: JSON.stringify(body) });
const user = (patch: object) => patchUser(request({ email: 'mod@campfit.test', ...patch }), { params: Promise.resolve({ userId: 'mod' }) });
const assignments = (...slugs: string[]) => ({ assignments: slugs.map(communitySlug => ({ communitySlug, role: 'MODERATOR' })) });
const report = (body: unknown) => patchReport(request(body), { params: Promise.resolve({ reportId: 'report' }) });

it('creates a profile with the requested tier and role, then changes just assignments without resetting either', async () => {
  expect((await user({ tier: 'PREMIUM', isAdmin: true })).status).toBe(200);
  expect((await user(assignments('denver', 'boulder', 'denver'))).status).toBe(200);
  expect((await user({ assignments: [{ communitySlug: '' }] })).status).toBe(400);
  const pool = getTestPool();
  expect((await pool.query(`SELECT tier, "isAdmin" FROM "User" WHERE id = 'mod'`)).rows[0]).toEqual({ tier: 'PREMIUM', isAdmin: true });
  expect((await pool.query(`SELECT * FROM "CommunityModeratorAssignment" WHERE "userId" = 'mod'`)).rows).toHaveLength(2);
  expect((await user(assignments('denver'))).status).toBe(200);
  expect((await user(assignments())).status).toBe(200);
  expect((await pool.query(`SELECT * FROM "CommunityModeratorAssignment" WHERE "userId" = 'mod'`)).rows).toHaveLength(0);
});

it('grants and revokes scoped access, filters before limiting runs, and protects prior correction decisions', async () => {
  const pool = getTestPool();
  await pool.query(`
    INSERT INTO "Camp" (id, name, slug, "communitySlug", "websiteUrl", "campType", category)
    VALUES ('d', 'Denver', 'd', 'denver', 'https://d.example', 'SUMMER_DAY', 'SPORTS'),
           ('b', 'Boulder', 'b', 'boulder', 'https://b.example', 'SUMMER_DAY', 'SPORTS');
    INSERT INTO "CampReport" (id, "campId", description) VALUES ('report','b','New dates');
    INSERT INTO "CrawlRun" (id, "campIds", "startedAt")
    VALUES ('boulder', ARRAY['b'], now() - interval '3 days'), ('both', ARRAY['d','b'], now()), ('unknown', ARRAY['b','removed'], now());
  `);
  expect((await user(assignments('boulder'))).status).toBe(200);
  actor.id = 'mod';
  actor.email = 'mod@campfit.test';
  expect((await user({ isAdmin: true })).status).toBe(403);
  expect((await preview(new Request('http://localhost/?community=denver'))).status).toBe(403);
  const data = await (await preview(new Request('http://localhost/?priority=all'))).json();
  expect(data.totalCrawlable).toBe(1);
  expect(data.camps.map((c: { id: string }) => c.id)).toEqual(['b']);
  expect((await getRecentCrawlRuns(1, ['boulder'])).map(r => r.id)).toEqual(['boulder']);
  expect(await getCommunitySummaries({ isAdmin: false, communities: ['boulder'] })).toMatchObject([{ communitySlug: 'boulder', count: 1 }]);
  const params = Promise.resolve({ campId: 'b' });
  expect((await patchCamp(request({ registrationCloseDate: '2027-06-30' }), { params })).status).toBe(200);
  expect((await getAdminCampDetail('b'))?.registrationCloseDate).toBe('2027-06-30');
  expect((await patchCamp(request({ registrationCloseDate: null }), { params })).status).toBe(200);
  expect((await getAdminCampDetail('b'))?.registrationCloseDate).toBeNull();
  expect((await patchCamp(request({ categories: ['STEM', 'ARTS'] }), { params })).status).toBe(200);
  expect((await patchCamp(request({ categories: [] }), { params })).status).toBe(400);
  expect((await getAdminCampDetail('b'))?.category).toBe('STEM');
  expect((await replaceAges(request({ ageGroups: [{ label: 'Juniors', minAge: 6 }] }), { params })).status).toBe(200);
  expect((await replaceAges(request({ ageGroups: [{ label: '', minAge: 6 }] }), { params })).status).toBe(400);
  expect((await getAdminCampDetail('b'))?.ageGroups).toHaveLength(1);
  expect((await status(request({}), { params: Promise.resolve({ runId: 'unknown' }) })).status).toBe(403);
  expect((await report({})).status).toBe(400);
  expect((await report({ status: 'REVIEWED', adminNotes: ' Updated dates ' })).status).toBe(200);
  expect((await report({ status: 'DISMISSED' })).status).toBe(409);
  expect((await pool.query(`SELECT status, "adminNotes" FROM "CampReport" WHERE id = 'report'`)).rows[0]).toEqual({ status: 'REVIEWED', adminNotes: 'Updated dates' });
  actor.email = 'operator@campfit.test';
  await user(assignments());
  actor.email = 'mod@campfit.test';
  expect(await requireAdminAccess({ allowModerator: true })).toMatchObject({ status: 403 });
});

it('retries across communities only when every target is assigned to the moderator', async () => {
  await getTestPool().query(`
    INSERT INTO "Camp" (id, name, slug, "communitySlug", "websiteUrl", "campType", category)
    VALUES ('d', 'Denver', 'd', 'denver', 'https://d.example', 'SUMMER_DAY', 'SPORTS'),
           ('b', 'Boulder', 'b', 'boulder', 'https://b.example', 'SUMMER_DAY', 'SPORTS'),
           ('a', 'Aspen', 'a', 'aspen', 'https://a.example', 'SUMMER_DAY', 'SPORTS');
  `);
  expect((await user(assignments('boulder', 'denver'))).status).toBe(200);
  actor.id = 'mod';
  actor.email = 'mod@campfit.test';
  expect(await (await me()).json()).toMatchObject({ isAdmin: false, isModerator: true, communities: expect.arrayContaining(['boulder', 'denver']) });
  expect((await startCrawl(request({ campIds: [] }))).status).toBe(400);
  expect((await startCrawl(request({ campIds: ['b', 'missing'] }))).status).toBe(403);
  expect((await startCrawl(request({ campIds: ['d', 'b', 'a'] }))).status).toBe(403);
  expect(runCrawlPipeline).not.toHaveBeenCalled();
  const retry = await startCrawl(request({ campIds: ['d', 'b', 'd'] }));
  expect(await retry.json()).toEqual({ runId: 'retry' });
  expect(runCrawlPipeline).toHaveBeenCalledWith(expect.objectContaining({ campIds: ['d', 'b'] }));
});

it('deduplicates concurrent correction retries without reopening decisions or swallowing new reports', async () => {
  const pool = getTestPool();
  await pool.query(`INSERT INTO "Camp" (id, name, slug, "communitySlug", "campType", category)
    VALUES ('camp', 'Camp', 'camp', 'denver', 'SUMMER_DAY', 'ARTS')`);
  const draft = { type: 'MISSING_INFO', description: 'Add June hours', submissionId: '7d7e0a70-5790-416f-9b4b-e794e8037711' };
  const submit = (body = draft) => postReport(request(body), { params: Promise.resolve({ slug: 'camp' }) });
  expect((await submit({ ...draft, submissionId: 'invalid' })).status).toBe(400);
  const responses = await Promise.all([submit(), submit(), submit()]);
  expect(responses.map(r => r.status)).toEqual([200, 200, 200]);
  const { total, reports } = await getPendingReports({});
  expect(total).toBe(1);
  await pool.query(`UPDATE "CampReport" SET status='REVIEWED', "adminNotes"='Checked' WHERE id=$1`, [reports[0].id]);
  expect((await submit()).status).toBe(200);
  expect((await getPendingReports({})).total).toBe(0);
  expect((await pool.query(`SELECT status, "adminNotes" FROM "CampReport"`)).rows)
    .toEqual([{ status: 'REVIEWED', adminNotes: 'Checked' }]);
  expect((await submit({ ...draft, description: 'Add July hours' })).status).toBe(200);
  expect((await submit({ ...draft, submissionId: '0c29fcff-f180-4b33-836a-48a62c10c3ea' })).status).toBe(200);
  actor.id = 'different-reporter';
  expect((await submit()).status).toBe(200);
  expect((await getPendingReports({})).total).toBe(3);
});

it('accepts corrections only on visible listings and routes them to the right community', async () => {
  const pool = getTestPool();
  await pool.query(`
    INSERT INTO "Camp" (id, name, slug, "communitySlug", "campType", category, "directoryStatus")
    VALUES ('current', 'Studio', 'studio', 'denver', 'SUMMER_DAY', 'ARTS', 'PUBLISHED'),
           ('draft', 'Draft', 'draft', 'denver', 'SUMMER_DAY', 'ARTS', 'DRAFT');
  `);
  const submit = (body: unknown, slug = 'current') => postReport(request(body), { params: Promise.resolve({ slug }) });
  const valid = { type: 'MISSING_INFO', description: '   0123456789  ' };
  for (const body of [null, { ...valid, type: 'unknown' }, { ...valid, description: ' 123456789 ' },
    { ...valid, description: 'a'.repeat(2001) }]) {
    expect((await submit(body)).status).toBe(400);
  }
  expect((await submit(valid, 'draft')).status).toBe(404);
  expect((await submit(valid, 'missing')).status).toBe(404);
  expect((await submit(valid)).status).toBe(200);
  await pool.query(`UPDATE "Camp" SET "archivedAt"=now() WHERE id='current'`);
  expect((await submit(valid)).status).toBe(404);
  expect((await getPendingReports({ communitySlugs: ['boulder'] })).total).toBe(0);
  expect(await getPendingReports({ communitySlugs: ['denver'] })).toMatchObject({
    total: 1, reports: [{ userId: actor.id, description: '0123456789', type: 'MISSING_INFO', status: 'PENDING' }],
  });
});
