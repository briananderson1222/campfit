/**
 * Session availability (roadmap L–M) against a real throwaway Postgres:
 * migration 065's protections, the switches, locked-down source binding,
 * append-only observations, the current-state projection, watches, and
 * duplicate-safe, rechecked delivery with a fake mailer. Synthetic camps,
 * sessions, accounts and feeds only; nothing is fetched or emailed.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { requireAdminAccessMock, currentUser } = vi.hoisted(() => ({
  requireAdminAccessMock: vi.fn(),
  currentUser: { value: null as null | { id: string; email: string } },
}));
vi.mock('@/lib/admin/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin/access')>()),
  requireAdminAccess: requireAdminAccessMock,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser.value } }) } }),
}));

import { POST as adminPOST } from '@/app/api/admin/availability/route';
import { POST as watchPOST } from '@/app/api/availability/watches/route';
import { GET as cronGET } from '@/app/api/cron/session-availability/route';
import { POST as unsubscribePOST } from '@/app/api/availability/unsubscribe/route';
import { reopenedAlertText } from '@/lib/notifications/session-reopened';
import { availabilitySwitches, type SourceRow } from '@/lib/session-availability';
import {
  AvailabilityInvalid,
  bindExternal,
  fetchDueFeeds,
  importExport,
  listWatches,
  mixedAvailabilityFor,
  processAlerts,
  quarantineQueue,
  retireBinding,
  saveSource,
  sessionAvailabilityFor,
  setSourceState,
  setWatch,
  shadowMetrics,
  staffCheck,
  stopWatchByToken,
  type ReopenedAlert,
  type SourceInput,
} from '@/lib/session-availability-repository';

const db = (sql: string, params: unknown[] = []) => getTestPool().query(sql, params);
const NOW = new Date('2027-03-01T17:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const OFF = availabilitySwitches({});
const ON = availabilitySwitches({ CAMPFIT_AVAILABILITY: 'on', CAMPFIT_AVAILABILITY_INGEST: 'on', CAMPFIT_AVAILABILITY_ALERTS: 'on' });
const LIVE = availabilitySwitches({ CAMPFIT_AVAILABILITY: 'on', CAMPFIT_AVAILABILITY_INGEST: 'on', CAMPFIT_AVAILABILITY_ALERTS: 'on', CAMPFIT_AVAILABILITY_ALERTS_SEND: 'live' });
const parentA = { staff: false, userId: 'parent-a' };
const parentB = { staff: false, userId: 'parent-b' };
const by = 'admin@campfit.test';

const TABLES = ['AvailabilitySource', 'AvailabilitySourceCamp', 'AvailabilityBinding', 'AvailabilityRun', 'AvailabilityObservation',
  'AvailabilityReopening', 'SessionAvailability', 'SessionWatch', 'SessionAlertDelivery'];

const sourceInput = (patch: Partial<SourceInput> = {}): SourceInput => ({
  name: 'Synthetic operator', kind: 'EXPORT', authoritative: true, feedUrl: null, refreshMinutes: null, ttlMinutes: 720,
  statusMap: { open: 'OPEN', 'sold out': 'FULL', waitlist: 'WAITLIST', closed: 'CLOSED' }, timeZone: 'America/Denver',
  permissionRef: 'Private review folder, synthetic', contact: 'Synthetic operations lead', camps: ['a'], ...patch,
});
const row = (externalId: string, rawStatus: string, observedAt: Date, startDate: string | null = null, endDate: string | null = null): SourceRow =>
  ({ externalId, rawStatus, observedAt: observedAt.toISOString(), startDate, endDate });
let seq = 0;
const load = (source: string, rows: SourceRow[], now = NOW, switches = ON) => importExport(source, rows, {
  by, confirmed: true, evidence: 'Synthetic export ' + ++seq, expiresOn: '2027-12-31', text: 'synthetic-' + seq, now, switches,
});

/** One fetch of a feed source at `now`, whatever its schedule (a fake fetch; nothing leaves the machine). */
async function feed(source: string, rows: SourceRow[], now = NOW) {
  await db(`UPDATE "AvailabilitySource" SET "nextFetchAt"=NULL WHERE id=$1`, [source]);
  const body = JSON.stringify({ generatedAt: now.toISOString(), sessions: rows.map((r) => ({
    id: r.externalId, status: r.rawStatus, observedAt: r.observedAt, startDate: r.startDate, endDate: r.endDate })) });
  return fetchDueFeeds({ now, switches: ON, fetch: async () => new Response(body, { status: 200 }) });
}

/** A sub-daily feed bound to session s3 with a 15-day test history, then live. */
async function activeSource(patch: Partial<SourceInput> = {}) {
  const id = await saveSource(sourceInput({ kind: 'FEED', feedUrl: 'https://feed.example/sessions.json', refreshMinutes: 60, ...patch }), by, undefined, ON);
  await bindExternal(id, 'X-3', 's3', by);
  await feed(id, [row('X-3', 'closed', later(-15 * 1440))], later(-15 * 1440));
  const { rows } = await db('SELECT version FROM "AvailabilitySource" WHERE id=$1', [id]);
  await setSourceState(id, 'ACTIVE', rows[0].version, NOW);
  return id;
}

