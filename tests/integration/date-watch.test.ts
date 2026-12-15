import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { refreshPlan, dateBatch } from '@/lib/admin/refresh-plan';
import { recordDateCheck, updateDateWatch, WatchConflict } from '@/lib/admin/date-watch';
import { summerYear } from '@/lib/types';

const root = 'https://camp.example/summer',
  booking = 'https://www.hisawyer.com/river/camps';
const day = new Date().getFullYear() + 1 + '-01-19';
const season = summerYear(new Date());
const pages = () =>
  [root, booking].map((url, i) => ({
    url,
    hash: String(i).repeat(64),
    ref: 'capture' + i,
    at: new Date(Date.now() - 1000).toISOString(),
    dates: [season + '-06-01/' + season + '-06-05'],
  }));
const current = async () => (await refreshPlan(undefined, getTestPool(), 'test'))[0];
const act = async (action: string, value: string | null, areas?: string[]) =>
  updateDateWatch({ id: 'test', token: (await current()).watch.token, action, value }, 'staff', areas);
const query = (sql: string) => getTestPool().query(sql);
async function proposal(key: string) {
  await query(`INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence","extractionModel",priority)
    VALUES ('test','${root}','{"${key}":{"new":"Change"}}',0.95,'test',1)`);
}
beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await query(`INSERT INTO "Provider"(id,slug,name) VALUES ('watch','watch','River');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",address,"providerId")
    VALUES ('test','river','River','denver','SUMMER_DAY','NATURE','${root}','1 Main','watch')`);
});
afterEach(async () => {
  await query('TRUNCATE "Camp", "Provider", "SurfaceClaimDefinition" CASCADE');
});

it('observes alongside a description review without replacing it or advancing the full crawl', async () => {
  await proposal('description');
  const row = await current();
  expect(row.due).toBe(false);
  expect(dateBatch([row], 5)).toHaveLength(1);
  expect(await recordDateCheck(row, pages())).toBe(0);
  expect(await current()).toMatchObject({
    pending: true,
    completed: null,
    watch: { due: false, outcome: 'check' },
  });
  expect((await query('SELECT status FROM "CampChangeProposal"')).rows).toEqual([{ status: 'PENDING' }]);
});
it.each(['schedules', 'name', 'city', 'websiteUrl', 'sessionHours'])(
  'blocks %s overlap even during a read',
  async (key) => {
    const row = await current();
    await proposal(key);
    expect((await current()).watch.due).toBe(false);
    await expect(recordDateCheck(row, pages())).rejects.toThrow(WatchConflict);
  },
);
it('binds reminders to the source, area and revision, including stale tab protection', async () => {
  const token = (await current()).watch.token;
  await expect(act('revisit', day, ['boulder'])).rejects.toThrow(WatchConflict);
  await expect(act('revisit', '2029-02-30')).rejects.toThrow(WatchConflict);
  await act('revisit', day, ['denver']);
  expect((await current()).watch.revisit?.toISOString()).toBe(day + 'T19:00:00.000Z');
  expect((await current()).watch.due).toBe(false);
  await expect(
    updateDateWatch({ id: 'test', action: 'revisit', value: null, token }, 'admin'),
  ).rejects.toThrow(WatchConflict);
  await query(`UPDATE "Camp" SET "websiteUrl"='https://example.org/'`);
  expect((await current()).watch.revisit).toBeNull();
});
async function authorize() {
  await expect(act('booking', booking)).rejects.toThrow(WatchConflict);
  expect(await recordDateCheck(await current(), pages())).toBe(0);
  await expect(act('booking', booking, ['denver'])).rejects.toThrow(WatchConflict);
  await act('booking', booking);
  await query(`UPDATE "DateWatch" SET happened=now()-interval '10 days' WHERE kind='check'`);
}
it('adds only after explicit pairing, preserves proposed provenance and rolls back atomically', async () => {
  await authorize();
  expect(await recordDateCheck(await current(), pages())).toBe(1);
  expect(await current()).toMatchObject({ dates: true, watch: { outcome: 'publish' } });
  expect((await query('SELECT status FROM "SurfaceVerificationEvent"')).rows).toEqual([
    { status: 'proposed' },
  ]);
  expect((await query('SELECT "dataConfidence" FROM "Camp"')).rows[0].dataConfidence).toBe('PLACEHOLDER');
  await expect(act('undo', null, ['denver'])).rejects.toThrow(WatchConflict);
  await act('undo', null);
  expect(await current()).toMatchObject({ dates: false, watch: { outcome: 'undo', booking: null } });
  expect((await query('SELECT kind FROM "DateWatch" ORDER BY id')).rows.map((r) => r.kind)).toEqual([
    'check',
    'policy',
    'publish',
    'undo',
    'policy',
  ]);
});
it('will not undo a later edit', async () => {
  await authorize();
  await recordDateCheck(await current(), pages());
  await query(`UPDATE "CampSchedule" SET label='Staff corrected'`);
  await expect(act('undo', null)).rejects.toThrow(WatchConflict);
  expect((await current()).dates).toBe(true);
});
it('never publishes alongside pending work', async () => {
  await authorize();
  await proposal('description');
  expect(await recordDateCheck(await current(), pages())).toBe(0);
});
it('protects a session saved by a family', async () => {
  await authorize();
  await recordDateCheck(await current(), pages());
  try {
    await query(`INSERT INTO "User"(id,email) VALUES ('family-watch','family-watch@example.org');
      INSERT INTO "SavedCamp"(id,"userId","campId") VALUES ('choice','family-watch','test');
      INSERT INTO "SavedSession"(save,session) SELECT 'choice',id FROM "CampSchedule" WHERE "campId"='test'`);
    await expect(act('undo', null)).rejects.toThrow(WatchConflict);
    expect((await current()).dates).toBe(true);
  } finally {
    await query(`DELETE FROM "User" WHERE id='family-watch'`);
  }
});

it('prioritizes an announced recheck once, then returns to its normal interval', async () => {
  await act('revisit', day, ['denver']);
  await query(`UPDATE "DateWatch" SET revisit=now()-interval '1 hour' WHERE kind='policy'`);
  const row = await current();
  expect(dateBatch([row], 1)[0].watch.announced).toBe(true);
  await recordDateCheck(row, pages());
  expect((await current()).watch).toMatchObject({ announced: false, revisit: null, due: false });
});
