import { afterAll, beforeAll, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { applyCatalogReview } from '@/scripts/catalog-review-2027';
import { applyCommunityRelease } from '@/scripts/communities-2027';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);

async function seed(db: PoolClient) {
  await db.query(`TRUNCATE "Camp","Provider","ProviderCandidate","SchoolCalendar","ReviewFlag" CASCADE;
    DELETE FROM "CatalogRelease" WHERE name IN ('catalog-review-2027-dec21','communities-2027-dec20');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","directoryStatus","campType",category,"registrationSeason","applicationUrl") VALUES
    ('wind','1-week-overnight-camp-co-camp-windy-peak-6th-8th-grade','Windy Peak','denver',
      'https://avid4.com/summer-camp/colorado-windy-peak-6th-8th-one-week','PUBLISHED','SLEEPAWAY','NATURE',2027,NULL),
    ('junior','junior-chef-summer-camps-2025-eadc2e65','Junior Chef','denver',
      'https://createkitchenbar.co/pages/junior-chef-summer-camps-2027','PUBLISHED','SUMMER_DAY','COOKING',2027,NULL),
    ('sous','sous-chef-program-9c93846b','Sous Chef','denver',
      'https://createkitchenbar.co/pages/sous-chef-summer-camps-2027','PUBLISHED','SUMMER_DAY','COOKING',2027,
      'https://docs.google.com/forms/d/e/1FAIpQLSeBeI_5BScmv-TSqMmp40e7WeG7ysw3h-fg0sgygR9W-P86eQ/viewform?usp=header'),
    ('dance','cherry-creek-dance','Dance','denver','https://cherrycreekdance.com/studio/summercampsintensives/','PUBLISHED','SUMMER_DAY','THEATER',NULL,
      'https://clients.mindbodyonline.com/classic/ws?studioid=86487&stype=-8&sTG=62&sVT=2276&sView=day&sLoc=0&date=08/10/26');
    UPDATE "Camp" SET "sourceUrl"="websiteUrl" WHERE id='wind';
    INSERT INTO "CampSchedule"("campId",label,"startDate","endDate")
      SELECT 'sous','Original',date '2027-06-07'+n*7,date '2027-06-11'+n*7 FROM generate_series(0,3) n`);
}

it('repairs dead links, adds only missing weeks and leaves the ten ambiguous drafts in staff review', async () => {
  const db = await getTestPool().connect();
  try {
    await seed(db);
    await applyCommunityRelease(db);
    await applyCatalogReview(db);
    const websites = await db.query(
      `SELECT id,"websiteUrl","sourceUrl","applicationUrl" FROM "Camp" WHERE id IN ('wind','sous','junior','dance') ORDER BY id`,
    );
    expect(websites.rows.map((r) => r.websiteUrl)).toEqual([
      'https://cherrycreekdance.com/',
      'https://createkitchenbar.co/search?q=junior+chef&type=product',
      'https://createkitchenbar.co/search?q=sous+chef&type=product',
      'https://avid4.com/summer-camp/colorado-windy-peak-6th-8th-one-week',
    ]);
    expect(websites.rows[0].applicationUrl).toBeNull();
    expect(websites.rows[2].applicationUrl).toContain('docs.google.com/forms/');
    expect(websites.rows[3].sourceUrl).toBe(websites.rows[3].websiteUrl);
    const weeks = await db.query(
      `SELECT label,"startDate"::text,"endDate"::text,"startTime","endTime" FROM "CampSchedule" WHERE "campId"='sous' ORDER BY "startDate"`,
    );
    expect(weeks.rows).toHaveLength(11);
    expect(weeks.rows.slice(0, 4).every((s) => s.label === 'Original')).toBe(true);
    expect(weeks.rows.slice(4).map((s) => s.startTime)).toEqual([
      '1:00 PM',
      '1:00 PM',
      '8:00 AM',
      '8:00 AM',
      '1:00 PM',
      '1:00 PM',
      '8:00 AM',
    ]);
    expect(weeks.rows.at(-1)).toMatchObject({
      label: 'Tropical Cuisine',
      startDate: '2027-08-16',
      endDate: '2027-08-20',
      endTime: '11:00 AM',
    });
    expect(
      (
        await db.query(
          `SELECT FROM "ReviewFlag" f JOIN "Camp" c ON c.id=f."entityId" WHERE c."directoryStatus"='DRAFT'`,
        )
      ).rowCount,
    ).toBe(10);
    await db.query(
      `DELETE FROM "CampSchedule" WHERE "campId"='sous' AND "startDate"='2027-08-16'; DELETE FROM "ReviewFlag" WHERE "entityId"='dance'`,
    );
    await applyCatalogReview(db);
    expect((await db.query(`SELECT FROM "CampSchedule" WHERE "campId"='sous'`)).rowCount).toBe(10);
    expect((await db.query('SELECT FROM "ReviewFlag"')).rowCount).toBe(10);
    expect(
      (
        await db.query(
          `SELECT FROM "CampChangeLog" WHERE "fieldName"='websiteUrl' AND "changedBy"='campfit-ai-review-2027'`,
        )
      ).rowCount,
    ).toBe(3);
  } finally {
    db.release();
  }
}, 30_000);

it('respects staff edits, drafts, pending proposals and archived sessions', async () => {
  const db = await getTestPool().connect();
  try {
    await seed(db);
    await db.query(`UPDATE "Camp" SET "websiteUrl"='https://avid4.com/new' WHERE id='wind';
      UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='dance';
      INSERT INTO "CampChangeProposal" ("campId","sourceUrl") VALUES ('junior','https://createkitchenbar.co/');
      UPDATE "CampSchedule" SET "archivedAt"=now() WHERE "campId"='sous'`);
    await applyCatalogReview(db);
    expect((await db.query('SELECT "campId" FROM "CampChangeLog"')).rows).toEqual([{ campId: 'sous' }]);
    expect((await db.query(`SELECT FROM "CampSchedule" WHERE "campId"='sous'`)).rowCount).toBe(4);
  } finally {
    db.release();
  }
});