/** full → (watch) → open on s3, returning the source. */
async function reopenS3(watchers: Array<typeof parentA> = [parentA]) {
  const id = await activeSource();
  await feed(id, [row('X-3', 'sold out', later(-60))], later(-60));
  for (const w of watchers) await setWatch(w, 's3', 'watch', { switches: ON, now: later(-50) });
  await feed(id, [row('X-3', 'open', later(-30))], later(-30));
  return id;
}

const mailer = () => {
  const sent: ReopenedAlert[] = [];
  const fn = vi.fn(async (alert: ReopenedAlert) => { sent.push(alert); });
  return { fn, sent };
};

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await db(`INSERT INTO "User"(id,email,"notifyEmail") VALUES ('parent-a','a@campfit.test',true),('parent-b','b@campfit.test',true)`);
  await db(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl","applicationUrl",city,"directoryStatus","registrationStatus") VALUES
    ('a','synthetic-a','Synthetic A','denver','SUMMER_DAY','ARTS','https://camp.example/','https://camp.example/register','Denver','PUBLISHED','OPEN'),
    ('b','synthetic-b','Synthetic B','boulder','SUMMER_DAY','ARTS','https://other.example/',null,'Boulder','PUBLISHED','OPEN')`);
  await db(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate") VALUES
    ('s1','a','Morning','2027-06-08','2027-06-12'), ('s2','a','Afternoon','2027-06-08','2027-06-12'),
    ('s3','a','Week 2','2027-06-15','2027-06-19'), ('s4','a','Week 3','2027-06-22','2027-06-26'),
    ('s5','a','Week 4','2027-06-29','2027-07-03'), ('s6','a','Week 5','2027-07-06','2027-07-10'),
    ('sb','b','Week 2','2027-06-15','2027-06-19')`);
  requireAdminAccessMock.mockReset();
  currentUser.value = null;
});
afterEach(async () => {
  await db('TRUNCATE "Camp", "User", "AvailabilitySource" CASCADE');
  vi.unstubAllEnvs();
});

