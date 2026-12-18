import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { boardFor, changePlan, inviteOrJoin, plansFor, readChoice } from '@/lib/family-plans';
import { prunePrivateData, storeRequest } from '@/lib/private-requests';
import { SUMMER_WEEKS } from '@/lib/types';

const parent = (id: string) => ({ id, email: id+'@example.test', name: '' });
const owner = parent('host'), friend = parent('friend'), other = parent('other');
const invite = { email: friend.email, area: 'denver' };
const week = SUMMER_WEEKS[2];
const form = (action: string, fields: Record<string,string>={}) => {
  const result = new FormData();
  result.set('action',action);
  for (const [key,value] of Object.entries(fields)) result.set(key,value);
  return result;
};
beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "User","Camp","Provider","PrivateRequest" CASCADE');
});

it('requires the invited email, consumes a link once and removes both halves of a plan', async () => {
  const db = getTestPool();
  expect(await inviteOrJoin(owner, { ...invite, email: owner.email })).toBeUndefined();
  expect(await inviteOrJoin(owner, { ...invite, area: 'outside' })).toBeUndefined();
  const id = (await inviteOrJoin(owner, invite))!;
  const [{ invitation: code }] = await plansFor(owner.id);
  expect(await boardFor(friend.id,id)).toBeNull();
  expect(await inviteOrJoin(other,{code:code!})).toBeUndefined();
  expect(await inviteOrJoin(owner,{code:code!})).toBeUndefined();
  expect(await inviteOrJoin({...friend,email:friend.email.toUpperCase()},{code:code!})).toBe(id);
  expect(await inviteOrJoin(friend,{code:code!})).toBeUndefined();
  expect(await plansFor(other.id)).toEqual([]);
  expect((await db.query('SELECT recipient, invitation FROM "FamilyPlan"')).rows).toEqual([{ recipient:null, invitation:null }]);
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"directoryStatus","registrationStatus") VALUES
    ('park','park','Park','denver','SUMMER_DAY','ARTS','PUBLISHED','OPEN'),
    ('away','away','Away','boulder','SUMMER_DAY','ARTS','PUBLISHED','OPEN'),
    ('draft','draft','Draft','denver','SUMMER_DAY','ARTS','DRAFT','OPEN')`);
  await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime")
    SELECT id,id,'Clay',$1,$2,'9:00 AM','4:00 PM' FROM "Camp"`, [week.start,week.end]);
  const preferences = form('preferences',{week:week.start,activity:'ARTS',dropOff:'09:00',pickUp:'16:00'});
  expect(await changePlan(other.id,id,preferences)).toBe(false);
  expect(await changePlan(owner.id,id,preferences)).toBe(true);
  expect(await changePlan(friend.id,id,preferences)).toBe(true);
  expect((await boardFor(friend.id,id))?.sessions).toMatchObject([{ name:'Park',fits:true }]);
  preferences.set('pickUp','16:15');
  expect(await changePlan(friend.id,id,preferences)).toBe(true);
  expect((await boardFor(owner.id,id))?.sessions[0].fits).toBe(false);
  for (const session of ['draft','away']) expect(await changePlan(owner.id,id,form('attending',{session}))).toBe(false);
  expect(await changePlan(other.id,id,form('attending',{session:'park'}))).toBe(false);
  expect(await changePlan(owner.id,id,form('attending',{session:'park'}))).toBe(true);
  expect((await boardFor(friend.id,id))?.sessions[0].other).toBe('attending');
  expect((await boardFor(owner.id,id))?.attendance).toMatchObject({count:1,unpriced:1,gaps:[]});
  expect((await boardFor(friend.id,id))?.attendance).toMatchObject({count:0,unpriced:0,gaps:[week.start]});
  await db.query(`UPDATE "CampSchedule" SET "archivedAt"=now() WHERE id='park'`);
  expect((await boardFor(friend.id,id))?.sessions).toEqual([]);
  expect(await changePlan(owner.id,id,form('end'))).toBe(false);
  expect(await changePlan(other.id,id,form('end',{confirm:'on'}))).toBe(false);
  expect(await changePlan(owner.id,id,form('end',{confirm:'on'}))).toBe(true);
  expect(await boardFor(friend.id,id)).toBeNull();
  for (const table of ['PlanSession','PlanChoice']) expect((await db.query('SELECT 1 FROM "'+table+'"')).rowCount).toBe(0);
});

