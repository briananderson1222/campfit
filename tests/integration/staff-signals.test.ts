import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { rememberPage } from '@/lib/admin/catalog-checks';
import { staffLeads } from '@/lib/admin/staff-signals';

beforeAll(assertTestDatabase);
afterAll(async () => {
  try {
    await assertTestDatabase();
    await getTestPool().query('TRUNCATE "Camp","Provider","CatalogPageCheck" CASCADE');
  } finally {
    await closeTestPool();
  }
});

it('stores staff categories only and lists each shared public page once', async () => {
  const db = getTestPool();
  await db.query(`TRUNCATE "Camp","Provider","CatalogPageCheck" CASCADE;
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","applicationUrl","directoryStatus","campType",category) VALUES
    ('a','a','Art','denver','https://example.org/camp','https://example.org/staff','PUBLISHED','SUMMER_DAY','ARTS'),
    ('b','b','Bike','denver','https://example.org/camp',NULL,'PUBLISHED','SUMMER_DAY','SPORTS'),
    ('c','c','Hidden','denver','https://example.org/draft',NULL,'DRAFT','SUMMER_DAY','ARTS')`);
  const html =
    '<p>Camp Director: Jane Smith</p><p>Questions about camp? Call (303) 555-0142</p><p>All counselors are CPR certified.</p>';
  await rememberPage('https://example.org/camp', { status: 'read', html });
  await rememberPage('https://example.org/staff', { status: 'read', html: '<p>Staff ratio 1:8</p>' });
  await rememberPage('https://example.org/draft', { status: 'read', html });

  const { rows } = await db.query(`SELECT * FROM "CatalogPageCheck"`);
  expect(JSON.stringify(rows)).not.toMatch(/Jane|555|example\.org/);
  const leads = await staffLeads();
  expect(leads).toHaveLength(2);
  const shared = leads.find((l) => l.url === 'https://example.org/camp');
  expect(shared).toMatchObject({
    signals: ['director', 'contact', 'qualifications'],
    campCount: 2,
    camps: [{ id: 'a', name: 'Art' }, { id: 'b', name: 'Bike' }],
  });
  expect(shared?.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  // A later read without the facts clears them; old results drop out.
  await rememberPage('https://example.org/camp', { status: 'unknown' });
  expect((await staffLeads()).map((l) => l.signals)).toEqual([['ratio']]);
  await db.query(`UPDATE "CatalogPageCheck" SET checked=now()-interval '31 days'`);
  expect(await staffLeads()).toEqual([]);
  await expect(db.query(`UPDATE "CatalogPageCheck" SET staff='{Jane}'`)).rejects.toThrow();
});