describe('migration 065', () => {
  it('enables row-level security on every table and grants nothing to other roles', async () => {
    const { rows } = await db(`SELECT relname FROM pg_class WHERE relname = ANY($1::text[]) AND relrowsecurity`, [TABLES]);
    expect(rows.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
    await db(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='availability_probe') THEN CREATE ROLE availability_probe; END IF; END $$`);
    const priv = await db(`SELECT t FROM unnest($1::text[]) t WHERE has_table_privilege('availability_probe', format('%I', t), 'SELECT,INSERT,UPDATE,DELETE')`, [TABLES]);
    expect(priv.rows).toEqual([]);
  });

  it('keeps observations and reopenings append-only, except for cascades', async () => {
    const id = await reopenS3();
    await expect(db(`UPDATE "AvailabilityObservation" SET status='FULL'`)).rejects.toThrow(/append-only/);
    await expect(db(`DELETE FROM "AvailabilityObservation"`)).rejects.toThrow(/append-only/);
    await expect(db(`UPDATE "AvailabilityReopening" SET watchers=9`)).rejects.toThrow(/append-only/);
    await db(`DELETE FROM "AvailabilitySource" WHERE id=$1`, [id]);
    expect((await db('SELECT count(*)::int n FROM "AvailabilityObservation"')).rows[0].n).toBe(0);
  });

  it('leaves legacy booking, camp status and opening reminders untouched', async () => {
    await reopenS3();
    expect((await db(`SELECT count(*)::int n FROM "SessionBooking"`)).rows[0].n).toBe(0);
    expect((await db(`SELECT "registrationStatus" FROM "Camp" WHERE id='a'`)).rows[0].registrationStatus).toBe('OPEN');
    expect((await db(`SELECT count(*)::int n FROM "Notification"`)).rows[0].n).toBe(0);
  });
});

describe('switches', () => {
  it('reads, imports and delivers nothing while off, even before the migration', async () => {
    const id = await reopenS3();
    expect(await sessionAvailabilityFor({ id: 'a', communitySlug: 'denver' }, ['s3'], parentA, { switches: OFF, now: NOW })).toBeNull();
    await expect(load(id, [row('X-3', 'open', NOW)], NOW, OFF)).rejects.toThrow(AvailabilityInvalid);
    const m = mailer();
    expect(await processAlerts({ mailer: m.fn, now: NOW, switches: availabilitySwitches({ CAMPFIT_AVAILABILITY_INGEST: 'on', CAMPFIT_AVAILABILITY_ALERTS_SEND: 'live' }) }))
      .toEqual({ created: 0, sent: 0, shadow: 0, suppressed: 0, failed: 0 });
    expect(await fetchDueFeeds({ now: NOW, switches: OFF, fetch: vi.fn() })).toEqual({ fetched: 0, failed: 0 });
    await db('ALTER TABLE "SessionAvailability" RENAME TO "SessionAvailabilityAway"');
    try {
      expect(await sessionAvailabilityFor({ id: 'a', communitySlug: 'denver' }, ['s3'], parentA, { switches: OFF, now: NOW })).toBeNull();
      // Switched on before the migration: the page loses the status, not the page.
      expect(await sessionAvailabilityFor({ id: 'a', communitySlug: 'denver' }, ['s3'], parentA, { switches: ON, now: NOW })).toBeNull();
    } finally {
      await db('ALTER TABLE "SessionAvailabilityAway" RENAME TO "SessionAvailability"');
    }
  });

  it('closes the routes while their switches are off', async () => {
    vi.stubEnv('CAMPFIT_AVAILABILITY_INGEST', '');
    vi.stubEnv('CAMPFIT_AVAILABILITY_ALERTS', '');
    const json = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });
    expect((await adminPOST(new Request('http://x/api/admin/availability', json({ action: 'create' })))).status).toBe(404);
    expect((await watchPOST(new Request('http://x/api/availability/watches', json({ session: 's3', action: 'watch' })))).status).toBe(404);
    vi.stubEnv('CAMPFIT_AVAILABILITY_CRON_SECRET', 'x'.repeat(32));
    expect((await cronGET(new Request('http://x/api/cron/session-availability', { headers: { authorization: 'Bearer ' + 'x'.repeat(32) } }))).status).toBe(404);
  });

  it('shows staff a preview and families nothing in staff mode', async () => {
    await reopenS3();
    const staffMode = availabilitySwitches({ CAMPFIT_AVAILABILITY: 'staff', CAMPFIT_AVAILABILITY_ALERTS: 'staff', CAMPFIT_AVAILABILITY_ALERTS_ACCOUNTS: 'parent-b' });
    const camp = { id: 'a', communitySlug: 'denver' };
    expect(await sessionAvailabilityFor(camp, ['s3'], parentA, { switches: staffMode, now: NOW })).toBeNull();
    const staff = await sessionAvailabilityFor(camp, ['s3'], { staff: true, userId: 'staff' }, { switches: staffMode, now: NOW });
    expect(staff).toMatchObject({ preview: true, views: { s3: { kind: 'open' } } });
    await expect(setWatch(parentA, 's3', 'watch', { switches: staffMode, now: NOW })).rejects.toThrow(AvailabilityInvalid);
  });
});

describe('locked-down source binding and matching', () => {
  it('applies rows only for IDs staff bound to sessions on listings the source may describe', async () => {
    const id = await saveSource(sourceInput(), by, undefined, ON);
    const { counts } = await load(id, [
      row('X-3', 'sold out', NOW, '2027-06-15', '2027-06-19'), // one same-dated session: still not bound by dates
      row('X-1', 'open', NOW, '2027-06-08', '2027-06-12'), // s1 and s2 share dates
      row('X-0', 'open', NOW),
    ]);
    expect(counts).toMatchObject({ rows: 3, applied: 0, unmatched: 3 });
    expect((await db(`SELECT count(*)::int n FROM "AvailabilityBinding"`)).rows[0].n).toBe(0);
    // Listing b has a session with the same dates, never bindable by this source.
    await expect(bindExternal(id, 'X-B', 'sb', by)).rejects.toThrow(AvailabilityInvalid);
    const queue = await quarantineQueue();
    expect(queue.map((q) => [q.externalId, q.reason]).sort()).toEqual([['X-0', 'NO_BINDING'], ['X-1', 'NO_BINDING'], ['X-3', 'NO_BINDING']]);
    // Suggestions are same-dated sessions on bound listings only.
    expect(queue.find((q) => q.externalId === 'X-1')?.candidates.map((c) => c.id)).toEqual(['s1', 's2']);
    expect(queue.find((q) => q.externalId === 'X-3')?.candidates.map((c) => c.id)).toEqual(['s3']);
    await bindExternal(id, 'X-1', 's2', by);
    expect((await load(id, [row('X-1', 'open', later(5))])).counts.applied).toBe(1);
    expect((await quarantineQueue()).map((q) => q.externalId).sort()).toEqual(['X-0', 'X-3']);
    // A retired ID is quarantined, not silently unmatched.
    const binding = (await db(`SELECT id FROM "AvailabilityBinding" WHERE "externalId"='X-1'`)).rows[0].id;
    await retireBinding(Number(binding));
    expect((await load(id, [row('X-1', 'open', later(6))], later(6))).counts.quarantined).toBe(1);
    expect((await quarantineQueue()).find((q) => q.externalId === 'X-1')?.reason).toBe('ID_RETIRED');
  });

  it('quarantines a reused ID, a changed session and a listing the source no longer describes', async () => {
    const id = await saveSource(sourceInput({ camps: ['a', 'b'] }), by, undefined, ON);
    await bindExternal(id, 'X-3', 's3', by);
    await load(id, [row('X-3', 'sold out', NOW, '2027-06-15', '2027-06-19')]);
    expect((await load(id, [row('X-3', 'open', later(1), '2027-07-06', '2027-07-10')], later(1))).counts.quarantined).toBe(1);
    await db(`UPDATE "CampSchedule" SET "endDate"='2027-06-18' WHERE id='s3'`);
    // The changed session lost its current state.
    expect((await db(`SELECT count(*)::int n FROM "SessionAvailability"`)).rows[0].n).toBe(0);
    expect((await load(id, [row('X-3', 'open', later(2))], later(2))).counts.quarantined).toBe(1);
    const reasons = (await db(`SELECT reason FROM "AvailabilityObservation" WHERE outcome='QUARANTINED' ORDER BY id`)).rows.map((r) => r.reason);
    expect(reasons).toEqual(['ID_REUSED', 'SESSION_CHANGED']);
    // After staff rebind, an initial open cannot reopen anything.
    await bindExternal(id, 'X-3', 's3', by);
    const after = await load(id, [row('X-3', 'open', later(3))], later(3));
    expect(after.counts).toMatchObject({ applied: 1, reopenings: 0 });
    // Unbinding listing b retires its bindings.
    await bindExternal(id, 'X-B', 'sb', by);
    const v = (await db(`SELECT version FROM "AvailabilitySource" WHERE id=$1`, [id])).rows[0].version;
    await saveSource(sourceInput({ camps: ['a'] }), by, { id, version: v }, ON);
    expect((await db(`SELECT state FROM "AvailabilityBinding" WHERE session='sb'`)).rows[0].state).toBe('RETIRED');
  });

  it('records duplicates once, ignores out-of-order and expired rows, and shows “check provider” once stale', async () => {
    const id = await saveSource(sourceInput({ ttlMinutes: 60 }), by, undefined, ON);
    await bindExternal(id, 'X-3', 's3', by);
    const first = [row('X-3', 'sold out', NOW, '2027-06-15', '2027-06-19')];
    await load(id, first);
    expect((await load(id, first)).counts).toMatchObject({ duplicate: 1, applied: 0 });
    expect((await load(id, [row('X-3', 'open', later(-10))])).counts.outOfOrder).toBe(1);
    expect((await load(id, [row('X-3', 'open', later(-120))], NOW)).counts.stale).toBe(1);
    const camp = { id: 'a', communitySlug: 'denver' };
    const staff = { staff: true, userId: 'staff' };
    expect((await sessionAvailabilityFor(camp, ['s3', 's4'], staff, { switches: ON, now: later(5) }))?.views)
      .toEqual({ s3: { kind: 'full', observedAt: NOW.toISOString(), checkEvery: null, alertable: false, test: true } });
    expect((await sessionAvailabilityFor(camp, ['s3'], staff, { switches: ON, now: later(61) }))?.views.s3.kind).toBe('check');
  });

  it('pausing a source hides its states and refuses imports', async () => {
    const id = await saveSource(sourceInput(), by, undefined, ON);
    await bindExternal(id, 'X-3', 's3', by);
    await load(id, [row('X-3', 'sold out', NOW, '2027-06-15', '2027-06-19')]);
    const staff = { staff: true, userId: 'staff' };
    expect(await sessionAvailabilityFor({ id: 'a', communitySlug: 'denver' }, ['s3'], staff, { switches: ON, now: NOW })).not.toBeNull();
    await setSourceState(id, 'PAUSED', 1, NOW);
    expect(await sessionAvailabilityFor({ id: 'a', communitySlug: 'denver' }, ['s3'], staff, { switches: ON, now: NOW })).toBeNull();
    await expect(load(id, [row('X-3', 'open', later(1))])).rejects.toThrow(/paused/);
  });

  it('keeps a test source from families until it goes live: a feed after two weeks, an export after a reviewed import', async () => {
    const camp = { id: 'a', communitySlug: 'denver' };
    const exp = await saveSource(sourceInput(), by, undefined, ON);
    await expect(setSourceState(exp, 'ACTIVE', 1, NOW)).rejects.toThrow(/Import and review/);
    await bindExternal(exp, 'X-3', 's3', by);
    await load(exp, [row('X-3', 'sold out', NOW)]);
    expect(await sessionAvailabilityFor(camp, ['s3'], parentA, { switches: ON, now: later(1) })).toBeNull();
    await setSourceState(exp, 'ACTIVE', 1, later(1));
    expect((await sessionAvailabilityFor(camp, ['s3'], parentA, { switches: ON, now: later(2) }))?.views.s3)
      .toMatchObject({ kind: 'full', test: false, alertable: false });

    const fd = await saveSource(sourceInput({ kind: 'FEED', feedUrl: 'https://feed.example/a.json', refreshMinutes: 60 }), by, undefined, ON);
    await bindExternal(fd, 'F-4', 's4', by);
    await feed(fd, [row('F-4', 'open', NOW)]);
    await expect(setSourceState(fd, 'ACTIVE', 1, later(60))).rejects.toThrow(/14 days/);
    expect((await sessionAvailabilityFor(camp, ['s4'], parentA, { switches: ON, now: later(2) }))).toBeNull();
    await setSourceState(fd, 'ACTIVE', 1, later(15 * 1440));
    // Feeds are read from their address only; exports only by import.
    await expect(load(fd, [row('F-4', 'open', later(3))], later(3))).rejects.toThrow(/operator-export/);
  });

  it('marks listings with mixed fresh states for cards, in one query, only while fully on', async () => {
    const id = await saveSource(sourceInput(), by, undefined, ON);
    await bindExternal(id, 'X-3', 's3', by);
    await bindExternal(id, 'X-4', 's4', by);
    await load(id, [row('X-3', 'sold out', NOW), row('X-4', 'open', NOW)]);
    const camps = [{ id: 'a', communitySlug: 'denver' }, { id: 'b', communitySlug: 'boulder' }];
    // Still in test: never on a public card.
    expect(await mixedAvailabilityFor(camps, { switches: ON, now: later(1) })).toEqual(new Set());
    await setSourceState(id, 'ACTIVE', 1, later(1));
    expect(await mixedAvailabilityFor(camps, { switches: ON, now: later(2) })).toEqual(new Set(['a']));
    const staffDisplay = availabilitySwitches({ CAMPFIT_AVAILABILITY: 'staff' });
    expect(await mixedAvailabilityFor(camps, { switches: staffDisplay, now: later(2) })).toEqual(new Set());
    const otherScope = availabilitySwitches({ CAMPFIT_AVAILABILITY: 'on', CAMPFIT_AVAILABILITY_COMMUNITIES: 'boulder' });
    expect(await mixedAvailabilityFor(camps, { switches: otherScope, now: later(2) })).toEqual(new Set());
    // Expired readings are not a mix.
    expect(await mixedAvailabilityFor(camps, { switches: ON, now: later(800) })).toEqual(new Set());
  });
});

describe('watches', () => {
  it('starts, pauses, resumes and stops a watch, and stops by email token', async () => {
    await reopenS3([]);
    expect(await setWatch(parentA, 's3', 'watch', { switches: ON, now: NOW })).toBe('ACTIVE');
    expect(await setWatch(parentA, 's3', 'pause', { switches: ON, now: NOW })).toBe('PAUSED');
    expect((await listWatches('parent-a', NOW)).map((w) => [w.session, w.state])).toEqual([['s3', 'PAUSED']]);
    expect(await setWatch(parentA, 's3', 'resume', { switches: ON, now: NOW })).toBe('ACTIVE');
    const { token } = (await db(`SELECT token FROM "SessionWatch" WHERE "userId"='parent-a'`)).rows[0];
    expect(await stopWatchByToken('not-a-token')).toBe(false);
    const res = await unsubscribePOST(new Request('http://x/api/availability/unsubscribe?token=' + token, {
      method: 'POST', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
    }));
    expect(res.status).toBe(200);
    expect(await listWatches('parent-a', NOW)).toEqual([]);
  });

  it('offers watches only on tracked, public, future sessions', async () => {
    await reopenS3([]);
    await expect(setWatch(parentA, 's4', 'watch', { switches: ON, now: NOW })).rejects.toThrow(/not available/);
    await expect(setWatch(parentA, 's3', 'watch', { switches: ON, now: new Date('2027-06-16T00:00:00Z') })).rejects.toThrow(/started/);
    await db(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='a'`);
    await expect(setWatch(parentA, 's3', 'watch', { switches: ON, now: NOW })).rejects.toThrow(/not available/);
  });

  it('offers watches only on sub-daily live feeds, never on exports or daily feeds', async () => {
    const exp = await saveSource(sourceInput(), by, undefined, ON);
    await bindExternal(exp, 'X-4', 's4', by);
    await load(exp, [row('X-4', 'sold out', NOW)]);
    await setSourceState(exp, 'ACTIVE', 1, NOW);
    await expect(setWatch(parentA, 's4', 'watch', { switches: ON, now: NOW })).rejects.toThrow(/not available/);
    const daily = await activeSource({ refreshMinutes: 1440 });
    await expect(setWatch(parentA, 's3', 'watch', { switches: ON, now: NOW })).rejects.toThrow(/not available/);
    const view = await sessionAvailabilityFor({ id: 'a', communitySlug: 'denver' }, ['s3', 's4'], parentA, { switches: ON, now: NOW });
    expect([view?.views.s3.alertable, view?.views.s4.alertable]).toEqual([false, false]);
    // Even a watch made earlier never turns a daily feed's reopening into email.
    await db(`INSERT INTO "SessionWatch"(id,"userId",session,season,token,"expiresAt","changedAt") VALUES ('w-old','parent-a','s3',2027,repeat('a',48),'2027-06-15','2027-01-01')`);
    await feed(daily, [row('X-3', 'sold out', later(-60))], later(-60));
    await feed(daily, [row('X-3', 'open', later(-30))], later(-30));
    expect((await db(`SELECT count(*)::int n FROM "AvailabilityReopening"`)).rows[0].n).toBe(1);
    expect(await processAlerts({ mailer: mailer().fn, now: NOW, switches: LIVE })).toMatchObject({ created: 0, sent: 0 });
  });

  it('expires a watch at local midnight in the source’s time zone', async () => {
    await activeSource({ timeZone: 'America/Chicago' });
    await setWatch(parentA, 's3', 'watch', { switches: ON, now: NOW });
    const { rows } = await db(`SELECT "expiresAt" FROM "SessionWatch" WHERE "userId"='parent-a'`);
    expect(new Date(rows[0].expiresAt).toISOString()).toBe('2027-06-15T05:00:00.000Z');
  });

  it('serves the watch route to signed-in families from CampFit pages only', async () => {
    await reopenS3([]);
    vi.stubEnv('CAMPFIT_AVAILABILITY', 'on');
    vi.stubEnv('CAMPFIT_AVAILABILITY_ALERTS', 'on');
    const post = (headers: Record<string, string>) => watchPOST(new Request('http://x/api/availability/watches', {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ session: 's3', action: 'watch' }),
    }));
    expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({ 'sec-fetch-site': 'same-origin' })).status).toBe(401);
    currentUser.value = { id: 'parent-a', email: 'a@campfit.test' };
    const ok = await post({ 'sec-fetch-site': 'same-origin' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ state: 'ACTIVE' });
  });
});

