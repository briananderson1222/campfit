import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import {
  catalogFindings,
  checkAdditionalPages,
  checkCampLinks,
  rememberPage,
} from '@/lib/admin/catalog-checks';

beforeAll(assertTestDatabase);
afterAll(async () => {
  try {
    await assertTestDatabase();
    await getTestPool().query('TRUNCATE "Camp","Provider","CatalogPageCheck" CASCADE');
  } finally {
    await closeTestPool();
  }
});

it('finds stale links, mismatched ownership, venues and unlisted dates in scope, losing old findings on repair', async () => {
  const db = getTestPool();
  await db.query(`TRUNCATE "Camp","Provider","CatalogPageCheck" CASCADE;
    INSERT INTO "Provider"(id,name,slug,"communitySlug") VALUES ('doc','Docs','doc','denver');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","applicationUrl","providerId","directoryStatus","campType",category) VALUES
    ('a','a','Dance','denver','https://example.org/dance','https://example.org/booking?date=08/10/26','doc','PUBLISHED','SUMMER_DAY','ARTS'),
    ('b','b','Camp (site to be announced)','austin','https://example.org/camp','https://example.org/weeks','doc','PUBLISHED','SUMMER_DAY','ARTS'),
    ('c','c','Private','denver','https://example.org/dance',NULL,'doc','DRAFT','SUMMER_DAY','ARTS');
    INSERT INTO "CampSchedule"("campId",label,"startDate","endDate") VALUES
      ('b','One','2027-06-07','2027-06-11'),('b','Two','2027-06-14','2027-06-18')`);
  await rememberPage('https://example.org/dance', { status: 'missing' });
  await rememberPage(
    'https://example.org/weeks',
    {
      status: 'read',
      html: '<h1>Camp 2027</h1><label>June 7–11</label><label>June 14–18</label><label>June 21–25</label>',
    },
    2027,
  );
  const report = await catalogFindings(undefined, 2027);
  expect(report.total).toBe(2);
  expect(report.observed).toBe(2);
  expect((await catalogFindings([], 2027)).findings).toEqual([]);
  const denver = await catalogFindings(['denver'], 2027);
  expect(denver.findings.map((f) => f.kind).sort()).toEqual(['address', 'booking', 'link', 'provider']);
  expect(denver.findings.find((f) => f.kind === 'address')).toMatchObject({ id: 'a', detail: 'No address', edit: '#camp-address' });
  const austin = await catalogFindings(['austin'], 2027);
  expect(austin.findings.map((f) => f.kind).sort()).toEqual(['provider', 'venue', 'weeks']);
  expect(austin.findings.find((f) => f.kind === 'weeks')?.detail).toContain('06-21');
  expect(JSON.stringify(austin)).not.toContain('Docs');
  await db.query(
    `UPDATE "Camp" SET "websiteUrl"='https://example.org/new',"applicationUrl"=NULL,"providerId"=NULL WHERE id='a'`,
  );
  // Clearing the provider leaves only the missing link and venue for a person to set.
  expect((await catalogFindings(['denver'], 2027)).findings).toMatchObject([
    { id: 'a', kind: 'provider', detail: 'No provider linked', edit: '#camp-provider' },
    { id: 'a', kind: 'address', detail: 'No address' },
  ]);
});

