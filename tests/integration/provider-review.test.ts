import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getPool } from '@/lib/db';
import { POST } from '@/app/api/admin/camps/[campId]/route';
import { getDirectoryHistory } from '@/lib/admin/directory-repository';
import { getProviderReview } from '@/lib/admin/provider-review';
import { getCampBySlug } from '@/lib/camp-repository';
import { registrationSeason } from '@/lib/registration-season';
import { denverDate } from '@/lib/types';
import { deriveCampAndSessionVerification } from '@/lib/admin/verification-authority';

const actor = vi.hoisted(() => ({ id: 'staff', email: 'staff@example.test' }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: actor } }) } }),
}));

beforeAll(async () => {
  await assertTestDatabase();
  vi.stubEnv('ADMIN_EMAILS', actor.email);
});
afterEach(async () => {
  actor.email = 'staff@example.test';
  await getTestPool().query('TRUNCATE "Camp", "SurfaceClaimDefinition", "ReviewFlag" CASCADE');
});
afterAll(async () => { vi.unstubAllEnvs(); await closeTestPool(); await getPool().end(); });

async function seed() {
  await getTestPool().query(`
    INSERT INTO "Camp" (id, name, slug, "communitySlug", "websiteUrl", "campType", category, description, city, "registrationStatus")
    VALUES ('test', 'Camp', 'test', 'denver', 'https://example.test', 'SUMMER_DAY', 'ARTS', 'Paint', 'Denver', 'OPEN');
    INSERT INTO "CampAgeGroup" ("campId", label) VALUES ('test','Grades K-3');
    INSERT INTO "CampPricing" ("campId", label, amount, unit) VALUES ('test','Week',200,'PER_WEEK');
    INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","startTime","endTime")
    VALUES ('test','One',current_date+10,current_date+14,'9:00 AM','4:00 PM')
  `);
  return (await getProviderReview('test', 'denver'))!.version;
}
async function submit(version: string, confirmed = true, note = 'Checked the schedule on the camp site') {
  return POST(new Request('https://example.test/', { method: 'POST',
    body: JSON.stringify({ action: 'confirm_provider_review', version, confirmed, note }) }),
  { params: Promise.resolve({ campId: 'test' }) });
}

it('requires an explicit signed-in confirmation and derives the result from the exact details and sessions', async () => {
  const version = await seed();
  expect((await submit(version, false)).status).toBe(400);
  expect((await submit(version, true, '  ')).status).toBe(400);
  actor.email = 'other@example.test';
  expect((await submit(version)).status).toBe(403);
  actor.email = 'staff@example.test';
  expect((await submit(version)).status).toBe(200);
  expect((await submit(version)).status).toBe(409);
  const { camp, sessions } = await deriveCampAndSessionVerification('test');
  expect(camp.status).toBe('verified');
  expect([...sessions.values()].map(s => s.status)).toEqual(['verified']);
  const history = await getDirectoryHistory(['denver'], 'Staff confirmed', 'test', 1);
  expect(history).toMatchObject([{ actor: actor.email, source: 'https://example.test', details: 'Checked the schedule on the camp site' }]);
  expect(await getDirectoryHistory(['other'], '', 'test', 1)).toEqual([]);
  const evidence = await getTestPool().query('SELECT * FROM "SurfaceEvidence"');
  expect(evidence.rowCount).toBe(10);
  for (const item of evidence.rows) expect(item).toMatchObject({
    evidenceType: 'human_attestation', collectedBy: actor.email, sourceRef: 'https://example.test',
    metadata: { version, reviewKind: 'provider-review' },
  });
});

it('brings a status saved last season into this one when staff confirm the whole listing', async () => {
  await seed();
  const db = getTestPool();
  const shown = async () => (await getCampBySlug('test'))!.registrationStatus;
  await db.query(`UPDATE "Camp" SET "registrationSeason"=2020 WHERE id='test'`);
  expect(await shown()).toBe('UNKNOWN');
  const version = (await getProviderReview('test', 'denver'))!.version;
  expect((await submit(version)).status).toBe(200);
  expect((await db.query(`SELECT "registrationSeason" AS season FROM "Camp" WHERE id='test'`)).rows[0].season)
    .toBe(registrationSeason(denverDate(), { campType: 'SUMMER_DAY', campTypes: [] }));
  expect(await shown()).toBe('OPEN');
});