describe('delivery', () => {
  it('records a projected email in shadow and sends nothing', async () => {
    await reopenS3();
    const reopening = (await db(`SELECT watchers FROM "AvailabilityReopening"`)).rows;
    expect(reopening).toEqual([{ watchers: 1 }]);
    const m = mailer();
    expect(await processAlerts({ mailer: m.fn, now: NOW, switches: ON })).toMatchObject({ created: 1, shadow: 1, sent: 0 });
    expect(m.fn).not.toHaveBeenCalled();
    expect(await shadowMetrics(14, NOW)).toMatchObject({ reopenings: 1, projectedEmails: 1, shadowDeliveries: 1, sent: 0 });
  });

  it('sends one email per watch and reopening, even with overlapping runs', async () => {
    await reopenS3([parentA, parentB]);
    const m = mailer();
    const [x, y] = await Promise.all([
      processAlerts({ mailer: m.fn, now: NOW, switches: LIVE }),
      processAlerts({ mailer: m.fn, now: NOW, switches: LIVE }),
    ]);
    expect(x.sent + y.sent).toBe(2);
    expect(await processAlerts({ mailer: m.fn, now: later(5), switches: LIVE })).toMatchObject({ created: 0, sent: 0 });
    expect(m.sent.map((s) => s.to).sort()).toEqual(['a@campfit.test', 'b@campfit.test']);
    expect(new Set(m.sent.map((s) => s.idempotencyKey)).size).toBe(2);
    const text = reopenedAlertText(m.sent[0]);
    expect(text.text).toContain('The provider showed this session open at 9:30 AM Mountain Time on March 1. Check availability and register with the provider.');
    expect(text.text).toContain('Provider: https://camp.example/register');
    expect(text.text).toContain('/api/availability/unsubscribe?token=');
    expect(text.text).not.toMatch(/guarantee|reserved for you/i);
  });

  it('retries a failed send with the same idempotency key, up to the cap', async () => {
    await reopenS3();
    const fail = vi.fn(async () => { throw new Error('timeout after acceptance'); });
    expect(await processAlerts({ mailer: fail, now: NOW, switches: LIVE })).toMatchObject({ failed: 1 });
    expect(await processAlerts({ mailer: fail, now: later(1), switches: LIVE })).toMatchObject({ failed: 1 });
    const m = mailer();
    expect(await processAlerts({ mailer: m.fn, now: later(2), switches: LIVE })).toMatchObject({ sent: 1 });
    expect(fail.mock.calls.map((c) => (c as unknown as [ReopenedAlert])[0].idempotencyKey)).toEqual([m.sent[0].idempotencyKey, m.sent[0].idempotencyKey]);
    expect(await processAlerts({ mailer: m.fn, now: later(3), switches: LIVE })).toMatchObject({ sent: 0 });
  });

  it('suppresses after consent is withdrawn during a retry', async () => {
    await reopenS3();
    await processAlerts({ mailer: vi.fn(async () => { throw new Error('down'); }), now: NOW, switches: LIVE });
    await db(`UPDATE "User" SET "notifyEmail"=false WHERE id='parent-a'`);
    const m = mailer();
    expect(await processAlerts({ mailer: m.fn, now: later(1), switches: LIVE })).toMatchObject({ suppressed: 1, sent: 0 });
    expect((await db(`SELECT status, reason FROM "SessionAlertDelivery"`)).rows).toEqual([{ status: 'SUPPRESSED', reason: 'NO_CONSENT' }]);
  });

  it('sends nothing when the session is full again, rebound or changed before the email', async () => {
    const id = await reopenS3();
    await processAlerts({ mailer: mailer().fn, now: NOW, switches: ON }); // shadow rows exist; none pending
    await feed(id, [row('X-3', 'sold out', later(1))], later(1));
    const m = mailer();
    expect(await processAlerts({ mailer: m.fn, now: later(2), switches: LIVE })).toMatchObject({ created: 0, sent: 0 });

    // A pending delivery, then the binding is replaced: the old event is never mailed.
    await feed(id, [row('X-3', 'open', later(3))], later(3));
    const created = await processAlerts({ mailer: vi.fn(async () => { throw new Error('down'); }), now: later(4), switches: LIVE });
    expect(created).toMatchObject({ created: 1, failed: 1 });
    await bindExternal(id, 'X-3-NEW', 's3', by);
    expect(await processAlerts({ mailer: m.fn, now: later(5), switches: LIVE })).toMatchObject({ sent: 0, suppressed: 1 });
    expect(m.fn).not.toHaveBeenCalled();
  });

  it('never mails a reopening to a watch resumed or restarted after it was detected', async () => {
    await reopenS3([parentA, parentB]);
    await setWatch(parentA, 's3', 'pause', { switches: ON, now: later(-20) });
    await setWatch(parentA, 's3', 'resume', { switches: ON, now: later(-10) });
    await setWatch(parentB, 's3', 'stop', { switches: ON, now: later(-20) });
    await setWatch(parentB, 's3', 'watch', { switches: ON, now: later(-10) });
    const m = mailer();
    expect(await processAlerts({ mailer: m.fn, now: NOW, switches: LIVE })).toMatchObject({ created: 0, sent: 0 });
  });

  it('keeps concurrent workers within the per-session cooldown and the daily cap per family', async () => {
    const id = await activeSource();
    const sessions = [['X-3', 's3', '2027-06-15'], ['X-4', 's4', '2027-06-22'], ['X-5', 's5', '2027-06-29'], ['X-6', 's6', '2027-07-06']] as const;
    for (const [ext, s] of sessions.slice(1)) await bindExternal(id, ext, s, by);
    await feed(id, sessions.map(([ext]) => row(ext, 'sold out', later(-60))), later(-60));
    for (const [, s] of sessions) await setWatch(parentA, s, 'watch', { switches: ON, now: later(-50) });
    await feed(id, sessions.map(([ext]) => row(ext, 'open', later(-30))), later(-30));
    expect((await db(`SELECT count(*)::int n FROM "AvailabilityReopening"`)).rows[0].n).toBe(4);
    const m = mailer();
    await Promise.all([1, 2, 3].map(() => processAlerts({ mailer: m.fn, now: NOW, switches: LIVE })));
    await processAlerts({ mailer: m.fn, now: later(20), switches: LIVE });
    expect(m.fn).toHaveBeenCalledTimes(3);
    expect((await db(`SELECT reason FROM "SessionAlertDelivery" WHERE status='SUPPRESSED'`)).rows).toEqual([{ reason: 'DAILY_CAP' }]);
  });

  it('skips safely when the family is deleted mid-run', async () => {
    await reopenS3([parentA, parentB]);
    const sent: string[] = [];
    const deleting = vi.fn(async (alert: ReopenedAlert) => {
      sent.push(alert.to);
      await db(`DELETE FROM "User" WHERE email <> $1`, [alert.to]);
    });
    const result = await processAlerts({ mailer: deleting, now: NOW, switches: LIVE });
    expect(sent).toHaveLength(1);
    expect(result).toMatchObject({ sent: 1, failed: 0 });
  });

  it('needs two consistent reads from a weaker source, and a staff check can be the second', async () => {
    const id = await activeSource({ authoritative: false });
    await feed(id, [row('X-3', 'sold out', later(-60))], later(-60));
    await setWatch(parentA, 's3', 'watch', { switches: ON, now: later(-50) });
    await feed(id, [row('X-3', 'open', later(-30))], later(-30));
    expect((await db(`SELECT count(*)::int n FROM "AvailabilityReopening"`)).rows[0].n).toBe(0);
    expect((await staffCheck('s3', 'OPEN', 'https://camp.example/register', by, later(-20), ON)).counts.reopenings).toBe(1);
    expect(await processAlerts({ mailer: mailer().fn, now: NOW, switches: LIVE })).toMatchObject({ sent: 1 });
    expect((await shadowMetrics(14, NOW)).corrections).toBe(1);
  });
});

