import { getStaffFlags, updateFlagStatus } from '@/lib/admin/flag-repository';
import { editSeason } from '@/lib/admin/season-editor';
import { matchCampProvider } from '@/lib/ingestion/discovery/match-camp-provider';
import { rejectProviderCandidate } from '@/lib/ingestion/discovery/candidate-repository';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { changeArchive, directoryDecision } from '@/lib/admin/directory-actions';
import { getDirectory, getDirectoryHistory, getDraftStatus } from '@/lib/admin/directory-repository';
import { GET as exportDirectory } from '@/app/llms-full.txt/route';
import { getCampsByType, getCampBySlug, getCampSlugs, getDistinctCommunities } from '@/lib/camp-repository';
import { saveCamp, getSavedCampIds, getSavedCamps } from '@/lib/save-repository';
import { getSavedCampCalendarRows } from '@/lib/calendar-repository';
import { getUpcomingRegistrationCamps } from '@/lib/notification-repository';
import { storeDiscoveredPrograms } from '@/lib/admin/crawl-onboarding-repository';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Provider","Camp","User","ReviewFlag","ProviderCandidate" CASCADE');
});
const actor = 'staff';
const scoped = ['denver'];
async function setup() {
  await getTestPool().query(`
    INSERT INTO "User" (id,email) VALUES ('u','u@example.org');
    INSERT INTO "Provider" (id,slug,name,"websiteUrl",domain,"communitySlug") VALUES
      ('a','a','Arts','https://arts.example','arts.example','denver'), ('b','b','Arts Center','https://arts.example','arts.example','denver'),
      ('c','c','Other','https://arts.example','arts.example','boulder');
    INSERT INTO "Camp" (id,slug,name,"providerId","campType",category,"websiteUrl","communitySlug","directoryStatus","registrationOpenDate") VALUES
      ('one','one','Art Camp','a','SUMMER_DAY','ARTS','https://arts.example/art','denver','PUBLISHED',now()),
      ('two','two','Art Camp','b','SUMMER_DAY','ARTS','https://arts.example/two','denver','PUBLISHED',now()),
      ('hidden','hidden','Discovery','b','SUMMER_DAY','ARTS','https://arts.example/new','denver','DRAFT',now()),
      ('other','other','Elsewhere','c','SUMMER_DAY','ARTS','https://arts.example/location','boulder','DRAFT',now());
    INSERT INTO "ReviewFlag" ("entityType","entityId",comment,"createdBy") VALUES
      ('CAMP','hidden','Missing dates','staff'),('PROVIDER','c','Boulder check','staff');
    INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate") VALUES ('two','Winter','2026-12-30','2027-01-02');
  `);
  return (await getDirectory(scoped, 2027)).records;
}
it('uses the directory classifications in the public export, saved list and typed queries', async () => {
  await setup();
  await getTestPool().query(`UPDATE "Camp" SET categories='{MULTI_ACTIVITY,STEM}', "campTypes"='{SLEEPAWAY,FAMILY}',
    city=' Denver ', neighborhood=' Highlands ' WHERE id='two'`);
  await saveCamp('u', 'two');
  const expected = { category: 'MULTI_ACTIVITY', campType: 'SLEEPAWAY', city: 'Denver', neighborhood: 'Highlands' };
  expect(await getCampBySlug('two')).toMatchObject(expected);
  expect((await getSavedCamps('u'))[0].camp).toMatchObject(expected);
  expect((await getCampsByType('denver', 'FAMILY', 'STEM')).map(c => c.id)).toEqual(['two']);
  expect((await getCampsByType('denver', 'SUMMER_DAY', 'ARTS')).map(c => c.id)).toEqual(['one']);
  const feed = await (await exportDirectory()).text();
  const group = feed.split('## Multi-Activity (1 camp)')[1]?.split('\n## ')[0];
  expect(group).toContain('/c/denver/camps/two)');
  expect(group).toContain('**Category:** Multi-Activity · **Type:** Sleepaway');
  expect(group).toContain('**Neighborhood:** Highlands ·');
  expect((await getTestPool().query(`SELECT category, "campType" FROM "Camp" WHERE id='two'`)).rows[0])
    .toEqual({ category: 'ARTS', campType: 'SUMMER_DAY' });
});

