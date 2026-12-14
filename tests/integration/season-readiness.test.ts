import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { applyColoradoRelease, applyFrontRangeRelease } from '../../scripts/colorado-2027';
import { prunePrivateData } from '@/lib/private-requests';
import { requestListing, suggestChange, decideListing, listingRequests } from '@/lib/listing-access';
import { resolveCrawlCandidates } from '@/lib/admin/crawl-priority';
import { getDirectory } from '@/lib/admin/directory-repository';
import data from '../../scripts/colorado-2027.json';

beforeAll(async () => {
  await assertTestDatabase();
  await clearFixtures();
});
afterAll(closeTestPool);
afterEach(clearFixtures);

async function clearFixtures() {
  await getTestPool().query(
    'TRUNCATE "User","Camp","Provider","CatalogRelease","ProviderCandidate","SurfaceClaimDefinition","CrawlRun" CASCADE',
  );
}

it('applies sourced tuition and new listings once, leaves mismatches out and records proposed evidence', async () => {
  const db = getTestPool();
  const client = await db.connect();
  try {
    for (const slug of new Set(data.tuition.map((r) => r[0]))) {
      await db.query(
        `INSERT INTO "Camp"(id,slug,name,category,"campType","communitySlug","websiteUrl")
        VALUES ($1,$1,$1,'STEM','SUMMER_DAY','boulder','https://www.colorado.edu/sciencediscovery/summer-hub')`,
        [slug],
      );
    }
    for (const [slug, label, a, b, start, end] of data.tuition)
      await db.query(
        `INSERT INTO "CampSchedule"
      ("campId",label,"startDate","endDate","startTime","endTime") VALUES ($1,$2,$3,$4,$5,$6)`,
        [slug, label, a, b, start, end],
      );
    await db.query(`UPDATE "CampSchedule" SET label='Changed by staff' WHERE label=$1`, [data.tuition[0][1]]);
    await applyColoradoRelease(db, client);
    await applyColoradoRelease(db, client);
    expect((await db.query('SELECT * FROM "CampPricing" WHERE "campId" LIKE \'cu-%\'')).rowCount).toBe(76);
    expect((await db.query('SELECT * FROM "CampPricing" WHERE "campId" NOT LIKE \'cu-%\'')).rowCount).toBe(28);
    expect((await db.query('SELECT * FROM "CampSchedule" WHERE "campId" NOT LIKE \'cu-%\'')).rowCount).toBe(30);
    expect(
      (
        await db.query(
          `SELECT * FROM "SurfaceVerificationEvent" WHERE actor='campfit-ai-review-2027' AND status='proposed'`,
        )
      ).rowCount,
    ).toBe(30);
    expect((await db.query('SELECT * FROM "ProviderCandidate"')).rowCount).toBe(2);
    const eligibility = await db.query(`SELECT "minAge","minGrade","maxGrade" FROM "CampAgeGroup" g
      JOIN "Camp" c ON g."campId"=c.id WHERE c.slug='keystone-science-day-camp'`);
    expect(eligibility.rows).toEqual([{ minAge: 5, minGrade: 0, maxGrade: 5 }]);
    const result = await getDirectory(['summit-county'], 2027);
    expect(
      result.records
        .filter((r) => r.visible && r.ages)
        .map((r) => r.upcoming)
        .sort(),
    ).toEqual([11, 18]);
  } finally {
    client.release();
  }
});

