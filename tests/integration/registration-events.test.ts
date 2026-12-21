/**
 * Registration dates and reminders (roadmap C–D) against a throwaway
 * Postgres: replayed openings, delivery safeguards, staff writes, the
 * package-H helper and one sender per opening. Fake clock, fake mail.
 */
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getPool } from '@/lib/db';
import { renderRegistrationReminder } from '@/lib/notifications/registration-reminder-email';
import { readRollout } from '@/lib/rollout';
import type { EventInput } from '@/lib/registration-events';
import {
  applyReviewedRegistrationDate,
  EventConflict,
  EventInvalid,
  legacyRecipientsToSkip,
  registrationTimelineFor,
  ReminderRefused,
  saveEvent,
  setEventStatus,
  setReminder,
  type TimelineCamp,
} from '@/lib/registration-events-repository';
import { runRegistrationReminders, type ReminderPayload } from '@/lib/registration-reminders';

const on = readRollout('T', { T: 'on' });
const off = readRollout('T', {});
const pilot = readRollout('T', { T: 'staff', T_ACCOUNTS: 'parent' });
const db = () => getTestPool();
let calls: { payload: ReminderPayload; key: string }[] = [];
let failNext = 0;
const send = async (payload: ReminderPayload, key: string) => {
  calls.push({ payload, key });
  if (failNext > 0) { failNext--; throw new Error('Simulated timeout after acceptance'); }
};
/** One run at a Denver 7 AM (14:00 UTC), like the daily job. */
const run = (day: string, opts: { minutes?: number; reminders?: typeof on; events?: typeof on } = {}) =>
  runRegistrationReminders({
    now: new Date(`${day}T14:${String(opts.minutes ?? 0).padStart(2, '0')}:00Z`), send,
    reminders: opts.reminders ?? on, events: opts.events ?? on,
  });
const sentEvents = () => calls.map((c) => c.payload.items.map((i) => i.eventId));
const by = 'staff@campfit.test';
const input = (over: Partial<EventInput> = {}): EventInput => ({
  season: 2027, kind: 'OPENING', audience: '', localDate: '2027-02-04', localTime: '10:00', timeZone: 'America/Denver',
  allSessions: true, sessionIds: [], sourceUrl: 'https://museum.example/camp', officialUrl: null, ...over,
});
const publish = async (campId: string, over: Partial<EventInput> = {}) =>
  (await saveEvent(campId, input(over), { publish: true, checked: true, by, today: '2026-12-20' })).id;
const remind = (userId: string, event: string, leads = ['WEEK', 'DAY']) =>
  db().query(`INSERT INTO "RegistrationReminder"("userId", event, lead) SELECT $1, $2, unnest($3::text[])`, [userId, event, leads]);
const ledger = async () => (await db().query(
  `SELECT event, "userId", lead, revision, status, reason FROM "RegistrationDelivery" ORDER BY "createdAt", event, "userId", lead`)).rows;

beforeAll(async () => { await assertTestDatabase(); });
beforeEach(async () => {
  calls = [];
  failNext = 0;
  await db().query(`
    TRUNCATE "Camp", "Provider", "User" CASCADE;
    INSERT INTO "User" (id, email, name) VALUES ('parent','parent@campfit.test','Parent'), ('other','other@campfit.test','Other');
    INSERT INTO "Camp"(id, slug, name, "communitySlug", "campType", category, description, city, "websiteUrl", "registrationOpenDate", "registrationStatus") VALUES
      ('museum','museum','Museum Camp','denver','SUMMER_DAY','ARTS','Studio','Denver','https://museum.example','2027-02-04','COMING_SOON'),
      ('paint','paint','Paint Camp','denver','SUMMER_DAY','ARTS','Studio','Denver','https://paint.example',NULL,'UNKNOWN');
    INSERT INTO "CampSchedule"(id, "campId", label, "startDate", "endDate") VALUES
      ('wk1','museum','Week 1','2027-06-07','2027-06-11'), ('wk2','museum','Week 2','2027-06-14','2027-06-18'),
      ('p1','paint','Week 1','2027-06-07','2027-06-11');
    INSERT INTO "SavedCamp"(id, "userId", "campId", "notifyEmail") VALUES
      ('s1','parent','museum',true), ('s2','parent','paint',true), ('s3','other','museum',true);
  `);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await db().query('TRUNCATE "Camp", "Provider", "User" CASCADE');
  await closeTestPool();
});