it.each(['Various, see column T', ' TBD '])('keeps the address placeholder %s only in staff review', async (note) => {
  await setup();
  await getTestPool().query('UPDATE "Camp" SET address=$1 WHERE id=$2', [note, 'two']);
  await saveCamp('u', 'two');
  expect((await getCampBySlug('two'))?.address).toBe('');
  expect((await getSavedCamps('u'))[0].camp.address).toBe('');
  expect((await getSavedCampCalendarRows('u'))[0].address).toBeNull();
  expect((await getDirectory(scoped, 2027)).records.find(r => r.id === 'two')?.address).toBe(note);
  const street = '123 Column Street';
  await getTestPool().query('UPDATE "Camp" SET address=$1 WHERE id=$2', [street, 'two']);
  expect((await getCampBySlug('two'))?.address).toBe(street);
  expect((await getSavedCampCalendarRows('u'))[0].address).toBe(street);
});
it('holds new programs on every public surface until the reviewed revision is published', async () => {
  const rows = await setup();
  const draft = rows.find((r) => r.id === 'hidden')!;
  expect(rows.some((r) => r.id === 'other')).toBe(false);
  expect(rows.find((r) => r.id === 'two')?.upcoming).toBe(1);
  expect((await getStaffFlags({ scope: scoped })).flags.map((f) => f.comment)).toEqual(['Missing dates']);
  expect((await getDistinctCommunities()).map((r) => r.communitySlug)).toEqual(['denver']);
  expect(await getCampSlugs()).toHaveLength(2);
  expect(await getCampBySlug('hidden')).toBeNull();
  expect(await saveCamp('u', 'hidden')).toBe(false);
  expect(await getUpcomingRegistrationCamps()).toHaveLength(2);
  const cmd = {
    kind: 'camp',
    id: draft.id,
    action: 'publish',
    version: draft.version,
    reason: 'Reviewed site',
  } as const;
  await expect(directoryDecision(cmd, actor, ['boulder'])).rejects.toThrow();
  await getTestPool().query(`UPDATE "Camp" SET city='' WHERE id='hidden'`);
  await expect(directoryDecision(cmd, actor, scoped)).rejects.toThrow('changed');
  await expect(
    directoryDecision({ ...cmd, version: (await getDraftStatus('hidden')).version }, actor, scoped),
  ).rejects.toThrow('city');
  await getTestPool().query(`UPDATE "Camp" SET city='Denver' WHERE id='hidden'`);
  await directoryDecision({ ...cmd, version: (await getDraftStatus('hidden')).version }, actor, scoped);
  expect(await getCampBySlug('hidden')).toMatchObject({ dataConfidence: 'PLACEHOLDER' });
  expect(await getDirectoryHistory(scoped, 'Reviewed site', '', 1)).toHaveLength(1);
  expect(await getDirectoryHistory(['boulder'], 'Reviewed site', '', 1)).toHaveLength(0);
});
it('keeps discovered program names private even with no proposals', async () => {
  await setup();
  const result = await storeDiscoveredPrograms({
    domain: 'arts.example',
    name: 'Arts',
    url: 'https://arts.example',
    communitySlug: 'denver',
    existingProviderId: 'a',
    stubs: [
      {
        name: 'Summer Studio',
        snippet: null,
        detailUrl: null,
        detailUrlExcerpt: null,
        detailUrlLocator: null,
        sourceUrl: 'https://arts.example',
        excerpt: 'Summer Studio',
        nameExcerpt: 'Summer Studio',
        locator: 'chars:0-13',
        nameLocator: 'chars:0-13',
        sourceRef:
          'traverse-snapshot:campfit-discovery%3Ahttps%3A%2F%2Ffixture.example%2Fprograms?url=https%3A%2F%2Ffixture.example%2Fprograms&sha256=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&fetchedAt=2026-07-10T00%3A00%3A00.000Z',
      },
    ],
  });
  expect(result.newCampIds).toHaveLength(1);
  expect(await getDraftStatus(result.newCampIds![0])).toBeDefined();
  expect(await getCampSlugs()).toHaveLength(2);
});
it('imports programs into the community’s own branch of a multi-city provider, never another community’s', async () => {
  await setup();
  const stub = {
    name: 'Clay Camp', snippet: null, detailUrl: null, detailUrlExcerpt: null, detailUrlLocator: null,
    sourceUrl: 'https://arts.example/boulder', excerpt: 'Clay Camp', nameExcerpt: 'Clay Camp',
    locator: 'chars:0-9', nameLocator: 'chars:0-9',
    sourceRef:
      'traverse-snapshot:campfit-discovery%3Ahttps%3A%2F%2Ffixture.example%2Fprograms?url=https%3A%2F%2Ffixture.example%2Fprograms&sha256=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&fetchedAt=2026-07-10T00%3A00%3A00.000Z',
  };
  const boulder = await storeDiscoveredPrograms({
    domain: 'arts.example', name: 'Arts', url: 'https://arts.example/boulder', communitySlug: 'boulder', stubs: [stub],
  });
  expect(boulder).toMatchObject({ outcome: { providerId: 'c', providerCreated: false, created: 1 } });
  const { rows } = await getTestPool().query(`SELECT "providerId","communitySlug" FROM "Camp" WHERE id = ANY($1)`, [boulder.newCampIds]);
  expect(rows).toEqual([{ providerId: 'c', communitySlug: 'boulder' }]);

  // A community with no branch gets no provider and no camp, and no name from elsewhere.
  const austin = await storeDiscoveredPrograms({
    domain: 'arts.example', name: 'Arts', url: 'https://arts.example/austin', communitySlug: 'austin', stubs: [stub],
  });
  expect(austin).toMatchObject({ status: 409 });
  expect(JSON.stringify(austin)).not.toMatch(/Arts Center|Other/);
  expect((await getTestPool().query(`SELECT 1 FROM "Provider" WHERE "communitySlug"='austin'`)).rowCount).toBe(0);
  expect((await getTestPool().query(`SELECT 1 FROM "Camp" WHERE "communitySlug"='austin'`)).rowCount).toBe(0);
});
it('restores prior camp saves and keeps later saves, history and URLs intact', async () => {
  const rows = await setup();
  const version = (id: string) => rows.find((r) => r.id === id)!.version;
  const merge = {
    kind: 'camp',
    id: 'one',
    target: 'two',
    version: version('one'),
    targetVersion: version('two'),
    action: 'merge',
    reason: 'Same school',
  } as const;
  await saveCamp('u', 'one');
  await directoryDecision(merge, actor, scoped);
  expect(await getSavedCampIds('u')).toEqual(['two']);
  expect((await getCampBySlug('one'))?.id).toBe('two');
  expect(await getCampSlugs()).toHaveLength(1);
  await changeArchive('camp', 'one', actor, false);
  expect(await getSavedCampIds('u')).toEqual(['one']);
  expect((await getCampBySlug('one'))?.id).toBe('one');
  expect(await getDirectoryHistory(scoped, 'Same school', '', 1)).toHaveLength(2);
  await saveCamp('u', 'two');
  const current = (await getDirectory(scoped, 2027)).records.find((r) => r.id === 'one')!;
  await expect(directoryDecision({ ...merge, version: current.version }, actor, scoped)).rejects.toThrow(
    'both camps',
  );
});
it('only reassigns related camps within the community and supports undo', async () => {
  const rows = await setup();
  const merge = {
    kind: 'provider',
    id: 'a',
    target: 'b',
    version: rows.find((r) => r.id === 'a')!.version,
    targetVersion: rows.find((r) => r.id === 'b')!.version,
    action: 'merge',
    reason: 'Same website',
  } as const;
  await expect(directoryDecision({ ...merge, target: 'c' }, actor, scoped)).rejects.toThrow();
  await directoryDecision(merge, actor, scoped);
  expect((await getCampBySlug('one'))?.providerId).toBe('b');
  await changeArchive('provider', 'a', actor, false);
  expect((await getCampBySlug('one'))?.providerId).toBe('a');
  expect((await getCampBySlug('two'))?.providerId).toBe('b');
});