describe('authorized feeds', () => {
  const feedBody = (status: string, at: Date) => JSON.stringify({ generatedAt: at.toISOString(), sessions: [{ id: 'X-3', status, startDate: '2027-06-15', endDate: '2027-06-19' }] });
  const feedSource = () => saveSource(sourceInput({ kind: 'FEED', feedUrl: 'https://feed.example/sessions.json', refreshMinutes: 60 }), by, undefined, ON);

  it('fetches each due feed once within its permitted rate and only with ingestion on', async () => {
    await feedSource();
    const fetch = vi.fn(async () => new Response(feedBody('sold out', NOW), { status: 200, headers: { 'content-type': 'application/json' } }));
    const staffIngest = availabilitySwitches({ CAMPFIT_AVAILABILITY_INGEST: 'staff' });
    expect(await fetchDueFeeds({ now: NOW, fetch, switches: staffIngest })).toEqual({ fetched: 0, failed: 0 });
    const runs = await Promise.all([fetchDueFeeds({ now: NOW, fetch, switches: ON }), fetchDueFeeds({ now: NOW, fetch, switches: ON })]);
    expect(runs.reduce((n, r) => n + r.fetched, 0)).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]).toEqual(['https://feed.example/sessions.json', expect.objectContaining({ redirect: 'manual' })]);
    expect(await fetchDueFeeds({ now: later(30), fetch, switches: ON })).toEqual({ fetched: 0, failed: 0 });
    expect((await fetchDueFeeds({ now: later(61), fetch, switches: ON })).fetched).toBe(1);
  });

  it('treats a failed fetch or a missing row as inconclusive and backs off', async () => {
    const id = await feedSource();
    await bindExternal(id, 'X-3', 's3', by);
    await fetchDueFeeds({ now: NOW, switches: ON, fetch: vi.fn(async () => new Response(feedBody('sold out', NOW))) });
    const failing = vi.fn(async () => new Response('nope', { status: 503 }));
    expect(await fetchDueFeeds({ now: later(61), fetch: failing, switches: ON })).toEqual({ fetched: 0, failed: 1 });
    const src = (await db(`SELECT failures, "nextFetchAt" FROM "AvailabilitySource" WHERE id=$1`, [id])).rows[0];
    expect(src.failures).toBe(1);
    expect(new Date(src.nextFetchAt).getTime()).toBe(later(61 + 120).getTime());
    const empty = vi.fn(async () => new Response(JSON.stringify({ generatedAt: later(200).toISOString(), sessions: [] })));
    expect((await fetchDueFeeds({ now: later(200), fetch: empty, switches: ON })).fetched).toBe(1);
    expect((await db(`SELECT status FROM "SessionAvailability" WHERE session='s3'`)).rows).toEqual([{ status: 'FULL' }]);
    expect((await db(`SELECT count(*)::int n FROM "AvailabilityObservation"`)).rows[0].n).toBe(1);
  });
});