describe('replays', () => {
  it('sends membership openings on Feb 1, 2 and 4 once per lead, to those who asked', async () => {
    const premier = await publish('museum', { audience: 'Premier members', localDate: '2027-02-01' });
    const members = await publish('museum', { audience: 'Members', localDate: '2027-02-02' });
    const general = await publish('museum');
    await remind('parent', premier);
    await remind('parent', members);
    for (const day of ['2027-01-25', '2027-01-25', '2027-01-26', '2027-01-28', '2027-01-31', '2027-02-01', '2027-02-03', '2027-02-04'])
      await run(day);
    // The general opening's week reminder rides on the saved camp's email consent; its day reminder needs a request.
    const got = calls.map((c) => `${c.payload.to} ${c.payload.items.map((i) => i.eventId).join(',')}`);
    expect(got.slice(0, 2)).toEqual([`parent@campfit.test ${premier}`, `parent@campfit.test ${members}`]);
    expect(got.slice(2, 4).sort()).toEqual([`other@campfit.test ${general}`, `parent@campfit.test ${general}`]);
    expect(got.slice(4)).toEqual([`parent@campfit.test ${premier}`, `parent@campfit.test ${members}`]);
    expect(new Set(calls.map((c) => c.key)).size).toBe(calls.length);
  });

  it('groups Austin resident and nonresident times into one email in Central time', async () => {
    const residents = await publish('paint', { audience: 'Residents', localDate: '2027-01-12', localTime: '09:00', timeZone: 'America/Chicago' });
    const others = await publish('paint', { audience: 'Nonresidents', localDate: '2027-01-12', localTime: '12:00', timeZone: 'America/Chicago' });
    await remind('parent', residents);
    await remind('parent', others);
    await run('2027-01-11');
    expect(calls).toHaveLength(1);
    expect(calls[0].payload.items.map((i) => [i.audience, i.startsAt])).toEqual([
      ['Residents', '2027-01-12T15:00:00.000Z'], ['Nonresidents', '2027-01-12T18:00:00.000Z'],
    ]);
    const text = renderRegistrationReminder(calls[0].payload).text;
    expect(text).toContain('9:00 AM CST');
    expect(text).toContain('12:00 PM CST');
  });

  it('reminds of a lottery closing date as a date only', async () => {
    const lottery = await publish('paint', { kind: 'LOTTERY_APPLICATION', localDate: '2027-03-01', localTime: null });
    await remind('parent', lottery);
    await run('2027-02-28');
    expect(calls[0].payload.items[0]).toMatchObject({ kind: 'LOTTERY_APPLICATION', localTime: null, startsAt: null });
    expect(renderRegistrationReminder(calls[0].payload).text).toContain('Mon, Mar 1, 2027\n');
  });
});