it('keeps distinct workshop titles off the duplicate list even when every offer detail matches', async () => {
  await setup();
  await getTestPool().query(`
    UPDATE "Camp" SET "websiteUrl"='https://arts.example/workshops', city='Denver', address='1 Main St',
      name=CASE id WHEN 'one' THEN 'Clay Creatures' ELSE 'Build a City' END WHERE id IN ('one','two');
    INSERT INTO "CampAgeGroup" ("campId",label,"minAge","maxAge") VALUES ('one','Ages 3–10',3,10),('two','Ages 3-10',3,10);
    INSERT INTO "CampPricing" ("campId",label,amount,unit) VALUES ('one','Half day',70,'PER_DAY'),('two','Half-day',70,'PER_DAY');
  `);
  const { records } = await getDirectory(scoped, 2027);
  for (const id of ['one', 'two']) {
    expect(records.find(r => r.id === id)).toMatchObject({ matches: [], split: [] });
  }
});

it('merges a camp listed twice, moving its current sessions, rates and saves, and restores them on undo', async () => {
  await setup();
  const db = getTestPool();
  await db.query(`
    UPDATE "Camp" SET "websiteUrl"='https://www.arts.example/breaks/', city='Denver', address='1 Main St' WHERE id='one';
    UPDATE "Camp" SET "websiteUrl"='https://arts.example/breaks', city=' denver', address='1 main st ', name='School Days Off' WHERE id='two';
    INSERT INTO "CampAgeGroup" ("campId",label,"minAge","maxAge") VALUES ('one','Ages 3–10',3,10),('two','Ages 3-10',3,10);
    INSERT INTO "CampPricing" ("campId",label,amount,unit) VALUES ('one','Half day',70,'PER_DAY'),('two','Half-day',70,'PER_DAY');
    INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate") VALUES
      ('past','one','Fall','2020-10-01','2020-10-01'),('next','one','Spring','2099-03-29','2099-03-29');
    INSERT INTO "CampPricing" (id,"campId",label,amount,unit,"scheduleId") VALUES ('rate','one','Spring',70,'PER_DAY','next');
  `);
  await saveCamp('u', 'one');
  const rows = (await getDirectory(scoped, 2027)).records;
  const one = rows.find((r) => r.id === 'one')!, two = rows.find((r) => r.id === 'two')!;
  expect(one.split).toEqual(['two']);
  expect(two.matches).toEqual(['one']);
  const merge = { kind: 'camp', id: 'one', target: 'two', version: one.version, targetVersion: two.version, action: 'merge', reason: 'Listed twice' } as const;
  await db.query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate") VALUES ('clash','two',' spring ','2099-03-29','2099-03-29')`);
  await expect(directoryDecision(merge, actor, scoped)).rejects.toThrow('Spring');
  await db.query(`DELETE FROM "CampSchedule" WHERE id='clash'`);
  await directoryDecision({ ...merge, targetVersion: (await getDirectory(scoped, 2027)).records.find((r) => r.id === 'two')!.version }, actor, scoped);
  const place = async () => (await db.query(
    `SELECT s.id, s."campId" camp, s."mergedFromCampId" origin, p."campId" rate FROM "CampSchedule" s
      LEFT JOIN "CampPricing" p ON p."scheduleId"=s.id WHERE s.id IN ('past','next') ORDER BY s.id`)).rows;
  expect(await place()).toEqual([
    { id: 'next', camp: 'two', origin: 'one', rate: 'two' },
    { id: 'past', camp: 'one', origin: null, rate: null },
  ]);
  expect((await getCampBySlug('one'))?.id).toBe('two');
  expect((await getSavedCamps('u'))[0].camp.id).toBe('two');
  // A session added to the surviving listing afterwards stays with it.
  await db.query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate") VALUES ('later','two','Summer','2099-06-01','2099-06-05')`);
  await changeArchive('camp', 'one', actor, false);
  expect(await place()).toEqual([
    { id: 'next', camp: 'one', origin: null, rate: 'one' },
    { id: 'past', camp: 'one', origin: null, rate: null },
  ]);
  expect((await db.query(`SELECT "campId" FROM "CampSchedule" WHERE id='later'`)).rows[0].campId).toBe('two');
  expect((await getSavedCamps('u'))[0].camp.id).toBe('one');
});

