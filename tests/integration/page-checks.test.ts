/**
 * What CampFit's reads of a camp's website leave on the listing (migration
 * 058), and what the public camp query shows of it: a page that stops loading
 * is reported only after two failed reads of the address the listing still
 * uses, and the registration status a read saw is kept with its date.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { getCampBySlug } from '@/lib/camp-repository';
import { recordCrawlAttempt } from '@/lib/ingestion/recrawl-freshness';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const id = randomUUID();
const slug = `page-checks-${id.slice(0, 8)}`;
const url = 'https://camp.example/summer-2027';

beforeAll(async () => {
  await assertTestDatabase();
  await getTestPool().query(
    `INSERT INTO "Camp" (id, slug, name, "campType", category, "communitySlug", "websiteUrl", "registrationStatus",
       "dataConfidence", description, neighborhood, "directoryStatus")
     VALUES ($1, $2, 'Lakeside Junior Chefs', 'SUMMER_DAY', 'COOKING', 'denver', $3, 'OPEN', 'PLACEHOLDER', 'Cooking camp', '', 'PUBLISHED')`,
    [id, slug, url]);
});
beforeEach(async () => {
  await getTestPool().query(`UPDATE "Camp" SET "websiteUrl"=$2, "pageReachedAt"=NULL, "pageDownSince"=NULL, "pageDownUrl"=NULL,
    "pageDownChecks"=0, "registrationSeen"=NULL, "registrationSeenAt"=NULL WHERE id=$1`, [id, url]);
});
afterAll(async () => {
  await getTestPool().query('DELETE FROM "Camp" WHERE id=$1', [id]);
  await closeTestPool();
});

const row = async () => (await getTestPool().query('SELECT * FROM "Camp" WHERE id=$1', [id])).rows[0];
const attempt = (input: Omit<Parameters<typeof recordCrawlAttempt>[1], 'campId' | 'completed'>, completed = true) =>
  recordCrawlAttempt(getTestPool(), { campId: id, completed, ...input });

it('records when the page last loaded and what registration it showed', async () => {
  await attempt({ page: 'reached', seenRegistration: 'OPEN' });
  const saved = await row();
  expect(saved.pageReachedAt).toBeInstanceOf(Date);
  expect(saved.registrationSeen).toBe('OPEN');
  expect(saved.pageDownChecks).toBe(0);
  const camp = await getCampBySlug(slug);
  expect(camp).toMatchObject({ registrationSeen: 'OPEN', pageDownSince: null });
  expect(camp!.pageReachedAt).toMatch(/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  expect(camp!.registrationSeenAt).toMatch(/Z$/);
});

it('keeps a reading through a read that states no status, and renews it when the page is unchanged', async () => {
  await getTestPool().query(`UPDATE "Camp" SET "registrationSeen"='OPEN', "registrationSeenAt"=now()-interval '20 days' WHERE id=$1`, [id]);
  await attempt({ page: 'reached' });
  expect((await row()).registrationSeenAt.getTime()).toBeLessThan(Date.now() - 19 * 86400000);
  await attempt({ page: 'reached', pageUnchanged: true });
  const saved = await row();
  expect(saved.registrationSeen).toBe('OPEN');
  expect(saved.registrationSeenAt.getTime()).toBeGreaterThan(Date.now() - 60000);
});

it('reports a missing page at once, and one that did not answer only after a second read', async () => {
  await attempt({ page: 'missing' }, false);
  expect((await getCampBySlug(slug))!.pageDownSince).toMatch(/Z$/);

  await attempt({ page: 'reached' });
  expect(await row()).toMatchObject({ pageDownSince: null, pageDownUrl: null, pageDownChecks: 0 });
  await attempt({ page: 'down' }, false);
  expect((await getCampBySlug(slug))!.pageDownSince).toBeNull();
  const since = (await row()).pageDownSince;
  await attempt({ page: 'down' }, false);
  const saved = await row();
  expect(saved.pageDownChecks).toBe(2);
  expect(saved.pageDownSince).toEqual(since);
  expect((await getCampBySlug(slug))!.pageDownSince).toMatch(/Z$/);
});

it('never reports a page staff have since replaced, and counts the new address from the start', async () => {
  await attempt({ page: 'missing' }, false);
  await getTestPool().query(`UPDATE "Camp" SET "websiteUrl"='https://camp.example/summer-camps' WHERE id=$1`, [id]);
  expect((await getCampBySlug(slug))!.pageDownSince).toBeNull();
  await attempt({ page: 'down' }, false);
  expect(await row()).toMatchObject({ pageDownChecks: 1, pageDownUrl: 'https://camp.example/summer-camps' });
});

it('leaves everything alone when an attempt says nothing about the page', async () => {
  await attempt({ page: 'missing' }, false);
  const before = await row();
  await attempt({}, false);
  const after = await row();
  expect(after.pageDownChecks).toBe(before.pageDownChecks);
  expect(after.pageDownSince).toEqual(before.pageDownSince);
});