describe('delivery safeguards', () => {
  it('sends once across overlapping runs', async () => {
    const e = await publish('museum', { audience: 'Members' });
    await remind('parent', e);
    await Promise.all([run('2027-02-03'), run('2027-02-03'), run('2027-02-03')]);
    expect(calls).toHaveLength(1);
  });

  it('retries a timeout after acceptance with the same key and payload, then never again', async () => {
    const e = await publish('museum', { audience: 'Members' });
    await remind('parent', e);
    failNext = 1;
    expect(await run('2027-02-03')).toMatchObject({ failed: 1, sent: 0 });
    expect(await run('2027-02-03', { minutes: 30 })).toMatchObject({ sent: 1 });
    await run('2027-02-03', { minutes: 59 });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
    expect((await ledger()).map((r) => r.status)).toEqual(['SENT']);
  });

  it('sends one labelled correction for a time corrected on the same day, and nothing for a copy edit', async () => {
    const saved = await saveEvent('museum', input({ audience: 'Members' }), { publish: true, checked: true, by, today: '2026-12-20' });
    await remind('parent', saved.id);
    await run('2027-02-03');
    const moved = await saveEvent('museum', input({ audience: 'Members', localTime: '11:00' }),
      { publish: true, checked: true, by, id: saved.id, version: saved.version, today: '2026-12-20' });
    expect(moved.revision).toBe(2);
    await run('2027-02-03', { minutes: 30 });
    await run('2027-02-03', { minutes: 45 });
    const copy = await saveEvent('museum', input({ audience: 'Members', localTime: '11:00', officialUrl: 'https://museum.example/register' }),
      { publish: true, checked: true, by, id: moved.id, version: moved.version, today: '2026-12-20' });
    expect(copy.revision).toBe(2);
    await run('2027-02-04', { minutes: 0 });
    expect(calls.map((c) => c.payload.items[0].correction)).toEqual([false, true]);
    expect(calls[1].payload.items[0].startsAt).toBe('2027-02-04T18:00:00.000Z');
    expect(renderRegistrationReminder(calls[1].payload).subject).toMatch(/^Correction/);
  });

  it('honours revoked consent, an unsaved camp and the global email switch', async () => {
    const e = await publish('museum', { audience: 'Members' });
    await remind('parent', e);
    await db().query(`DELETE FROM "RegistrationReminder" WHERE "userId"='parent'`);
    await run('2027-02-03');
    await remind('parent', e);
    await db().query(`DELETE FROM "SavedCamp" WHERE id='s1'`);
    await run('2027-02-03', { minutes: 20 });
    await db().query(`INSERT INTO "SavedCamp"(id, "userId", "campId", "notifyEmail") VALUES ('s1','parent','museum',true); UPDATE "User" SET "notifyEmail"=false`);
    await run('2027-02-03', { minutes: 40 });
    expect(calls).toHaveLength(0);
  });

  it('never resends a failed grouped email after one of its dates is withdrawn', async () => {
    const museum = await publish('museum', { audience: 'Members' });
    const paint = await publish('paint', { audience: 'Members' });
    await remind('parent', museum);
    await remind('parent', paint);
    failNext = 1;
    await run('2027-02-03');
    expect(sentEvents()[0].sort()).toEqual([museum, paint].sort());
    const [row] = (await db().query(`SELECT version FROM "RegistrationEvent" WHERE id=$1`, [museum])).rows;
    await setEventStatus('museum', { id: museum, version: row.version, to: 'WITHDRAWN', by });
    await run('2027-02-03', { minutes: 35 });
    expect(calls).toHaveLength(1);
    const rows = await ledger();
    expect(rows.find((r) => r.event === museum)).toMatchObject({ status: 'CANCELLED' });
    expect(rows.find((r) => r.event === paint)).toMatchObject({ status: 'CANCELLED', reason: 'uncertain' });
  });

  it('sends nothing for an event that rolled into a past season', async () => {
    const e = await publish('museum', { kind: 'CLOSING', localDate: '2027-09-10', localTime: null });
    await remind('parent', e);
    await run('2027-09-09');
    expect(calls).toHaveLength(0);
  });

  it('sends nothing outside the selected group, under either switch', async () => {
    const e = await publish('museum', { audience: 'Members' });
    await remind('parent', e);
    await remind('other', e);
    await run('2027-02-03', { reminders: pilot });
    expect(calls.map((c) => c.payload.to)).toEqual(['parent@campfit.test']);
    await db().query(`DELETE FROM "RegistrationDelivery"; DELETE FROM "RegistrationDeliveryBatch"`);
    calls = [];
    await run('2027-02-03', { minutes: 30, events: readRollout('T', { T: 'staff', T_ACCOUNTS: 'someone-else' }) });
    expect(calls).toHaveLength(0);
    expect(await run('2027-02-03', { events: off })).toBeNull();
  });

  it('keeps a disputed date visible as unconfirmed and sends no timed reminder', async () => {
    const saved = await saveEvent('museum', input({ audience: 'Members' }), { publish: true, checked: true, by, today: '2026-12-20' });
    await remind('parent', saved.id);
    await setEventStatus('museum', { id: saved.id, version: saved.version, to: 'DISPUTED', by });
    await run('2027-02-03');
    expect(calls).toHaveLength(0);
    const camp = await timelineCamp('museum');
    const list = await registrationTimelineFor([camp], { staff: false, userId: 'parent' }, { rollout: on, reminders: on, now: new Date('2027-01-20T12:00:00Z') });
    expect(list.museum.find((e) => e.id === saved.id)).toMatchObject({ confirmed: false, remind: undefined });
  });
});

async function timelineCamp(id: string): Promise<TimelineCamp> {
  const { rows } = await getPool().query(
    `SELECT id, "communitySlug", "campType", "campTypes", "registrationSeason", "registrationOpenDate"::text AS "registrationOpenDate",
       "registrationOpenTime", "registrationCloseDate"::text AS "registrationCloseDate" FROM "Camp" WHERE id=$1`, [id]);
  const sessions = (await getPool().query(`SELECT id, label FROM "CampSchedule" WHERE "campId"=$1 AND "archivedAt" IS NULL`, [id])).rows;
  return { ...rows[0], campTypes: rows[0].campTypes ?? [], schedules: sessions };
}

