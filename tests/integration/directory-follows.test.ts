import { getStaffFlags } from '@/lib/admin/flag-repository';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { Account } from '@/lib/auth/account';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { acknowledge, follow, getFollows, unfollow } from '@/lib/follow-repository';
import { getParentActivity } from '@/lib/admin/metrics-repository';
import { getProviders } from '@/lib/admin/provider-repository';
import { getDirectory } from '@/lib/admin/directory-repository';

const user = { id: 'follower', email: 'example@example.org', name: '', emailConfirmed: true, createdAt: '2026-01-01T00:00:00Z', lastSignInAt: null } satisfies Account;
beforeAll(async () => {
  await assertTestDatabase();
  // The first test requires an empty directory even when another suite ran first.
  await getTestPool().query('TRUNCATE "User","Camp","Provider" CASCADE');
});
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
  expect(await getDirectory([], 2027)).toMatchObject({ records: [], candidates: [] });
  expect(await getStaffFlags({ scope: [] })).toMatchObject({ flags: [], open: 0, closed: 0 });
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

it('deduplicates venue follows and alerts on a new matching week at an existing camp', async () => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug",city,"campType",category)
    VALUES ('east','east','East','denver','Superior','SUMMER_DAY','NATURE'),
           ('west','west','West','boulder','Boulder','SUMMER_DAY','NATURE')`);
  const preference = { cities:['Superior','Boulder'], areas:['boulder'], category:'NATURE' };
  expect(await follow(user,'colorado',{cities:[]})).toBe(false);
  expect(await follow(user,'colorado',{cities:['Superior','Bad']})).toBe(false);
  expect(await follow(user,'colorado',{areas:['unknown']})).toBe(false);
  expect(await follow(user,'denver',preference)).toBe(false);
  expect(await follow(user,'colorado',preference)).toBe(true);
  expect(await follow(user,'colorado',{ ...preference,cities:['Boulder','Superior'] })).toBe(true);
  const add = (id:string,day:number) => db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate")
    VALUES ($1,'east','Week',make_date(2099,6,$2),make_date(2099,6,$2+4))`, [id,day]);
  await add('new',1);
  const feed=await getFollows(user.id);
  expect(feed).toHaveLength(1);
  const [row]=feed;
  expect(row.items).toHaveLength(2);
  expect(row.items[0]).toMatchObject({ newIds:['session:new'], communitySlug:'denver' });
  await add('later',8);
  expect(await acknowledge(user.id,row.id,['session:new'])).toMatchObject({count:1});
  expect(await acknowledge(user.id,row.id,['session:later'])).toMatchObject({count:0});
  await db.query(`UPDATE "CampSchedule" SET "archivedAt"=now() WHERE "campId"='east'`);
  expect((await getFollows(user.id))[0].count).toBe(0);
});

it('follows published revisions without silent email, stale acknowledgements or leaking hidden camps', async () => {
  const db = getTestPool();
  const { SUMMER_YEAR:year } = await import('@/lib/types');
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"registrationStatus")
    VALUES ('tree','tree','Tree','boulder','SUMMER_DAY','NATURE','COMING_SOON')`);
  await db.query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate")
    VALUES('week','tree','Week',make_date($1,12,30),make_date($1,12,31))`,[year]);
  const watch = {campId:'tree',sessionYear:year,updates:true};
  expect(await follow(user,'boulder',{...watch,updates:false})).toBe(false);
  expect(await follow(user,'boulder',watch)).toBe(true);
  const [initial] = await getFollows(user.id);
  expect(initial.count).toBe(0);
  await db.query(`UPDATE "Camp" SET "registrationStatus"='OPEN' WHERE id='tree'`);
  const [opened] = await getFollows(user.id);
  expect(opened.items[0].updates).toEqual(['Registration details changed']);
  await db.query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate")
    VALUES('trip','tree','Trip',make_date($1,12,25),make_date($1,12,28))`,[year]);
  expect(await follow(user,'boulder',watch)).toBe(true);
  const changed = await acknowledge(user.id,initial.id,opened.items[0].newIds!);
  expect(changed?.items[0].updates).toEqual(['Schedule changed','Registration details changed']);
  expect(await acknowledge(user.id,initial.id,changed!.items[0].newIds!)).toMatchObject({count:0});
  await db.query(`UPDATE "CampSchedule" SET "archivedAt"=now() WHERE id='trip'`);
  expect((await getFollows(user.id))[0].items[0].updates).toEqual(['Schedule changed']);
  await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='tree'`);
  expect(await getFollows(user.id)).toMatchObject([{items:[],count:0}]);
  expect((await db.query('SELECT * FROM "WeeklyDigest"')).rowCount).toBe(0);
});