it('expires pending links and removes resolved or expired private data without sharing messages', async () => {
  const db = getTestPool();
  await inviteOrJoin(owner,invite);
  const [{ invitation: code }] = await plansFor(owner.id);
  await db.query(`UPDATE "FamilyPlan" SET "createdAt"=now()-interval '8 days'`);
  expect(await inviteOrJoin(friend,{ code:code! })).toBeUndefined();
  expect(await plansFor(owner.id)).toEqual([]);
  expect(await storeRequest('sender',9,owner.email,'Privacy','Test request')).toBe(true);
  expect(await storeRequest('sender',9,owner.email,'Privacy','Test request')).toBe(true);
  expect(await storeRequest('sender',9,owner.email,'Privacy','Different request')).toBe(false);
  expect((await db.query('SELECT message FROM "PrivateRequest"')).rows).toEqual([{ message:'Test request' }]);
  await db.query(`UPDATE "PrivateRequest" SET "createdAt"=now()-interval '31 days'`);
  await prunePrivateData();
  expect((await db.query('SELECT 1 FROM "PrivateRequest"')).rowCount).toBe(0);
  expect((await db.query('SELECT 1 FROM "FamilyPlan"')).rowCount).toBe(0);
});

it('rejects unavailable choices, free text and impossible hours', () => {
  expect(readChoice(form('preferences',{activity:'Secret name'}))).toBeNull();
  expect(readChoice(form('preferences',{week:'2025-06-01'}))).toBeNull();
  expect(readChoice(form('preferences',{pickUp:'13:61'}))).toBeNull();
  expect(readChoice(form('preferences',{pickUp:'10:00',dropOff:'14:00'}))).toBeNull();
});

it('counts only allowlisted actions without account, page or query fields', async () => {
  const { POST } = await import('@/app/api/activity/route');
  const { publicActivity } = await import('@/lib/admin/metrics-repository');
  const { pageActivity } = await import('@/lib/public-metrics');
  expect(pageActivity('/plan')).toBeNull();
  expect(pageActivity('/admin/requests')).toBeNull();
  expect(pageActivity('/c/denver/camps/clay')).toBe('detail');
  const send = (event: string, headers: Record<string,string> = {}, body?: string) =>
    POST(new Request('https://camp.fit/api/activity', { method:'POST', body,
      headers:{ 'sec-fetch-site':'same-origin','x-campfit-action':event,...headers } }));
  await getTestPool().query('TRUNCATE "PublicActivity"');
  expect((await send('detail',{'sec-fetch-site':'cross-site'})).status).toBe(403);
  expect((await send('private')).status).toBe(400);
  expect((await send('detail',{},'private')).status).toBe(400);
  await send('detail',{'sec-gpc':'1'});
  await send('detail',{dnt:'1'});
  expect(await publicActivity()).toEqual({});
  await Promise.all([send('detail'),send('detail'),send('provider_visit')]);
  expect(await publicActivity()).toEqual({detail:2,provider_visit:1});
  await getTestPool().query(`INSERT INTO "PublicActivity"(event, day, total)
    SELECT 'detail', (now() AT TIME ZONE 'America/Denver')::date - age, 1
    FROM unnest(ARRAY[1,6,7,29,30]) AS age`);
  expect((await publicActivity(1)).detail).toBe(2);
  expect((await publicActivity(7)).detail).toBe(4);
  expect((await publicActivity(30)).detail).toBe(6);
});

it('limits simultaneous invitations and accepts the same invitation only once', async () => {
  const ids = await Promise.all(Array.from({length:12}, () => inviteOrJoin(owner,invite)));
  expect(ids.filter(Boolean)).toHaveLength(10);
  const plans = await plansFor(owner.id);
  expect(plans).toHaveLength(10);
  const code = plans[0].invitation!;
  const attempts = await Promise.all([inviteOrJoin(friend,{code}),inviteOrJoin(friend,{code})]);
  expect(attempts.filter(Boolean)).toEqual([plans[0].id]);
  expect(await plansFor(friend.id)).toHaveLength(1);
});

it('restricts private selections to current saved sessions and clears stale guidance after edits', async () => {
  const { getSavedCamps, setPlannedSession, deleteSavedCamp } = await import('@/lib/save-repository');
  const { getAllCamps } = await import('@/lib/camp-repository');
  const { filterCamps } = await import('@/lib/camp-search');
  const db = getTestPool();
  await db.query(`INSERT INTO "User"(id,email) VALUES ('a','a@example.test'),('b','b@example.test');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category)
      VALUES ('test','test','Test','denver','SUMMER_DAY','ARTS');
    INSERT INTO "SavedCamp"(id,"userId","campId") VALUES ('saved','a','test')`);
  await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate")
    VALUES ('canvas','test','Canvas',$1,$2)`, [week.start,week.end]);
  await db.query(`INSERT INTO "SessionHours" VALUES ('canvas',
    '{"note":"Standard week","start":"9:00 AM","end":"4:00 PM"}','https://example.test','hash',now())`);
  expect(await setPlannedSession('b','canvas',true)).toBe(false);
  expect(await setPlannedSession('a','canvas',true)).toBe(true);
  await setPlannedSession('b','canvas',false);
  expect((await getSavedCamps('a'))[0].selectedSessions).toEqual(['canvas']);
  expect(filterCamps(await getAllCamps('denver'),{dayHours:'09-16'})).toHaveLength(1);
  await db.query(`UPDATE "CampSchedule" SET label='Different'`);
  expect(filterCamps(await getAllCamps('denver'),{dayHours:'09-16'})).toHaveLength(0);
  await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT'`);
  expect(await setPlannedSession('a','canvas',true)).toBe(false);
  expect(await getSavedCamps('a')).toHaveLength(0);
  await deleteSavedCamp('a','test');
  expect((await db.query('SELECT session FROM "SavedSession"')).rows).toHaveLength(0);
});

