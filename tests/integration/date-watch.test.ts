import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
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
  vi.useRealTimers();
  await query('TRUNCATE "Camp", "Provider", "SurfaceClaimDefinition" CASCADE');
});

it('invalidates in-flight date checks when the provider switches to browser-only loading', async () => {
  const before = await current();
  await query(`UPDATE "Provider" SET "requiresRender"=true WHERE id='watch'`);
  const after = await current();
  expect(after.watch.requiresRender).toBe(true);
  await expect(recordDateCheck(before, pages())).rejects.toThrow(WatchConflict);
  const retry = { ...after, watch: { ...after.watch, retry: true } };
  expect(dateBatch([retry], 1, true)).toHaveLength(0);
  expect(dateBatch([retry], 1)).toHaveLength(1);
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

it('retries transient primary failures twice, resets on success and never overrides a release', async () => {
  const fail = async () => recordDateCheck(await current(), [{ url: root, error: 'network' }]);
  const age = async (minutes: number) =>
    getTestPool().query(
      `UPDATE "DateWatch" SET happened=happened-$1*interval '1 minute' WHERE kind='check'`,
      [minutes],
    );
  await fail();
  expect((await current()).watch).toMatchObject({ retry: true, due: false });
  expect(dateBatch([await current()], 5, true)).toHaveLength(0);
  await age(16);
  expect(dateBatch([await current()], 5, true)).toHaveLength(1);
  expect((await current()).watch.due).toBe(true);
  await act('revisit', day, ['denver']);
  expect((await current()).watch).toMatchObject({ retry: false, due: false });
  await act('revisit', null, ['denver']);
  await fail();
  await age(16);
  expect((await current()).watch).toMatchObject({ retry: true, due: false });
  await age(1440);
  await fail();
  await age(1500);
  expect((await current()).watch).toMatchObject({ retry: false, due: false });
  await age(11000);
  expect(dateBatch([await current()], 5, true)).toHaveLength(0);
  await recordDateCheck(await current(), [pages()[0], { url: booking, error: 'timeout' }]);
  expect((await current()).watch.retry).toBe(false);
  await age(11000);
  await fail();
  expect((await current()).watch.retry).toBe(true);
  await age(16);
  await recordDateCheck(await current(), [{ url: root, error: 'restricted' }]);
  expect((await current()).watch.retry).toBe(false);
});

it('keeps a separate page check scoped to this failed read without changing retries, reminders or verification', async () => {
  await expect(act('review', 'no-dates')).rejects.toThrow(WatchConflict);
  await recordDateCheck(await current(), [{ url: root, error: 'temporary' }]);
  const before = (await current()).watch;
  await expect(act('review', 'no-dates', ['boulder'])).rejects.toThrow(WatchConflict);
  await expect(act('review', 'approve')).rejects.toThrow(WatchConflict);
  await act('review', 'no-dates', ['denver']);
  const after = (await current()).watch;
  expect(after.reviewed).toBeInstanceOf(Date);
  expect(after).toMatchObject({
    proof: before.proof,
    checked: before.checked,
    next: before.next,
    retry: true,
    booking: null,
  });
  await expect(
    updateDateWatch({ action: 'review', id: 'test', token: before.token, value: 'undo' }, 'staff'),
  ).rejects.toThrow(WatchConflict);
  await act('revisit', day);
  expect((await current()).watch.reviewed).toBeInstanceOf(Date);
  await act('review', 'undo', ['denver']);
  expect((await current()).watch).toMatchObject({ reviewed: null, announced: true });
  await act('revisit', null);
  await act('review', 'no-dates');
  await query(`UPDATE "DateWatch" SET happened=now()-interval '1 hour' WHERE kind='check'`);
  await recordDateCheck(await current(), [{ url: root, error: 'network' }]);
  expect((await current()).watch.reviewed).toBeNull();
  expect((await query('SELECT * FROM "SurfaceVerificationEvent"')).rows).toHaveLength(0);
});

it('requires a stored successful replacement, admin access and no pending work to change a link', async () => {
  const replacement = {
    ...pages()[0],
    url: 'https://camp.example/camps/dates',
    replacement: 'sitemap' as const,
  };
  const selected = await current();
  await recordDateCheck(selected, [{ url: root, error: 'missing' }, replacement]);
  await expect(act('replace', replacement.url, ['denver'])).rejects.toThrow(WatchConflict);
  await expect(act('replace', 'https://camp.example/fake')).rejects.toThrow(WatchConflict);
  await expect(act('booking', replacement.url)).rejects.toThrow(WatchConflict);
  await proposal('description');
  await expect(act('replace', replacement.url)).rejects.toThrow(WatchConflict);
  await query('DELETE FROM "CampChangeProposal"');
  await act('replace', replacement.url);
  expect(await current()).toMatchObject({ websiteUrl: replacement.url, watch: { due: true, proof: [] } });
  expect(
    (await query('SELECT "oldValue","newValue" FROM "CampChangeLog" WHERE "fieldName"=\'websiteUrl\'')).rows,
  ).toEqual([{ oldValue: JSON.stringify(root), newValue: JSON.stringify(replacement.url) }]);
});

it('keeps observations separate during a schedule review, even if approved calendars agree', async () => {
  await authorize();
  await proposal('schedules');
  const row = await current();
  expect(row.watch).toMatchObject({ due: false, observeOnly: true, observeDue: true });
  expect(dateBatch([row], 1)).toEqual([row]);
  expect(await recordDateCheck(row, pages())).toBe(0);
  const result = await current();
  expect(result.watch.proof.every((p) => p.reviewOnly)).toBe(true);
  expect(result.watch.observeDue).toBe(false);
  expect(result.pending).toBe(true);
  expect(result.dates).toBe(false);
  expect(result.completed).toBeNull();
  expect((await query('SELECT * FROM "SurfaceVerificationEvent"')).rows).toHaveLength(0);
  await query('DELETE FROM "CampChangeProposal"');
  await expect(act('booking', booking)).rejects.toThrow(WatchConflict);
});
it('drops an in-flight observation when the review closes or changes', async () => {
  await proposal('name');
  const before = await current();
  await query(`UPDATE "CampChangeProposal" SET "reviewerNotes"='working'`);
  await expect(recordDateCheck(before, pages())).rejects.toThrow(WatchConflict);
  const during = await current();
  await query('DELETE FROM "CampChangeProposal"');
  await expect(recordDateCheck(during, pages())).rejects.toThrow(WatchConflict);
});

it('rechecks a previously moved program once, preserving the pending review and public age range', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T20:00:00Z'));
  const source = 'https://www.ilmadventures.com/kids-surf-camp-denver-co';
  const target = 'https://www.islandlakeadventures.com/surf-camp';
  await query(`UPDATE "Camp" SET name='Wake Surf Camp (Grommet Surf Camp)',slug='wake-surf-camp-grommet-surf-camp',
    city='Denver',address='Cherry Creek Reservoir/Horsetooth',"websiteUrl"='${source}';
    INSERT INTO "CampAgeGroup" ("campId",label,"minAge","maxAge") VALUES ('test','Ages 8-14',8,14)`);
  await proposal('schedules');
  const moved = { url: source, error: 'redirect', movedHost: new URL(target).hostname };
  await recordDateCheck(await current(), [moved]);
  await query(`UPDATE "DateWatch" SET happened='2026-12-16T19:50:00Z'`);
  expect((await current()).watch.monitorDue).toBe(false);
  await query(`UPDATE "DateWatch" SET happened='2026-12-16T19:40:00Z'`);
  const retry = await current();
  expect(retry.watch).toMatchObject({ monitorDue: true, observeDue: true, listedAges: '8–14' });
  expect(dateBatch([retry], 1, true)).toEqual([]);
  const monitor = {
    ...pages()[0],
    url: target,
    final: target,
    monitor: true,
    providerAges: '6–14',
    scheduleYear: 2026,
  };
  expect(await recordDateCheck(retry, [{ ...moved, moveChecked: true }, monitor])).toBe(0);
  await query(`UPDATE "DateWatch" SET happened='2026-12-16T19:35:00Z'`);
  const result = await current();
  expect(result).toMatchObject({
    pending: true,
    dates: false,
    websiteUrl: source,
    completed: null,
    watch: { monitorDue: false, observeDue: false, listedAges: '8–14' },
  });
  expect(result.watch.proof[1]).toMatchObject({ monitor: true, reviewOnly: true, providerAges: '6–14' });
  await query('DELETE FROM "CampChangeProposal"');
  await expect(act('replace', target)).rejects.toThrow(WatchConflict);
  await expect(act('review', 'no-dates')).rejects.toThrow(WatchConflict);
});