it.each([
  'UPDATE "CampPricing" SET amount=300',
  'UPDATE "CampSchedule" SET "endTime"=NULL',
  'UPDATE "CampSchedule" SET "startTime"=\'6:00 PM\'',
  'UPDATE "Camp" SET "registrationStatus"=\'UNKNOWN\'',
  'UPDATE "Camp" SET "archivedAt"=now()',
  'DELETE FROM "CampAgeGroup"',
  'UPDATE "Camp" SET "registrationOpenDate"=current_date+1',
  'UPDATE "CampSchedule" SET "startTime"=NULL, "endTime"=NULL',
  'UPDATE "CampPricing" SET "scheduleId"=(SELECT id FROM "CampSchedule" LIMIT 1)',
  `INSERT INTO "ReviewFlag" ("entityType","entityId",comment,"createdBy") VALUES ('CAMP','test','Check address','moderator')`,
  'INSERT INTO "CampReport" ("campId", description) VALUES (\'test\',\'Correction\')',
  `INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","startTime","endTime")
    VALUES ('test','Two',current_date+20,current_date+24,'9:00 AM','4:00 PM')`,
])('refuses the old confirmation without writing any evidence after %s', async (change) => {
  const version = await seed();
  await getTestPool().query(change);
  expect((await submit(version)).status).toBe(409);
  expect((await getTestPool().query('SELECT * FROM "SurfaceEvidence"')).rows).toEqual([]);
});

it('requires a separate reason and explicit confirmation for overnight sessions without daily hours', async () => {
  await seed();
  await getTestPool().query(`
    UPDATE "Camp" SET "campType"='SLEEPAWAY', "campTypes"=ARRAY['SLEEPAWAY']::"CampType"[];
    UPDATE "CampSchedule" SET "startTime"=NULL, "endTime"=NULL
  `);
  const review = await getProviderReview('test', 'denver');
  expect(review?.overnight).toBe(true);
  expect((await submit(review!.version)).status).toBe(409);
  const send = (overnightConfirmed: boolean, overnightReason: string) =>
    POST(new Request('https://example.test/', { method: 'POST', body: JSON.stringify({
      action: 'confirm_provider_review', version: review!.version, confirmed: true,
      note: 'Checked the brochure', overnightConfirmed, overnightReason,
    }) }), { params: Promise.resolve({ campId: 'test' }) });
  expect((await send(false, 'Overnight')).status).toBe(400);
  expect((await send(true, '  ')).status).toBe(400);
  expect((await getTestPool().query('SELECT id FROM "SurfaceEvidence"')).rowCount).toBe(0);
  expect((await send(true, 'Overnight stay all week')).status).toBe(200);
  const { rows } = await getTestPool().query(`
    SELECT method, notes FROM "SurfaceVerificationEvent" WHERE "claimId" LIKE 'session.%.time'
  `);
  expect(rows).toEqual([{ method: 'no-fixed-time', notes: 'Overnight stay all week' }]);
});

it('requires all linked sessions to have a fee and rejects an unpriced session added after review',async()=>{
  await seed();
  const db=getTestPool();
  await db.query('UPDATE "CampPricing" SET "scheduleId"=(SELECT id FROM "CampSchedule" LIMIT 1)');
  const review=await getProviderReview('test','denver');
  expect(review?.pricing[0].scheduleId).toBe(review?.schedules[0].id);
  expect((await submit(review!.version)).status).toBe(200);
  await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime")
    VALUES ('new','test','Second',current_date+20,current_date+24,'9:00 AM','4:00 PM')`);
  const result=await deriveCampAndSessionVerification('test');
  expect(result.sessions.get('new')?.status).not.toBe('verified');
  expect(result.camp.status).not.toBe('verified');
});
