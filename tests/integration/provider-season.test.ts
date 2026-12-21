import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import {
  attestUnchanged,
  decideSeason,
  getSeasonReview,
  loadSeason,
  previewSeason,
  submitSeason,
  type SeasonInput,
} from '@/lib/provider-season-repository';
import { SUMMER_YEAR } from '@/lib/types';
import type { AdminAccess } from '@/lib/admin/access';

const db = () => getTestPool();
const director = { id: 'dir', email: 'dir@zoo.example' };
const staff: AdminAccess = { userId: 'staff', email: 'staff@campfit.test', isAdmin: true, isModerator: false, communities: [] };
const Y = SUMMER_YEAR;
const env = { ...process.env };

beforeAll(async () => {
  await assertTestDatabase();
  process.env.CAMPFIT_PROVIDER_SEASON = 'on';
  delete process.env.CAMPFIT_REGISTRATION_EVENTS;
  delete process.env.CAMPFIT_CARE_QUOTES;
});
afterAll(async () => {
  process.env = env;
  await closeTestPool();
});

// Three approved camps with 10, 8 and 7 summer sessions (25 in all).
beforeEach(async () => {
  await db().query(`
    INSERT INTO "User"(id,email) VALUES ('dir','dir@zoo.example'),('staff','staff@campfit.test'),('rev','rev@campfit.test');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",city,"directoryStatus","registrationStatus") VALUES
      ('a','zoo-a','Zoo Art','denver','SUMMER_DAY','ARTS','https://zoo.example/art','Denver','PUBLISHED','OPEN'),
      ('b','zoo-b','Zoo Bugs','denver','SUMMER_DAY','NATURE','https://zoo.example/bugs','Denver','PUBLISHED','OPEN'),
      ('c','zoo-c','Zoo Cooks','denver','SUMMER_DAY','COOKING','https://zoo.example/cooks','Lakewood','PUBLISHED','OPEN'),
      ('x','other','Other Camp','denver','SUMMER_DAY','ARTS','https://other.example/','Denver','PUBLISHED','OPEN');`);
  for (const [camp, count] of [['a', 10], ['b', 8], ['c', 7], ['x', 2]] as const) {
    for (let i = 1; i <= count; i++) {
      const start = new Date(Date.UTC(Y, 5, 1 + 7 * (i - 1))).toISOString().slice(0, 10);
      await db().query(
        `INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime") VALUES ($1,$2,$3,$4,$4::date+4,'9:00 AM','3:00 PM')`,
        [`${camp}${i}`, camp, `Week ${i}`, start],
      );
    }
  }
  await db().query(`
    INSERT INTO "ListingAccess"(camp,member,email,website,area,reviewer,evidence,approved)
    SELECT id,'dir','dir@zoo.example',"websiteUrl","communitySlug",'rev','https://zoo.example/contact',now()
    FROM "Camp" WHERE id IN ('a','b','c')`);
});
afterEach(async () => {
  await db().query('TRUNCATE "Camp","User" CASCADE');
});

const allSessions = () => [...Array(10)].map((_, i) => 'a' + (i + 1)).concat([...Array(8)].map((_, i) => 'b' + (i + 1)), [...Array(7)].map((_, i) => 'c' + (i + 1)));
const input = (over: Partial<SeasonInput> = {}): SeasonInput => ({
  season: Y, sessions: allSessions(), exceptions: ['a5'], edit: { pickup: { time: '5:30 PM' } }, note: '', ...over,
});
async function previewed(over: Partial<SeasonInput> = {}) {
  const preview = await previewSeason(director, input(over));
  if ('error' in preview) throw new Error(preview.error);
  return {
    preview,
    versions: Object.fromEntries(preview.camps.map((c) => [c.id, c.version])),
    sources: Object.fromEntries(preview.camps.map((c) => [c.id, c.source])),
  };
}