describe('one sender per opening', () => {
  it('leaves the legacy email with everyone the new sender does not own', async () => {
    const camp = { id: 'museum', communitySlug: 'denver', registrationOpenDate: '2027-02-04' };
    expect(await legacyRecipientsToSkip(camp, ['parent', 'other'], { reminders: pilot, events: on })).toEqual(new Set());
    await publish('museum');
    expect(await legacyRecipientsToSkip(camp, ['parent', 'other'], { reminders: pilot, events: on })).toEqual(new Set(['parent']));
    expect(await legacyRecipientsToSkip(camp, ['parent', 'other'], { reminders: pilot, events: readRollout('T', { T: 'staff', T_ACCOUNTS: 'x' }) })).toEqual(new Set());
    expect(await legacyRecipientsToSkip(camp, ['parent', 'other'], { reminders: off, events: off })).toEqual(new Set());
  });

  it('keeps a priority-group opening from taking over the general legacy email', async () => {
    const camp = { id: 'museum', communitySlug: 'denver', registrationOpenDate: '2027-02-04' };
    await publish('museum', { audience: 'Members' });
    await publish('museum', { allSessions: false, sessionIds: ['wk1'], localDate: '2027-01-30' });
    expect(await legacyRecipientsToSkip(camp, ['parent'], { reminders: on, events: on })).toEqual(new Set());
  });

  it('records a week reminder the legacy job already sent as skipped, and remembers new sends after a rollback', async () => {
    const general = await publish('museum');
    await db().query(`INSERT INTO "Notification"(id, "userId", "campId", type, channel, title, body, "scheduledFor", status)
      VALUES ('legacy-1','parent','museum','REGISTRATION_OPENS','EMAIL','Museum Camp','Registration opens 2027-02-04', now(), 'SENT')`);
    await run('2027-01-28');
    expect(calls.map((c) => c.payload.to)).toEqual(['other@campfit.test']);
    expect((await ledger()).map((r) => [r.userId, r.status, r.reason])).toEqual([['other', 'SENT', null], ['parent', 'SKIPPED', 'legacy']]);
    // Rolled back: the legacy job must not repeat what the new sender sent.
    const camp = { id: 'museum', communitySlug: 'denver', registrationOpenDate: '2027-02-04' };
    expect(await legacyRecipientsToSkip(camp, ['parent', 'other'], { reminders: off, events: off })).toEqual(new Set(['other']));
    expect(general).toBeTruthy();
  });
});

describe('staff writes', () => {
  it('refuses to publish a daylight-saving gap but keeps it as a draft for review', async () => {
    await expect(saveEvent('museum', input({ localDate: '2027-03-14', localTime: '02:30' }), { publish: true, checked: true, by }))
      .rejects.toBeInstanceOf(EventInvalid);
    const draft = await saveEvent('museum', input({ localDate: '2027-03-14', localTime: '02:30' }), { publish: false, by });
    expect(draft).toMatchObject({ status: 'DRAFT', reviewNote: 'time-nonexistent', startsAt: null });
  });

  it('hides a session-scoped event when its session is archived, never broadening it', async () => {
    const e = await publish('museum', { allSessions: false, sessionIds: ['wk1'], audience: 'Members' });
    await db().query(`UPDATE "CampSchedule" SET "archivedAt"=now() WHERE id='wk1'`);
    const list = await registrationTimelineFor([await timelineCamp('museum')], { staff: false, userId: null }, { rollout: on, now: new Date('2027-01-20T12:00:00Z') });
    expect(list.museum.map((x) => x.id)).not.toContain(e);
    await expect(db().query(`INSERT INTO "RegistrationEventSession"(event, session) VALUES ($1, 'p1')`, [e])).rejects.toThrow(/camp/);
  });

  it('starts a new revision only for schedule changes on a shown event', async () => {
    const draft = await saveEvent('museum', input(), { publish: false, by });
    const edited = await saveEvent('museum', input({ localDate: '2027-02-05' }), { publish: false, by, id: draft.id, version: draft.version });
    expect(edited.revision).toBe(1);
    const shown = await saveEvent('museum', input({ localDate: '2027-02-05' }), { publish: true, checked: true, by, id: edited.id, version: edited.version });
    const moved = await saveEvent('museum', input({ localDate: '2027-02-06' }), { publish: true, checked: true, by, id: shown.id, version: shown.version });
    expect(moved.revision).toBe(2);
    await expect(saveEvent('museum', input(), { publish: true, checked: true, by, id: shown.id, version: shown.version })).rejects.toBeInstanceOf(EventConflict);
    await expect(saveEvent('museum', input(), { publish: false, by, id: moved.id, version: moved.version })).rejects.toBeInstanceOf(EventInvalid);
  });
});

