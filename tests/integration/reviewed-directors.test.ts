import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { confirmDirector, reviewedDirectors } from '@/lib/admin/reviewed-directors';
import { staffingLead } from '@/lib/staffing';
import reviewed from '@/data/staffing/reviewed.json';

beforeAll(assertTestDatabase);
afterAll(async () => {
  try {
    await assertTestDatabase();
    await getTestPool().query('TRUNCATE "Camp","Provider","Person" CASCADE');
  } finally {
    await closeTestPool();
  }
});

it('checks the source and camp again and records one role even if two reviewers approve together', async () => {
  const db = getTestPool();
  const record = reviewed.find(r => r.director)!;
  const camp = { slug: record.slugs[0], websiteUrl: record.websiteUrl };
  const today = record.checkedOn;
  const lead = staffingLead(camp, { today })!;
  const request = { fullName: lead.director, sourceUrl: lead.source, excerpt: lead.excerpt };
  await db.query('TRUNCATE "Camp", "Person" CASCADE');
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","directoryStatus","campType",category)
    VALUES ('test-director',$1,'Director Test','denver',$2,'PUBLISHED','SUMMER_DAY','ARTS')`, [camp.slug, camp.websiteUrl]);
  expect(await reviewedDirectors(today)).toMatchObject([{ id: 'test-director', director: lead.director }]);
  const approve = (body = request, area = 'denver', day = today) =>
    confirmDirector('test-director', area, 'reviewer@example.org', body, day);
  expect(await approve(request, 'austin')).toBe(false);
  expect(await approve({ ...request, fullName: 'Another Name' })).toBe(false);
  expect(await approve({ ...request, sourceUrl: 'https://example.org/' })).toBe(false);
  expect(await approve(request, 'denver', '2099-01-01')).toBe(false);
  await db.query(`UPDATE "Camp" SET "websiteUrl"='https://changed.example.org/' WHERE id='test-director'`);
  expect(await approve()).toBe(false);
  expect(await reviewedDirectors(today)).toEqual([]);
  expect((await db.query('SELECT id FROM "Person"')).rows).toEqual([]);
  await db.query(`UPDATE "Camp" SET "websiteUrl"=$1 WHERE id='test-director'`, [camp.websiteUrl]);
  expect(await Promise.all([approve(), approve()])).toEqual([true, true]);
  expect(await reviewedDirectors(today)).toEqual([]);
  expect((await db.query('SELECT "fullName" FROM "Person"')).rows).toEqual([{ fullName: lead.director }]);
  expect((await db.query('SELECT "sourceUrl","approvedBy","roleType" FROM "CampPersonRole"')).rows)
    .toEqual([{ sourceUrl: lead.source, approvedBy: 'reviewer@example.org', roleType: 'DIRECTOR' }]);
});