describe('season preview and submission', () => {
  it('previews 25 sessions across three approved camps with one holiday exception, and hides other camps', async () => {
    const { preview } = await previewed({ sessions: [...allSessions(), 'x1'] });
    expect(preview.camps.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(preview.counts).toEqual({ changes: 24, sessions: 24, same: 0, invalid: 0 });
    expect(preview.unavailable).toBe(1);
    expect(preview.camps[0].exceptions).toEqual([{ id: 'a5', label: 'Week 5' }]);
  });

  it('submits only the still-authorized, unchanged camp; a retry adds nothing; nothing public changes', async () => {
    const { versions, sources } = await previewed();
    // During preview: revoke the grant for B and change a session of C.
    await db().query(`UPDATE "ListingAccess" SET closed=now(),email=NULL,"closedBy"='staff' WHERE camp='b'`);
    await db().query(`UPDATE "CampSchedule" SET "endTime"='4:00 PM' WHERE id='c3'`);
    const send = () => submitSeason(director, { ...input(), key: 'key-0000000000000001', versions, sources });
    const first = await send();
    expect(first).toEqual({ receipts: [
      { camp: 'a', name: 'Zoo Art', outcome: 'submitted', changes: 9 },
      { camp: 'b', name: 'Zoo Bugs', outcome: 'rejected', changes: 0 },
      { camp: 'c', name: 'Zoo Cooks', outcome: 'stale', changes: 0 },
    ] });
    expect(await send()).toEqual(first);
    const { rows: reports } = await db().query(`SELECT "campId",status,type,description FROM "CampReport"`);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ campId: 'a', status: 'PENDING', type: 'MISSING_INFO' });
    expect(reports[0].description).toContain('Unchanged: Week 5');
    expect((await db().query(`SELECT count(*)::int AS n FROM "ProviderSeasonChange"`)).rows[0].n).toBe(9);
    expect((await db().query(`SELECT count(*)::int AS n FROM "CampSchedule" WHERE "latePickup" IS NOT NULL`)).rows[0].n).toBe(0);
    // The same key cannot carry different changes.
    expect(await submitSeason(director, { ...input({ note: 'other' }), key: 'key-0000000000000001', versions, sources }))
      .toHaveProperty('error');
  });

  it('keeps the existing pending-report protection and refuses a source on another site', async () => {
    const { versions, sources } = await previewed({ sessions: ['a1'] });
    await db().query(`INSERT INTO "CampReport"("campId",type,description,"listingAccess") SELECT 'a','WRONG_INFO','Earlier update',id FROM "ListingAccess" WHERE camp='a'`);
    const pending = await submitSeason(director, { ...input({ sessions: ['a1'] }), key: 'key-0000000000000002', versions, sources });
    expect(pending).toEqual({ receipts: [{ camp: 'a', name: 'Zoo Art', outcome: 'pending', changes: 0 }] });
    const other = await previewed({ sessions: ['b1'] });
    const offsite = await submitSeason(director, {
      ...input({ sessions: ['b1'] }), key: 'key-0000000000000003', versions: other.versions, sources: { b: 'https://evil.example/' },
    });
    expect(offsite).toEqual({ receipts: [{ camp: 'b', name: 'Zoo Bugs', outcome: 'rejected', changes: 0 }] });
  });

  it('shows nothing with the switch off or for another member', async () => {
    expect(await loadSeason(db(), { id: 'staff', email: 'staff@campfit.test' }, Y)).toEqual([]);
    process.env.CAMPFIT_PROVIDER_SEASON = 'off';
    try {
      expect(await loadSeason(db(), director, Y)).toEqual([]);
    } finally {
      process.env.CAMPFIT_PROVIDER_SEASON = 'on';
    }
  });

  it('records "Confirm unchanged" as a dated attestation, separate from verification', async () => {
    const [camp] = await loadSeason(db(), director, Y, { camps: ['a'] });
    const { preview } = await previewed({ sessions: ['a1'] });
    expect(await attestUnchanged(director, 'a', Y, 'stale-version')).toBe(false);
    expect(await attestUnchanged(director, 'a', Y, preview.camps[0].version)).toBe(true);
    const [after] = await loadSeason(db(), director, Y, { camps: ['a'] });
    expect(camp.status.confirmedOn).toBeNull();
    expect(after.status.confirmedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await db().query(`SELECT "dataConfidence" FROM "Camp" WHERE id='a'`)).rows[0].dataConfidence).not.toBe('VERIFIED');
  });
});