it('suggests sessions that fit a saved program and skips unavailable, conflicting and unrelated options', async () => {
  const { suggestSessions } = await import('@/lib/session-suggestions');
  const db = getTestPool();
  await db.query(`INSERT INTO "User"(id,email) VALUES ('parent','parent@example.test');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"registrationStatus") VALUES
      ('arts','arts','Drama','denver','SUMMER_DAY','ARTS','OPEN'),
      ('nature','nature','Camping','denver','SLEEPAWAY','NATURE','OPEN'),
      ('mixed','mixed','Nature Day','denver','SUMMER_DAY','NATURE','OPEN'),
      ('match','match','Drawing','denver','SUMMER_DAY','ARTS','OPEN'),
      ('full','full','Painting','denver','SUMMER_DAY','ARTS','FULL'),
      ('other','other','Canvas','boulder','SUMMER_DAY','ARTS','OPEN');
    INSERT INTO "SavedCamp"(id,"campId","userId") VALUES ('one','arts','parent'),('two','nature','parent')`);
  await db.query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate","startTime","endTime")
    SELECT id,id,name,$1,$2,'9:00 AM','Noon' FROM "Camp"`, [week.start,week.end]);
  await db.query(`INSERT INTO "SavedSession" VALUES ('one','arts')`);
  expect(await suggestSessions('parent',week.start)).toEqual([]);
  await db.query(`UPDATE "CampSchedule" SET "startTime"='1:00 PM',"endTime"='4:00 PM' WHERE id<>'arts'`);
  expect(await suggestSessions('parent',week.start)).toMatchObject([
    { name:'Drawing', href:'/c/denver/camps/match#session-match' },
  ]);
  expect(await suggestSessions('someone-else',week.start)).toEqual([]);
  expect(await suggestSessions('parent','wrong-week')).toEqual([]);
});

it('binds each group link to its seat, requires all choices and revokes access together', async () => {
  expect(await inviteOrJoin(owner,{...invite,extra:friend.email})).toBeUndefined();
  const id=(await inviteOrJoin(owner,{...invite,extra:other.email}))!;
  const [plan]=await plansFor(owner.id);
  expect(await inviteOrJoin(friend,{code:plan.invitation!.slice(6)})).toBeUndefined();
  expect(await inviteOrJoin(friend,{code:plan.extra!})).toBeUndefined();
  expect(await inviteOrJoin(other,{code:plan.extra!})).toBe(id);
  expect((await boardFor(other.id,id))!.plan.invitation).toBeNull();
  expect(await inviteOrJoin(friend,{code:plan.invitation!})).toBe(id);
  const choice=form('preferences',{week:week.start});
  for(const person of [owner,friend]) expect(await changePlan(person.id,id,choice)).toBe(true);
  expect((await boardFor(other.id,id))!.shared).toEqual([]);
  expect(await changePlan(other.id,id,choice)).toBe(true);
  expect((await boardFor(friend.id,id))!.shared).toEqual([week.start]);
  expect(await changePlan(other.id,id,form('end',{confirm:'on'}))).toBe(true);
  expect(await boardFor(owner.id,id)).toBeNull();
});

it('requires agreement on venue cities across directories without widening an existing local plan', async () => {
  const db = getTestPool();
  const id = (await inviteOrJoin(owner,{ ...invite, area:'colorado' }))!;
  const [plan] = await plansFor(owner.id);
  expect(await inviteOrJoin(friend,{code:plan.invitation!})).toBe(id);
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug",city,"campType",category)
    VALUES ('a','one','One','denver','Superior','SUMMER_DAY','ARTS'),
    ('b','two','Two','boulder','Boulder','SUMMER_DAY','ARTS')`);
  await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate")
    SELECT id,id,name,$1,$2 FROM "Camp"`, [week.start,week.end]);
  const choice = (city:string) => form('preferences',{city,week:week.start});
  expect(await changePlan(owner.id,id,choice('unknown'))).toBe(false);
  expect(await changePlan(other.id,id,choice('Superior'))).toBe(false);
  expect(await changePlan(owner.id,id,choice('Superior'))).toBe(true);
  expect(await changePlan(friend.id,id,choice('Boulder'))).toBe(true);
  expect((await boardFor(owner.id,id))?.sessions.some(s=>s.fits)).toBe(false);
  const both = choice('Boulder');
  both.append('city','Superior');
  expect(await changePlan(friend.id,id,both)).toBe(true);
  expect((await boardFor(owner.id,id))?.sessions.filter(s=>s.fits)).toMatchObject([{city:'Superior',communitySlug:'denver'}]);
  expect(await changePlan(friend.id,id,form('interested',{session:'a'}))).toBe(true);
});