it('edits a single session and linked fee, refuses stale changes and preserves removed sessions', async () => {
  await setup();
  const db = getTestPool();
  const edit = (fields: Record<string, unknown>) => editSeason('one', fields, actor);
  const session = {
    action: 'add',
    field: 'schedules',
    label: 'July',
    startDate: '2027-07-12',
    endDate: '2027-07-16',
    startTime: '9am',
    endTime: '3pm',
  };
  await expect(edit({ ...session, startDate: '2027-02-30' })).rejects.toThrow('day');
  await expect(edit({ ...session, startTime: '6pm' })).rejects.toThrow('times');
  await edit(session);
  await expect(edit({ ...session, label: ' JULY ' })).rejects.toThrow('already');
  const read = async () =>
    (await db.query(`SELECT id,xmin::text version FROM "CampSchedule" WHERE "campId"='one'`)).rows[0];
  const update = { ...session, ...(await read()), action: 'update', label: 'Kayaking' };
  await expect(edit({ ...update, minGrade: '5' })).rejects.toThrow('grades');
  await expect(edit({ ...update, minGrade: '6', maxGrade: '2' })).rejects.toThrow('grades');
  await expect(edit({ ...update, minAge: '7', maxAge: '30' })).rejects.toThrow('ages');
  await edit({ ...update, minGrade: '-1', maxGrade: '0', minAge: '', maxAge: '' });
  const grades = async () => (await db.query(`SELECT "minGrade","maxGrade","minAge","maxAge" FROM "CampSchedule" WHERE "campId"='one'`)).rows[0];
  expect(await grades()).toEqual({ minGrade: -1, maxGrade: 0, minAge: null, maxAge: null });
  // An edit that does not send the grades keeps them. The public page shows them on the session.
  await edit({ ...update, ...(await read()) });
  expect(await grades()).toMatchObject({ minGrade: -1, maxGrade: 0 });
  await edit({ ...update, ...(await read()), minGrade: '', maxGrade: '' });
  expect(await grades()).toMatchObject({ minGrade: null, maxGrade: null });
  await expect(edit(update)).rejects.toThrow('changed');
  const fee = { action: 'add', field: 'pricing', label: 'Member', amount: '300.25', unit: 'PER_WEEK' };
  await expect(edit({ ...fee, amount: '-1' })).rejects.toThrow('fee');
  await edit(fee);
  const remove = { ...(await read()), field: 'schedules', action: 'remove' };
  const {
    rows: [price],
  } = await db.query(
    `UPDATE "CampPricing" SET "scheduleId"=$1 WHERE "campId"='one' RETURNING id,xmin::text version`,
    [remove.id],
  );
  await expect(edit(remove)).rejects.toThrow('linked fees');
  await edit({ ...price, field: 'pricing', action: 'remove' });
  await edit(remove);
  expect(
    (await db.query(`SELECT "archivedAt" FROM "CampSchedule" WHERE id=$1`, [remove.id])).rows[0].archivedAt,
  ).toBeTruthy();
  expect(await getDirectoryHistory(scoped, 'Kayaking', 'one', 1)).toHaveLength(4);
});
it('queues unknown organizations once, respects rejection and matches only a unique active local provider', async () => {
  const rows = await setup();
  expect(rows.find((r) => r.id === 'one')?.matches).toEqual(['two']);
  const db = getTestPool();
  const camp = {
    id: 'one',
    communitySlug: 'denver',
    websiteUrl: 'https://new.example/summer',
    providerId: null,
  };
  await db.query(`UPDATE "Camp" SET "providerId"=null, "websiteUrl"=$1 WHERE id='one'`, [camp.websiteUrl]);
  await Promise.all([matchCampProvider(db, camp), matchCampProvider(db, camp)]);
  const candidates = (await getDirectory(scoped, 2027)).candidates;
  expect(candidates).toHaveLength(1);
  await rejectProviderCandidate(
    candidates[0].id,
    { reviewedBy: actor, reviewerNotes: 'Private tutoring' },
    db,
  );
  expect(await matchCampProvider(db, camp)).toBeNull();
  expect((await getDirectory(scoped, 2027)).candidates).toHaveLength(0);
  expect(await getDirectoryHistory(scoped, 'Private tutoring', '', 1)).toHaveLength(1);
  camp.websiteUrl = 'https://arts.example/art';
  await db.query(`UPDATE "Camp" SET "websiteUrl"=$1 WHERE id='one'`, [camp.websiteUrl]);
  expect(await matchCampProvider(db, camp)).toBeNull();
  await changeArchive('provider', 'b', actor, true, 'Retired');
  expect(await matchCampProvider(db, camp)).toContain('matched');
  expect((await getCampBySlug('one'))?.providerId).toBe('a');
});