describe('package H helper', () => {
  async function inTx<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await getPool().connect();
    try { await client.query('BEGIN'); const r = await work(client); await client.query('COMMIT'); return r; }
    catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
  }
  const reviewed = { campId: 'museum', sessionId: 'wk2', season: 2027, kind: 'CLOSING' as const, localDate: '2027-05-24',
    sourceUrl: 'https://museum.example/camp', reviewedBy: by, reviewedOn: '2026-12-20' };

  it('creates, keeps and revises one session’s date, and flags a differing camp-wide date', async () => {
    const campWide = await publish('museum', { kind: 'CLOSING', localDate: '2027-05-31', localTime: null });
    const first = await inTx((c) => applyReviewedRegistrationDate(c, reviewed));
    expect(first).toMatchObject({ outcome: 'created', revision: 1, conflicts: [campWide] });
    expect(await inTx((c) => applyReviewedRegistrationDate(c, reviewed))).toMatchObject({ outcome: 'unchanged', eventId: first.eventId, revision: 1, conflicts: [] });
    expect(await inTx((c) => applyReviewedRegistrationDate(c, { ...reviewed, localDate: '2027-05-25' }))).toMatchObject({ outcome: 'updated', revision: 2 });
    const queued = await inTx((c) => applyReviewedRegistrationDate(c, { ...reviewed, localDate: '2027-03-14', localTime: '02:30' }));
    expect(queued).toMatchObject({ outcome: 'queued', reason: 'time-nonexistent', eventId: first.eventId });
    const [row] = (await db().query(`SELECT status, "localDate"::text AS d, "reviewNote" FROM "RegistrationEvent" WHERE id=$1`, [first.eventId])).rows;
    expect(row).toEqual({ status: 'PUBLISHED', d: '2027-05-25', reviewNote: 'time-nonexistent' });
    const [wide] = (await db().query(`SELECT "reviewNote", status FROM "RegistrationEvent" WHERE id=$1`, [campWide])).rows;
    expect(wide).toEqual({ reviewNote: 'conflict', status: 'PUBLISHED' });
  });

  it('refuses another camp’s session and leaves the caller to roll back', async () => {
    await expect(inTx((c) => applyReviewedRegistrationDate(c, { ...reviewed, sessionId: 'p1' }))).rejects.toBeInstanceOf(EventConflict);
    expect((await db().query(`SELECT count(*)::int AS n FROM "RegistrationEvent"`)).rows[0].n).toBe(0);
  });
});

describe('family reminder requests', () => {
  it('needs both switches, a saved camp with email on and a confirmed date', async () => {
    const e = await publish('museum', { audience: 'Members' });
    vi.stubEnv('CAMPFIT_REGISTRATION_EVENTS', 'on');
    vi.stubEnv('CAMPFIT_REGISTRATION_REMINDERS', 'staff');
    vi.stubEnv('CAMPFIT_REGISTRATION_REMINDERS_ACCOUNTS', 'parent');
    try {
      await expect(setReminder({ staff: false, userId: 'other' }, e, true)).rejects.toBeInstanceOf(ReminderRefused);
      await db().query(`UPDATE "SavedCamp" SET "notifyEmail"=false WHERE id='s1'`);
      await expect(setReminder({ staff: false, userId: 'parent' }, e, true)).rejects.toThrow(/email/);
      await db().query(`UPDATE "SavedCamp" SET "notifyEmail"=true WHERE id='s1'`);
      expect(await setReminder({ staff: false, userId: 'parent' }, e, true)).toBe(true);
      expect((await db().query(`SELECT lead FROM "RegistrationReminder" ORDER BY lead`)).rows.map((r) => r.lead)).toEqual(['DAY', 'WEEK']);
      expect(await setReminder({ staff: false, userId: 'parent' }, e, false)).toBe(false);
      expect((await db().query(`SELECT count(*)::int AS n FROM "RegistrationReminder"`)).rows[0].n).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

it('protects every new table with row-level security', async () => {
  const { rows } = await db().query(`SELECT relname FROM pg_class WHERE relname = ANY($1::text[]) AND relrowsecurity ORDER BY relname`,
    [['RegistrationEvent', 'RegistrationEventSession', 'RegistrationEventLog', 'RegistrationReminder', 'RegistrationDeliveryBatch', 'RegistrationDelivery']]);
  expect(rows).toHaveLength(6);
});