describe('staff decisions', () => {
  async function submitted(edit: SeasonInput['edit'], sessions = ['a1', 'a2']) {
    const { versions, sources } = await previewed({ sessions, exceptions: [], edit });
    const result = await submitSeason(director, { ...input({ sessions, exceptions: [], edit }), key: 'key-' + Math.random().toString(36).slice(2, 18).padEnd(16, '0'), versions, sources });
    if ('error' in result) throw new Error(result.error);
    const { rows: [report] } = await db().query<{ id: string }>(`SELECT id FROM "CampReport" WHERE "campId"='a' AND status='PENDING'`);
    return report.id;
  }

  it('applies hours, pickup and the official link; accepts fees and deadlines for entry; records provenance', async () => {
    const id = await submitted({
      hours: { start: '8:30 AM', end: '3:30 PM' }, pickup: { time: '5:30 PM' }, link: { url: 'https://reg.example/zoo' },
      careFee: { care: 'late', cents: 1000, unit: 'day' }, deadline: { kind: 'closing', date: `${Y}-05-15`, time: null },
    });
    const review = (await getSeasonReview(id, null))!;
    expect(review.rows).toHaveLength(9);
    expect(review.rows.every((r) => !r.stale)).toBe(true);
    // A provider can never decide their own submission, even as staff.
    expect(await decideSeason({ ...staff, userId: 'dir', email: 'dir@zoo.example' }, id, { decision: 'apply', note: '', version: review.version }))
      .toHaveProperty('error');
    expect(await decideSeason(staff, id, { decision: 'apply', note: '', version: 'old' })).toHaveProperty('error');
    expect(await decideSeason(staff, id, { decision: 'apply', note: 'Checked the site', version: review.version }))
      .toEqual({ ok: true, applied: 5 });
    const { rows: sessions } = await db().query(`SELECT id,"startTime","endTime","latePickup" FROM "CampSchedule" WHERE id IN ('a1','a2','a3') ORDER BY id`);
    expect(sessions).toEqual([
      { id: 'a1', startTime: '8:30 AM', endTime: '3:30 PM', latePickup: '5:30 PM' },
      { id: 'a2', startTime: '8:30 AM', endTime: '3:30 PM', latePickup: '5:30 PM' },
      { id: 'a3', startTime: '9:00 AM', endTime: '3:00 PM', latePickup: null },
    ]);
    expect((await db().query(`SELECT "applicationUrl" FROM "Camp" WHERE id='a'`)).rows[0].applicationUrl).toBe('https://reg.example/zoo');
    const { rows: statuses } = await db().query(`SELECT field,status FROM "ProviderSeasonChange" ORDER BY field,session`);
    expect(new Set(statuses.filter((s) => ['careFee', 'deadline'].includes(s.field)).map((s) => s.status))).toEqual(new Set(['ACCEPTED']));
    expect(new Set(statuses.filter((s) => !['careFee', 'deadline'].includes(s.field)).map((s) => s.status))).toEqual(new Set(['APPLIED']));
    expect((await db().query(`SELECT status FROM "CampReport" WHERE id=$1`, [id])).rows[0].status).toBe('REVIEWED');
    expect((await db().query(`SELECT count(*)::int AS n FROM "CampChangeLog" WHERE "campId"='a' AND "changedBy"=$1`, [staff.email])).rows[0].n).toBeGreaterThanOrEqual(3);
    const [camp] = await loadSeason(db(), director, Y, { camps: ['a'] });
    expect(camp.status.latest).toMatchObject({ decision: 'APPLIED' });
  });

  it('writes deadlines and care fees through the registration-event and care-sheet helpers when those switches are on', async () => {
    process.env.CAMPFIT_REGISTRATION_EVENTS = 'staff';
    process.env.CAMPFIT_CARE_QUOTES = 'staff';
    try {
      const id = await submitted({
        pickup: { time: '5:30 PM' }, careFee: { care: 'late', cents: 1200, unit: 'day' },
        deadline: { kind: 'closing', date: `${Y}-05-15`, time: '5:00 PM' },
      }, ['a1']);
      const review = (await getSeasonReview(id, null))!;
      expect(await decideSeason(staff, id, { decision: 'apply', note: '', version: review.version })).toEqual({ ok: true, applied: 2 });
      const { rows: statuses } = await db().query(`SELECT field,status FROM "ProviderSeasonChange" ORDER BY field`);
      // The deadline is published on its own session; the fee lands on a draft sheet, not yet public.
      expect(statuses).toEqual([
        { field: 'careFee', status: 'ACCEPTED' }, { field: 'deadline', status: 'APPLIED' }, { field: 'pickup', status: 'APPLIED' },
      ]);
      const { rows: [event] } = await db().query(
        `SELECT e.kind,e."localDate"::text AS date,e.status FROM "RegistrationEvent" e JOIN "RegistrationEventSession" s ON s.event=e.id WHERE s.session='a1'`,
      );
      expect(event).toEqual({ kind: 'CLOSING', date: `${Y}-05-15`, status: 'PUBLISHED' });
      expect((await db().query(`SELECT status FROM "CareSheet" WHERE camp='a'`)).rows).toEqual([{ status: 'DRAFT' }]);
    } finally {
      delete process.env.CAMPFIT_REGISTRATION_EVENTS;
      delete process.env.CAMPFIT_CARE_QUOTES;
    }
  });

  it('never grants verification: apply records no evidence and a verified listing does not stay verified', async () => {
    await db().query(`UPDATE "Camp" SET "dataConfidence"='VERIFIED' WHERE id='a'`);
    const events = async () => Number((await db().query(`SELECT count(*) AS n FROM "SurfaceVerificationEvent" WHERE status IN ('verified','assumed')`)).rows[0].n);
    const before = await events();
    const id = await submitted({ pickup: { time: '5:30 PM' } });
    const review = (await getSeasonReview(id, null))!;
    expect(await decideSeason(staff, id, { decision: 'apply', note: '', version: review.version })).toEqual({ ok: true, applied: 2 });
    expect(await events()).toBe(before);
    expect((await db().query(`SELECT "dataConfidence" FROM "Camp" WHERE id='a'`)).rows[0].dataConfidence).not.toBe('VERIFIED');
  });

  it('the shared session-time writer refuses anything but canonical times on current sessions of the camp', async () => {
    const { applyLockedSessionTimes } = await import('@/lib/admin/season-editor');
    const { getPool } = await import('@/lib/db');
    const client = await getPool().connect();
    const opts = { actor: 'staff@campfit.test', method: 'provider-season', notes: 'test' };
    try {
      for (const sessions of [
        [{ id: 'a1', values: { latePickup: '5:30pm' } }],
        [{ id: 'a1', values: { label: 'Renamed' } as never }],
        [{ id: 'b1', values: { latePickup: '5:30 PM' } }],
        [{ id: 'a1', values: { startTime: '4:00 PM' } }],
      ]) {
        await client.query('BEGIN');
        await expect(applyLockedSessionTimes(client, 'a', sessions, opts)).rejects.toThrow();
        await client.query('ROLLBACK');
      }
    } finally {
      client.release();
    }
    expect((await db().query(`SELECT count(*)::int AS n FROM "CampSchedule" WHERE "latePickup" IS NOT NULL OR "startTime"<>'9:00 AM'`)).rows[0].n).toBe(0);
  });

  it('refuses to apply a value that moved since submission, or after access ended', async () => {
    const id = await submitted({ pickup: { time: '5:30 PM' } });
    await db().query(`UPDATE "CampSchedule" SET "latePickup"='6:00 PM' WHERE id='a1'`);
    let review = (await getSeasonReview(id, null))!;
    expect(review.rows.find((r) => r.session === 'a1')?.stale).toBe(true);
    expect(await decideSeason(staff, id, { decision: 'apply', note: '', version: review.version })).toHaveProperty('error');
    await db().query(`UPDATE "CampSchedule" SET "latePickup"=NULL WHERE id='a1'`);
    await db().query(`UPDATE "ListingAccess" SET closed=now(),email=NULL,"closedBy"='staff' WHERE camp='a'`);
    review = (await getSeasonReview(id, null))!;
    expect(review.granted).toBe(false);
    expect(await decideSeason(staff, id, { decision: 'apply', note: '', version: review.version })).toHaveProperty('error');
    expect((await db().query(`SELECT count(*)::int AS n FROM "CampSchedule" WHERE "latePickup" IS NOT NULL`)).rows[0].n).toBe(0);
  });

  it('asks the director to clarify, showing only the staff message, and frees the listing for a new submission', async () => {
    const id = await submitted({ pickup: { time: '5:30 PM' } });
    const review = (await getSeasonReview(id, null))!;
    expect(await decideSeason(staff, id, { decision: 'clarify', note: '', version: review.version })).toHaveProperty('error');
    expect(await decideSeason(staff, id, { decision: 'clarify', note: 'Which weeks have late pickup?', version: review.version }))
      .toEqual({ ok: true, applied: 0 });
    const [camp] = await loadSeason(db(), director, Y, { camps: ['a'] });
    expect(camp.status).toMatchObject({ pending: false, latest: { decision: 'CLARIFY', note: 'Which weeks have late pickup?' } });
    expect((await db().query(`SELECT count(*)::int AS n FROM "CampSchedule" WHERE "latePickup" IS NOT NULL`)).rows[0].n).toBe(0);
    await submitted({ pickup: { time: '5:00 PM' } }, ['a1']);
  });

  it('limits a moderator to their own communities', async () => {
    const id = await submitted({ pickup: { time: '5:30 PM' } });
    expect(await getSeasonReview(id, ['boulder'])).toBeNull();
    const moderator: AdminAccess = { ...staff, userId: 'rev', email: 'rev@campfit.test', isAdmin: false, isModerator: true, communities: ['boulder'] };
    const review = (await getSeasonReview(id, null))!;
    expect(await decideSeason(moderator, id, { decision: 'reject', note: '', version: review.version })).toHaveProperty('error');
  });
});