it('keeps archived, out-of-season and overnight sessions out of the missing hours queue', async () => {
  await setup();
  const db = getTestPool();
  await db.query(`UPDATE "Camp" SET "campType"='SLEEPAWAY' WHERE id='two';
    INSERT INTO "CampSchedule" ("campId", label, "startDate","endDate","startTime","endTime","archivedAt") VALUES
      ('one','Half day','2027-07-01','2027-07-01','9:00 AM',null,null),
      ('one','Full day','2027-07-02','2027-07-02','8:00 AM','4:00 PM',null),
      ('one','Past','2025-07-01','2025-07-01',null,null,null),
      ('one','Archived','2027-07-03','2027-07-03',null,null,now())`);
  const { rows: [halfDay] } = await db.query(`SELECT id FROM "CampSchedule" WHERE label='Half day' AND "campId"='one'`);
  const { records } = await getDirectory(scoped, 2027);
  expect(records.find(r => r.id === 'one')).toMatchObject({ upcoming: 2, missingHours: 1, firstMissingHours: halfDay.id });
  expect(records.find(r => r.id === 'two')).toMatchObject({ upcoming: 1, missingHours: 0, firstMissingHours: null });
});

it('withdraws only the reviewed hours note and returns the intact session to the hours queue', async () => {
  await setup();
  const db = getTestPool();
  const { rows: [schedule] } = await db.query(`SELECT id,xmin::text version FROM "CampSchedule" WHERE "campId"='two'`);
  const { rows: [note] } = await db.query(`INSERT INTO "SessionHours" VALUES ($1,
    '{"start":"9:00 AM","end":"4:00 PM","note":"Regular hours"}','https://arts.example','example',now())
    RETURNING xmin::text AS "hoursVersion"`, [schedule.id]);
  const action = { action:'withdrawHours', field:'schedules', ...schedule, ...note };
  const read = async () => (await getDirectory(scoped,2027)).records.find(row => row.id==='two');
  expect((await read())?.missingHours).toBe(0);
  await expect(editSeason('one',action,actor)).rejects.toThrow('changed');
  await expect(editSeason('two',{...action,hoursVersion:'0'},actor)).rejects.toThrow('changed');
  expect((await read())?.missingHours).toBe(0);
  await editSeason('two',action,actor);
  expect(await read()).toMatchObject({ missingHours:1, firstMissingHours:schedule.id });
  await expect(editSeason('two',action,actor)).rejects.toThrow('changed');
  expect((await db.query(`SELECT id FROM "CampChangeLog" WHERE "fieldName"='sessionHours'`)).rowCount).toBe(1);
});

it('keeps flag counts, search and flag decisions in sync across scoped communities', async () => {
  await setup();
  expect((await getStaffFlags({scope: scoped})).open).toBe(1);
  expect((await getStaffFlags({scope: undefined})).open).toBe(2);
  const { flags } = await getStaffFlags({scope: scoped, query: 'MISSING'});
  expect(flags).toHaveLength(1);
  expect(flags[0]).toMatchObject({ name: 'Discovery', url: 'https://arts.example/new' });
  expect(await getStaffFlags({scope: scoped, query: 'Boulder'})).toMatchObject({open:0, closed:0, flags:[]});
  const id = flags[0].id;
  expect(await updateFlagStatus(id, 'RESOLVED', 'admin')).toMatchObject({status: 'RESOLVED'});
  expect(await updateFlagStatus(id, 'DISMISSED', 'second')).toBeUndefined();
  expect((await getStaffFlags({scope: scoped})).open).toBe(0);
  expect(await getStaffFlags({scope: scoped, closed:true})).toMatchObject({open:0, closed:1, flags:[{id, status:'RESOLVED'}]});
  expect(await updateFlagStatus(id, 'OPEN', 'admin')).toMatchObject({status:'OPEN'});
});