describe('admin route', () => {
  const post = (body: unknown) => adminPOST(new Request('http://x/api/admin/availability', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));

  it('lets only admins create a source with written permission, and import an export', async () => {
    vi.stubEnv('CAMPFIT_AVAILABILITY_INGEST', 'staff');
    requireAdminAccessMock.mockResolvedValue({ access: { userId: 'mod', email: 'mod@campfit.test', isAdmin: false, isModerator: true, communities: ['denver'] } });
    expect((await post({ action: 'create' })).status).toBe(403);
    requireAdminAccessMock.mockResolvedValue({ access: { userId: 'admin', email: by, isAdmin: true, isModerator: false, communities: [] } });
    const body = { action: 'create', name: 'Synthetic', kind: 'EXPORT', ttlMinutes: 720, statusMap: 'open = OPEN\nsold out = FULL',
      permissionRef: 'Private folder', contact: 'Synthetic lead', camps: 'a' };
    expect((await post(body)).status).toBe(400);
    const created = await post({ ...body, permission: true });
    expect(created.status).toBe(200);
    const { id } = await created.json();
    expect((await post({ action: 'bind', id, externalId: 'X-3', session: 's3' })).status).toBe(200);
    const imported = await post({ action: 'import', id, text: 'id,status,start_date,end_date\nX-3,sold out,2027-06-15,2027-06-19',
      evidence: 'Private folder', expiresOn: '2099-01-01', confirmed: true });
    expect(imported.status).toBe(200);
    expect((await imported.json()).counts).toMatchObject({ applied: 1 });
    expect((await post({ ...body, permission: true, camps: 'missing-camp' })).status).toBe(400);
  });
});