const admin = { userId: 'staff', email: 'staff@example.test', isAdmin: true, isModerator: false, communities: [] };
const member = { id: 'rep', name: '', email: 'rep@camp.test' };
it('rejects self approval, mismatched sites, changed accounts and stale listing permissions', async () => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp"(id,slug,name,category,"campType","communitySlug","websiteUrl")
    VALUES ('studio','studio','Studio','STEM','SUMMER_DAY','denver','https://camp.test/')`);
  expect(await requestListing('studio', member)).toBe(true);
  const [{ id }] = await listingRequests(admin);
  const source = 'https://camp.test/team';
  expect(await decideListing({ ...admin, isAdmin: false }, id, 'approve', source)).toBe(false);
  expect(await decideListing({ ...admin, userId: member.id }, id, 'approve', source)).toBe(false);
  expect(await decideListing(admin, id, 'approve', 'https://camp.test.other.test/')).toBe(false);
  expect(await decideListing(admin, id, 'approve', source)).toBe(true);
  const change = (email = member.email) => suggestChange('studio', member.id, email, 'Winter week dates', source);
  expect(await change('new@example.test')).toBe(false);
  expect(await change()).toBe(true);
  expect(await change()).toBe(false);
  await db.query(`UPDATE "CampReport" SET status='REVIEWED',"createdAt"=now()-interval '1 day';
    UPDATE "Camp" SET "websiteUrl"='https://elsewhere.test/'`);
  expect(await change()).toBe(false);
  expect((await db.query('SELECT name FROM "Camp"')).rows[0].name).toBe('Studio');
  expect(await decideListing(admin, id, 'close', '')).toBe(true);
  await db.query(`UPDATE "Camp" SET "websiteUrl"='https://camp.test/'`);
  expect(await change()).toBe(false);
  expect(await requestListing('studio', member)).toBe(false);
  expect(await requestListing('studio', { ...member, id: 'pending', email: 'staff@camp.test' })).toBe(true);
  await db.query(`UPDATE "ListingAccess" SET requested=now()-interval '31 days' WHERE member='pending'`);
  await prunePrivateData();
  expect(
    (await db.query('SELECT * FROM "ListingAccess" WHERE email IS NULL AND closed IS NOT NULL')).rowCount,
  ).toBe(2);
});

it('prioritizes a just-opened calendar once after the pre-opening cooldown', async () => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp"(id,slug,name,category,"campType","communitySlug","websiteUrl",
    "registrationOpenDate","registrationOpenTime","lastCrawlAttemptAt")
    VALUES ('studio','studio','Studio','STEM','SUMMER_DAY','denver','https://camp.test/',
    ((now()-interval '1 hour') AT TIME ZONE 'America/Denver')::date,
    to_char((now()-interval '1 hour') AT TIME ZONE 'America/Denver','HH12:MI AM'),now()-interval '5 hours')`);
  const due = () => resolveCrawlCandidates({ priority: 'all', limit: 1, dueOnly: true });
  expect((await due())[0].openingDue).toBe(true);
  await db.query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=now()`);
  expect(await due()).toEqual([]);
});

it('publishes distinct Brighton weeks once and keeps provider leads and staff edits separate', async () => {
  const db = getTestPool();
  const client = await db.connect();
  try {
    await applyFrontRangeRelease(db, client);
    await db.query(`UPDATE "Camp" SET description='Staff edit' WHERE slug='barr-lake-raptor-camp'`);
    await applyFrontRangeRelease(db, client);
    expect((await db.query('SELECT * FROM "Provider"')).rowCount).toBe(1);
    expect((await db.query(`SELECT * FROM "ProviderCandidate" WHERE status='PENDING'`)).rowCount).toBe(3);
    const { rows } =
      await db.query(`SELECT c.city, c.description, c."registrationOpenTime", g."minAge", p.amount::int, p.unit
      FROM "Camp" c JOIN "CampAgeGroup" g ON c.id=g."campId" JOIN "CampPricing" p ON p."campId"=c.id
      WHERE c."registrationOpenDate"='2027-01-04' AND c."directoryStatus"='PUBLISHED' ORDER BY g."minAge"`);
    expect(rows.map((r) => [r.minAge, r.amount])).toEqual([
      [6, 300],
      [8, 300],
      [10, 325],
      [12, 375],
    ]);
    expect(rows[1].description).toBe('Staff edit');
    expect(
      rows.every((r) => r.city === 'Brighton' && r.registrationOpenTime === null && r.unit === 'PER_WEEK'),
    ).toBe(true);
    expect((await db.query(`SELECT FROM "SurfaceVerificationEvent" WHERE status='proposed'`)).rowCount).toBe(4);
  } finally {
    client.release();
  }
});

it('respects a previous provider decision and does not recreate a declined lead', async () => {
  const db = getTestPool();
  const client = await db.connect();
  try {
    await db.query(`INSERT INTO "ProviderCandidate"
      (name,"normalizedName","websiteUrl",domain,city,"communitySlug","sourceKey","sourceLabel","retrievedAt",status)
      VALUES ('Birds','birds','https://birdconservancy.org','birdconservancy.org','Brighton','denver','staff','Staff',now(),'REJECTED'),
             ('Art','art','https://arvadacenter.org','arvadacenter.org','Arvada','denver','staff','Staff',now(),'REJECTED')`);
    await applyFrontRangeRelease(db, client);
    expect((await db.query('SELECT FROM "Camp"')).rowCount).toBe(0);
    expect((await db.query('SELECT FROM "Provider"')).rowCount).toBe(0);
    expect((await db.query(`SELECT FROM "ProviderCandidate" WHERE status='PENDING'`)).rowCount).toBe(2);
  } finally {
    client.release();
  }
});
