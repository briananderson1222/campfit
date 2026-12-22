import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { getAdminCampDetail } from '@/lib/admin/camp-repository';
import { missingPickupSessions } from '@/lib/admin/directory-repository';
import { editCareHours } from '@/lib/admin/season-editor';
import { aftercareEnd } from '@/lib/aftercare';
import { getCampBySlug } from '@/lib/camp-repository';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const db = getTestPool();
const clean = () => db.query('TRUNCATE "Camp" CASCADE');
beforeAll(assertTestDatabase);
beforeEach(async () => {
  await clean();
  await db.query(`
    INSERT INTO "Camp" (id,slug,name,"campType",category,"websiteUrl","communitySlug","directoryStatus") VALUES
      ('clay','clay','Clay','SUMMER_DAY','ARTS','https://arts.example/clay','denver','PUBLISHED'),
      ('other','other','Other','SUMMER_DAY','ARTS','https://arts.example/other','denver','PUBLISHED');
    INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate","startTime","endTime") VALUES
      ('w1','clay','Week 1','2027-06-07','2027-06-11','9:00 AM','3:00 PM'),
      ('w2','clay','Week 2','2027-06-14','2027-06-18','9:00 AM','3:00 PM'),
      ('w3','clay','Week 3','2027-06-21','2027-06-25',NULL,NULL),
      ('x1','other','Week 1','2027-06-07','2027-06-11','9:00 AM','3:00 PM')`);
});
afterAll(async () => { try { await assertTestDatabase(); await clean(); } finally { await closeTestPool(); } });

const rows = async () => (await db.query<{ id: string; version: string; earlyDropOff: string | null; latePickup: string | null }>(
  `SELECT id,xmin::text version,"earlyDropOff","latePickup" FROM "CampSchedule" WHERE "campId"='clay' ORDER BY id`)).rows;
const pick = async (...ids: string[]) => (await rows()).filter((r) => ids.includes(r.id)).map(({ id, version }) => ({ id, version }));
const save = (sessions: unknown, earlyDropOff: unknown, latePickup: unknown) => editCareHours('clay', { sessions, earlyDropOff, latePickup }, 'staff');

it('sets care on several sessions, which then answer the public pickup filter', async () => {
  expect((await missingPickupSessions(['denver'], 2027)).get('clay')).toEqual(['w1', 'w2', 'w3']);
  await save(await pick('w1', 'w2', 'w3'), '8:00 am', '5:30 PM');
  expect((await rows()).map((r) => [r.earlyDropOff, r.latePickup])).toEqual(Array(3).fill(['8:00 AM', '5:30 PM']));
  expect((await missingPickupSessions(['denver'], 2027)).has('clay')).toBe(false);
  expect((await getCampBySlug('clay'))!.schedules.map(aftercareEnd)).toEqual(Array(3).fill('5:30 PM'));
  const { rows: log } = await db.query(`SELECT "changedBy" FROM "CampChangeLog" WHERE "campId"='clay' AND "fieldName"='schedules'`);
  expect(log).toHaveLength(3);
  expect(log[0].changedBy).toBe('staff');
});

it('clears care, and leaves sessions that already match untouched', async () => {
  await save(await pick('w1'), '8:00 AM', '5:30 PM');
  const [before] = await rows();
  await save(await pick('w1', 'w2'), '8:00 AM', '5:30 PM');
  expect((await rows())[0].version).toBe(before.version);
  await save(await pick('w1'), '', '');
  expect((await rows()).map((r) => r.latePickup)).toEqual([null, '5:30 PM', null]);
});

it('refuses care inside the camp day, unclear times, stale rows and other camps’ sessions', async () => {
  const one = await pick('w1');
  await expect(save(one, '9:30 AM', null)).rejects.toThrow('before camp starts');
  await expect(save(one, null, '2:00 PM')).rejects.toThrow('after it ends');
  await expect(save(await pick('w3'), '6:00 PM', '5:00 PM')).rejects.toThrow();
  await expect(save(one, null, '5:30')).rejects.toThrow('AM or PM');
  await expect(save([], null, '5:30 PM')).rejects.toThrow('at least one');
  await expect(save([{ id: 'x1', version: '1' }], null, '5:30 PM')).rejects.toThrow('changed');
  // One bad session saves nothing.
  await db.query(`UPDATE "CampSchedule" SET "endTime"='6:00 PM' WHERE id='w2'`);
  await expect(save(await pick('w1', 'w2'), null, '5:30 PM')).rejects.toThrow('after it ends');
  await save(one, null, '5:00 PM');
  await expect(save(one, null, '5:30 PM')).rejects.toThrow('changed');
  expect((await rows()).map((r) => r.latePickup)).toEqual(['5:00 PM', null, null]);
  expect((await getAdminCampDetail('other'))!.schedules[0].latePickup ?? null).toBeNull();
});