it('limits reads, reuses results, skips private pages and never interprets blocked reads as missing', async () => {
  const db = getTestPool();
  await db.query(`TRUNCATE "Camp","CatalogPageCheck" CASCADE;
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","applicationUrl","directoryStatus","campType",category) VALUES
    ('a','a','One','denver','https://camp.example/one','https://camp.example/sessions','PUBLISHED','SUMMER_DAY','ARTS'),
    ('b','b','Two','denver','https://camp.example/two','https://camp.example/sessions','PUBLISHED','SUMMER_DAY','ARTS'),
    ('c','c','Three','denver','https://camp.example/three','https://camp.example/account','PUBLISHED','SUMMER_DAY','ARTS'),
    ('d','d','Four','denver','https://other.example/draft','https://other.example/weeks','DRAFT','SUMMER_DAY','ARTS')`);
  const asked: string[] = [];
  const read = async (url: string) => {
    asked.push(url);
    return { status: 'unknown' as const };
  };
  expect(await checkAdditionalPages(read, 1)).toMatchObject({ unknown: 1 });
  await checkAdditionalPages(read, 24);
  expect(asked).toEqual(['https://camp.example/sessions']);
  expect(await checkCampLinks('d', read)).toEqual([]);
  await checkCampLinks('a', read);
  await checkCampLinks('a', read);
  expect(asked).toEqual(['https://camp.example/sessions', 'https://camp.example/one']);
  const schedule = 'https://camp.example/extra';
  await db.query(`UPDATE "Camp" SET "morePages"=ARRAY[$1::text] WHERE id='a'`, [schedule]);
  expect(await checkCampLinks('a', read, schedule, 'austin')).toEqual([]);
  expect(await checkCampLinks('a', read, 'https://camp.example/other', 'denver')).toEqual([]);
  expect(await checkCampLinks('a', read, schedule, 'denver')).toEqual(['unknown']);
  expect(await checkCampLinks('a', read, schedule, 'denver')).toEqual(['unknown']);
  expect(asked).toEqual(['https://camp.example/sessions', 'https://camp.example/one', schedule]);
  const links = async () => (await catalogFindings()).findings.filter((f) => f.kind === 'link');
  expect(await links()).toEqual([]);
  await db.query(
    `UPDATE "Camp" SET "pageDownUrl"="websiteUrl","pageDownSince"=now(), "pageDownChecks"=2 WHERE id='a'`,
  );
  expect(await links()).toMatchObject([{ id: 'a', edit: '#camp-websiteUrl' }]);
  await rememberPage('https://camp.example/one', { status: 'read', html: '<p>Summer</p>' });
  expect(await links()).toEqual([]);
});

it('groups by the linked provider in the camp’s own community and dates openings and sessions in camp-local time', async () => {
  const db = getTestPool();
  await db.query(`TRUNCATE "Camp","Provider","CatalogPageCheck" CASCADE;
    INSERT INTO "Provider"(id,name,slug,"communitySlug") VALUES
      ('river','River Arts','river','denver'),('docs','Docs','docs','denver'),('atx','Austin Arts','atx','austin');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","providerId","directoryStatus","campType",category,
      "registrationStatus","registrationOpenDate","registrationOpenTime") VALUES
    ('r1','r1','Clay','denver','https://river.example/clay','river','PUBLISHED','SUMMER_DAY','ARTS','COMING_SOON',current_date + 20,'9am'),
    ('r2','r2','Paint','denver','https://river.example/paint','river','PUBLISHED','SUMMER_DAY','ARTS','UNKNOWN',NULL,NULL),
    ('g1','g1','Forms Camp','denver','https://docs.google.com/forms/x','docs','PUBLISHED','SUMMER_DAY','ARTS','UNKNOWN',NULL,NULL),
    ('u1','u1','Loose','denver','https://loose.example',NULL,'PUBLISHED','SUMMER_DAY','ARTS','UNKNOWN',NULL,NULL),
    ('x1','x1','Wrong Area','austin','https://wrong.example','river','PUBLISHED','SUMMER_DAY','ARTS','UNKNOWN',NULL,NULL),
    ('a1','a1','Robotics','austin','https://atx.example','atx','PUBLISHED','SUMMER_DAY','ARTS','COMING_SOON',current_date + 20,'18:30');
    INSERT INTO "CampSchedule"("campId",label,"startDate","endDate") VALUES
      ('r2','Old',current_date - 30,current_date - 26),('r2','Next',current_date + 10,current_date + 14)`);
  const { findings } = await catalogFindings(undefined, 2027);
  const by = (id: string) => findings.filter((f) => f.id === id);
  expect(by('r1').every((f) => f.group?.key === 'river' && f.group.name === 'River Arts')).toBe(true);
  expect(by('r2')[0].group).toEqual(by('r1')[0].group);
  // Generic, unlinked and other-community providers never form a group.
  for (const id of ['g1', 'u1', 'x1']) expect(by(id).length && by(id).every((f) => !f.group), id).toBe(true);
  expect(JSON.stringify((await catalogFindings(['austin'], 2027)).findings)).not.toContain('River Arts');
  // The database day can differ from the camp's local day, so allow either side of midnight.
  expect(by('r1')[0].timing?.opens?.text).toContain('9:00 AM MT');
  expect(by('r1')[0].timing?.opens?.days).toBeGreaterThanOrEqual(19);
  expect(by('a1')[0].timing?.opens?.text).toContain('6:30 PM CT');
  expect(by('r2')[0].timing?.session).toMatchObject({ ongoing: false, text: expect.stringMatching(/^Starts /) });
  expect(by('u1')[0].timing).toBeUndefined();
});
