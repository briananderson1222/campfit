import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getPool } from '@/lib/db';
import { catalogRows } from '@/lib/catalog-cache';
import { getAllCamps, getDistinctCommunities } from '@/lib/camp-repository';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const NAMES = 'SELECT id, name, "updatedAt" FROM "Camp" WHERE "communitySlug" = $1 ORDER BY id';
const add = (id: string, name: string) => getTestPool().query(
  `INSERT INTO "Camp" (id, slug, name, "communitySlug", "displayName", "campType", category, "directoryStatus", "updatedAt")
   VALUES ($1, $1, $2, 'cache-town', 'Cache Town', 'SUMMER_DAY', 'ARTS', 'PUBLISHED', now())`, [id, name]);
const clear = () => getTestPool().query(`DELETE FROM "Camp" WHERE "communitySlug" = 'cache-town'`);
/** Times the catalog itself was downloaded, not counting fingerprints. */
const downloads = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([text]) => text === NAMES).length;

beforeAll(assertTestDatabase);
beforeEach(async () => { await clear(); await add('cache-a', 'Alpha Art'); });
afterAll(async () => { await clear(); await getPool().end(); await closeTestPool(); });

it('downloads unchanged listings once, even for views at the same moment', async () => {
  const spy = vi.spyOn(getPool(), 'query');
  try {
    const views = await Promise.all([1, 2, 3].map(() => catalogRows<{ name: string }>(NAMES, ['cache-town'])));
    views.push(await catalogRows(NAMES, ['cache-town']));
    expect(views.map((rows) => rows.map((row) => row.name))).toEqual(Array(4).fill(['Alpha Art']));
    expect(downloads(spy)).toBe(1);
    await catalogRows(NAMES, ['elsewhere']);
    expect(downloads(spy)).toBe(2);
  } finally { spy.mockRestore(); }
});

it('shows an edit, an addition, a session and a removal on the very next view', async () => {
  const names = async () => (await getAllCamps('cache-town')).map((camp) => camp.name);
  expect(await names()).toEqual(['Alpha Art']);
  await getTestPool().query(`UPDATE "Camp" SET name = 'Alpha Studio' WHERE id = 'cache-a'`);
  expect(await names()).toEqual(['Alpha Studio']);
  await add('cache-b', 'Beta Build');
  expect(await names()).toEqual(['Alpha Studio', 'Beta Build']);
  expect((await getDistinctCommunities()).find((c) => c.communitySlug === 'cache-town')?.count).toBe(2);
  await getTestPool().query(`INSERT INTO "CampSchedule" (id, "campId", label, "startDate", "endDate") VALUES ('cache-s', 'cache-b', 'Week 1', '2027-06-07', '2027-06-11')`);
  expect((await getAllCamps('cache-town'))[1].schedules.map((s) => s.label)).toEqual(['Week 1']);
  await getTestPool().query(`DELETE FROM "Camp" WHERE id = 'cache-b'`);
  expect(await names()).toEqual(['Alpha Studio']);
});

it('gives each caller its own copy, with dates intact', async () => {
  const [first] = await catalogRows<{ name: string; updatedAt: Date }>(NAMES, ['cache-town']);
  expect(first.updatedAt).toBeInstanceOf(Date);
  first.name = 'Changed by a caller';
  expect((await catalogRows<{ name: string }>(NAMES, ['cache-town']))[0].name).toBe('Alpha Art');
});

it('does not remember a failed read', async () => {
  await expect(catalogRows('SELECT nope FROM "Camp"')).rejects.toThrow(/nope/);
  await expect(catalogRows('SELECT nope FROM "Camp"')).rejects.toThrow(/nope/);
  expect(await catalogRows(NAMES, ['cache-town'])).toHaveLength(1);
});
