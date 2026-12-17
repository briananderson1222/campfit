import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { syncHolidaySessions } from '@/lib/admin/holiday-sync';
import { getAllCamps, getCampBySlug } from '@/lib/camp-repository';
import { publicDateChecks } from '@/lib/session-date-checks';

const url = 'https://camp.example/breaks';
const source = { url, hash: 'a'.repeat(64), at: new Date(Date.now() - 1000).toISOString() };
const half = (key: string, start: string, bookable: boolean, morning = false) => ({
  key,
  start,
  end: start,
  from: morning ? '09:00' : '13:00',
  to: morning ? '12:00' : '16:00',
  bookable,
});
const feed = [
  half('Break · Morning', '2099-03-29', false, true),
  half('Break · Afternoon', '2099-03-29', true),
  half('Break · Afternoon', '2000-01-03', true),
];
const query = (sql: string) => getTestPool().query(sql);
const listing = async () => (await getCampBySlug('breaks', true))!;

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",city,"directoryStatus")
    VALUES ('breaks','breaks','Break Camp','denver','SCHOOL_BREAK','SPORTS','${url}','Denver','PUBLISHED');
    INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime")
    VALUES ('pm','breaks','Break · Afternoon','2099-03-29','2099-03-29','13:00','16:00')`);
});
afterEach(async () => {
  await query('TRUNCATE "Camp", "SurfaceClaimDefinition" CASCADE');
});

it('adds the calendar’s upcoming half days, records what can be booked and keeps unoffered days off search', async () => {
  const before = await listing();
  expect(await syncHolidaySessions(getTestPool(), before, feed, source)).toEqual({ added: 1 });
  const after = await listing();
  expect(after.schedules.map((s) => [s.label, s.startDate, s.booking?.bookable])).toEqual([
    ['Break · Afternoon', '2099-03-29', true],
    ['Break · Morning', '2099-03-29', false],
  ]);
  // The day already past is never added.
  expect((await query(`SELECT count(*)::int n FROM "CampSchedule" WHERE "campId"='breaks'`)).rows[0].n).toBe(2);
  // Search and calendars plan only around sessions the calendar offers.
  expect((await getCampBySlug('breaks'))!.schedules.map((s) => s.label)).toEqual(['Break · Afternoon']);
  expect((await getAllCamps('denver'))[0].schedules).toHaveLength(1);
  // The added session carries an unconfirmed AI date check, not a verification.
  const added = after.schedules.find((s) => s.label === 'Break · Morning')!;
  expect((await publicDateChecks([after])).has(added.id)).toBe(true);
  expect(after.dataConfidence).not.toBe('VERIFIED');
  // A second read adds nothing and updates the status.
  const again = feed.map((row) => ({ ...row, bookable: true }));
  expect(await syncHolidaySessions(getTestPool(), after, again, source)).toEqual({ added: 0 });
  expect((await listing()).schedules.every((s) => s.booking?.bookable)).toBe(true);
});

it('does nothing when the listing changed, has a pending review or is staff verified', async () => {
  const before = await listing();
  await query(`UPDATE "CampSchedule" SET label='Break · PM' WHERE id='pm'`);
  expect(await syncHolidaySessions(getTestPool(), before, feed, source)).toBeNull();
  await query(`UPDATE "CampSchedule" SET label='Break · Afternoon' WHERE id='pm';
    INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence","extractionModel",priority)
    VALUES ('breaks','${url}','{"description":{"new":"Change"}}',0.95,'test',1)`);
  expect(await syncHolidaySessions(getTestPool(), before, feed, source)).toBeNull();
  await query(`DELETE FROM "CampChangeProposal"; UPDATE "Camp" SET "dataConfidence"='VERIFIED', "lastVerifiedAt"=now()`);
  expect(await syncHolidaySessions(getTestPool(), before, feed, source)).toBeNull();
  expect((await query(`SELECT count(*)::int n FROM "CampSchedule"`)).rows[0].n).toBe(1);
  expect((await query(`SELECT count(*)::int n FROM "SessionBooking"`)).rows[0].n).toBe(0);
});

it('retires the booking status when the session it describes is edited', async () => {
  await syncHolidaySessions(getTestPool(), await listing(), feed, source);
  await query(`UPDATE "CampSchedule" SET "startTime"='14:00' WHERE id='pm'`);
  expect((await listing()).schedules.find((s) => s.id === 'pm')?.booking).toBeUndefined();
});
