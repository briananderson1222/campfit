import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { follow, getFollows } from '@/lib/follow-repository';
import { getParentActivity } from '@/lib/admin/metrics-repository';
import { getProviders } from '@/lib/admin/provider-repository';
import { getDirectory } from '@/lib/admin/directory-repository';

const user = { id: 'follower', email: 'example@example.org' } as User;
beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "User","Camp","Provider" CASCADE');
});

it('isolates area subscriptions, enforces the limit under concurrency and erases them on deletion', async () => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp"(slug,name,"communitySlug","campType",category,city)
    SELECT 'sample-'||n,'Hiking '||n,'boulder','SUMMER_DAY','NATURE','Town '||n FROM generate_series(1,21) n`);
  expect(await follow(user, 'denver', {})).toBe(false);
  expect(await follow(user, 'boulder', { neighborhood: 'Unlisted address' })).toBe(false);
  expect(await follow(user, 'boulder', { grade: 100 })).toBe(false);
  expect(await follow(user, 'boulder', { category: 'ARTS' })).toBe(false);
  expect(await follow(user, 'boulder', {})).toBe(true);
  const results = await Promise.all(Array.from({ length: 21 }, (_, i) =>
    follow(user, 'boulder', { neighborhood: 'Town ' + (i + 1) })));
  expect(results.filter(r => r === 'limit')).toHaveLength(2);
  expect(await follow(user, 'boulder', {})).toBe(true);
  expect(await getParentActivity()).toMatchObject({ followers: 1, follows: 20, savers: 0 });
  expect(await getFollows(user.id)).toHaveLength(20);
  await db.query('DELETE FROM "User" WHERE id=$1', [user.id]);
  expect(await getFollows(user.id)).toHaveLength(0);
});

it('never widens empty moderator assignments to all providers or area records', async () => {
  await getTestPool().query(`INSERT INTO "Provider"(id,slug,name,"communitySlug")
    VALUES ('far','far','Far Away','boulder')`);
  expect(await getProviders([])).toEqual([]);
  expect(await getProviders(['denver'])).toEqual([]);
  expect(await getProviders(null)).toHaveLength(1);
  expect(await getDirectory([], 2027)).toMatchObject({ records: [], candidates: [], flags: [] });
});
