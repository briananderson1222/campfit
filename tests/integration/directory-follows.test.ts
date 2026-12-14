import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { acknowledge, follow, getFollows, unfollow } from '@/lib/follow-repository';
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

it('returns the current public matches and keeps arrivals since the last view unread', async () => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category)
    VALUES ('old','old','Old camp','boulder','SUMMER_DAY','NATURE')`);
  expect(await follow(user, 'boulder', {})).toBe(true);
  const [{ id }] = await getFollows(user.id);
  await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='old';
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"directoryStatus") VALUES
    ('shown','shown','A shown camp','boulder','SUMMER_DAY','NATURE','PUBLISHED'),
    ('arrival','arrival','New arrival','boulder','SUMMER_DAY','NATURE','PUBLISHED'),
    ('private','private','Draft camp','boulder','SUMMER_DAY','NATURE','DRAFT')`);
  expect(await acknowledge('another-user', id, ['arrival'])).toBeNull();
  const updated = await acknowledge(user.id, id, ['shown', 'private']);
  expect(updated).toEqual({
    id, area: 'boulder', name: 'Boulder', label: 'All camps', count: 1,
    items: [
      { id: 'arrival', slug: 'arrival', name: 'New arrival' },
      { id: 'shown', slug: 'shown', name: 'A shown camp' },
    ],
  });
  expect(await getFollows(user.id)).toEqual([updated]);
  await db.query(`UPDATE "Camp" SET "directoryStatus"='PUBLISHED' WHERE id='private'`);
  expect((await getFollows(user.id))[0].count).toBe(2);
  await Promise.all(['arrival', 'private'].map(camp => acknowledge(user.id, id, [camp])));
  expect((await getFollows(user.id))[0].count).toBe(0);
  await unfollow(user.id, id);
  expect(await acknowledge(user.id, id, ['shown'])).toBeNull();
});

it('never widens empty moderator assignments to all providers or area records', async () => {
  await getTestPool().query(`INSERT INTO "Provider"(id,slug,name,"communitySlug")
    VALUES ('far','far','Far Away','boulder')`);
  expect(await getProviders([])).toEqual([]);
  expect(await getProviders(['denver'])).toEqual([]);
  expect(await getProviders(null)).toHaveLength(1);
  expect(await getDirectory([], 2027)).toMatchObject({ records: [], candidates: [], flags: [] });
});

it('alerts followers when an incomplete session gains qualifying hours', async () => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category)
    VALUES ('river','river','River','boulder','SUMMER_DAY','NATURE');
    INSERT INTO "CampSchedule"("campId",label,"startDate","endDate","startTime")
      VALUES ('river','River day','2099-06-02','2099-06-02','8:00 AM')`);
  expect(await follow(user,'boulder',{dayHours:'invalid'})).toBe(false);
  expect(await follow(user,'boulder',{dayHours:'09-16'})).toBe(true);
  expect((await getFollows(user.id))[0].items).toEqual([]);
  await db.query(`UPDATE "CampSchedule" SET "endTime"='4:30 PM' WHERE "campId"='river'`);
  expect((await getFollows(user.id))[0]).toMatchObject({count:1,items:[{id:'river'}]});
});

it('a date watch only reacts to a published, in-area season match and does not consume a save', async () => {
  const db = getTestPool();
  const { SUMMER_YEAR: year } = await import('@/lib/types');
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"directoryStatus") VALUES
    ('idea','idea','River','boulder','SUMMER_DAY','NATURE','PUBLISHED'),
    ('other','other','Other','boulder','SUMMER_DAY','NATURE','PUBLISHED'),
    ('draft','draft','Draft','boulder','SUMMER_DAY','NATURE','DRAFT')`);
  const watch = { campId:'idea',sessionYear:year };
  for (const invalid of [{...watch, campId:'draft'}, {...watch,sessionYear:year+1}, {...watch,query:'x'}, {campId:'idea'}, {dateView:'pending'}]) {
    expect(await follow(user,'boulder',invalid)).toBe(false);
  }
  expect(await follow(user,'denver',watch)).toBe(false);
  expect(await follow(user,'boulder',watch)).toBe(true);
  await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate") VALUES
    ('idea','Later',make_date($1+1,6,1),make_date($1+1,6,2)),
    ('other','Other',make_date($1,6,1),make_date($1,6,2))`, [year]);
  expect(await getFollows(user.id)).toMatchObject([{label:'River · '+year+' dates',items:[],count:0}]);
  await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate")
    VALUES ('idea','Now',make_date($1,12,1),make_date($1,12,2))`, [year]);
  expect(await follow(user,'boulder',watch)).toBe(true);
  expect(await getParentActivity()).toMatchObject({followers:1,follows:0,watches:1,savers:0});
  const [update] = await getFollows(user.id);
  expect(update).toMatchObject({count:1,items:[{id:'idea'}]});
  expect(await acknowledge(user.id,update.id,['idea'])).toMatchObject({count:0});
  expect((await db.query('SELECT * FROM "SavedCamp"')).rowCount).toBe(0);
  expect((await db.query('SELECT * FROM "WeeklyDigest"')).rowCount).toBe(0);
});
