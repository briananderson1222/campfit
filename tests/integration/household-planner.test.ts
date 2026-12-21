/**
 * Household planning against a real throwaway Postgres (migration 064):
 * opt-in persistence, owner and season checks on every write, sibling-safe
 * deletion, the legacy one-camper guard, expiry, calendar revisions and the
 * routes behind CAMPFIT_HOUSEHOLD_PLANNER. Synthetic districts, camps and
 * accounts only (tests/fixtures/household).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import frontRange from '../fixtures/household/synthetic-front-range.json';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { currentUser } = vi.hoisted(() => ({ currentUser: { value: null as null | { id: string; email: string } } }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser.value } }) } }),
}));

import { GET as calendarRoute } from '@/app/api/household/calendar/route';
import { DELETE, GET, POST } from '@/app/api/household/route';
import { PATCH as savesPatch } from '@/app/api/saves/route';
import { householdView, type HouseholdDraft } from '@/lib/household-plan';
import {
  changeHousehold, deleteHousehold, exportHouseholdData, getHousehold, householdCalendarRows, householdRollout, householdShows,
  HouseholdConflict, HouseholdInvalid, HouseholdMissing, importSchoolCalendar, keepHousehold, publishSchoolCalendar,
} from '@/lib/household-repository';
import { prunePrivateData } from '@/lib/private-requests';
import { deleteSavedCamp, saveCamp, setPlannedSession } from '@/lib/save-repository';
import { getPool } from '@/lib/db';
import { SUMMER_YEAR } from '@/lib/types';

const db = () => getTestPool();
const SEASON = 2031;
const TODAY = '2031-01-15';
const opts = { today: TODAY, staff: true } as const;
const camperInput = { age: null, grade: 3, calendar: null, summerStart: '2031-06-09', summerEnd: '2031-08-15', dropOff: 480, pickup: 1020, weekdays: 31 };

async function importCalendar(raw: unknown, publish: boolean) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const saved = await importSchoolCalendar(client, raw, { publish, by: 'reviewer@campfit.test' });
    await client.query('COMMIT');
    return saved;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Keep a two-camper plan for `owner` with no assignments yet. */
const keepTwo = (owner = 'parent-a', season = SEASON, today = TODAY) =>
  keepHousehold(owner, season, { campers: [{ ...camperInput, id: 't1', ordinal: 1 }, { ...camperInput, id: 't2', ordinal: 2, grade: 5 }] },
    { consent: true, staff: true, today });

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await db().query(`INSERT INTO "User"(id, email, name) VALUES ('parent-a','a@campfit.test',''), ('parent-b','b@campfit.test',''), ('staff','s@campfit.test','')`);
  await db().query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,city,"directoryStatus","registrationStatus") VALUES
    ('clay','clay','Synthetic Clay','denver','SUMMER_DAY','ARTS','Denver','PUBLISHED','OPEN'),
    ('kayak','kayak','Synthetic Kayak','denver','SUMMER_DAY','SPORTS','Denver','PUBLISHED','OPEN')`);
  await db().query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime") VALUES
    ('clay-w1','clay','Week 1','2031-06-09','2031-06-13','8:00 AM','5:00 PM'),
    ('clay-thu','clay','Short week','2031-06-16','2031-06-19','8:00 AM','5:00 PM'),
    ('kayak-w1','kayak','Week 1','2031-06-09','2031-06-13','9:00 AM','5:00 PM'),
    ('far','clay','Far future','2035-06-04','2035-06-08','8:00 AM','5:00 PM'),
    ('now-w1','clay','This summer','${SUMMER_YEAR}-06-14','${SUMMER_YEAR}-06-18','8:00 AM','5:00 PM')`);
  await db().query(`INSERT INTO "SavedCamp"(id,"userId","campId") VALUES ('a-clay','parent-a','clay'), ('a-kayak','parent-a','kayak'), ('b-clay','parent-b','clay')`);
});
afterEach(async () => {
  await db().query('TRUNCATE "User","Camp","SchoolCalendar" CASCADE');
  delete process.env.CAMPFIT_HOUSEHOLD_PLANNER;
  delete process.env.CAMPFIT_HOUSEHOLD_PLANNER_ACCOUNTS;
  currentUser.value = null;
});

describe('migration 064', () => {
  it('enables row-level security on every household table and installs both guards', async () => {
    const { rows } = await db().query(`SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY($1) ORDER BY relname`,
      [['CamperAssignment', 'CareOverride', 'PlannerCamper', 'PlannerHousehold', 'SchoolCalendar']]);
    expect(rows).toEqual(['CamperAssignment', 'CareOverride', 'PlannerCamper', 'PlannerHousehold', 'SchoolCalendar'].map((relname) => ({ relname, relrowsecurity: true })));
    const triggers = (await db().query(`SELECT tgname FROM pg_trigger WHERE tgname IN ('keep_assigned_selection','household_assignment_owner') ORDER BY tgname`)).rows;
    expect(triggers.map((t) => t.tgname)).toEqual(['household_assignment_owner', 'keep_assigned_selection']);
  });

  it('refuses an assignment that uses another account’s saved camp, whatever writes it', async () => {
    const h = await keepTwo();
    await db().query(`INSERT INTO "SavedSession"(save, session) VALUES ('b-clay','clay-w1')`);
    await expect(db().query(`INSERT INTO "CamperAssignment"(camper, save, session, status, seen) VALUES ($1,'b-clay','clay-w1','PLANNED','{}')`, [h.campers[0].id]))
      .rejects.toMatchObject({ code: '42501' });
  });
});

describe('the rollout switch', () => {
  it('is off by default, staff and pilot accounts in staff mode, everyone signed in when on', () => {
    const off = householdRollout({});
    const staff = householdRollout({ CAMPFIT_HOUSEHOLD_PLANNER: 'staff', CAMPFIT_HOUSEHOLD_PLANNER_ACCOUNTS: 'parent-a' });
    const on = householdRollout({ CAMPFIT_HOUSEHOLD_PLANNER: 'on' });
    expect(householdShows(off, { staff: true, userId: 'staff' })).toBe(false);
    expect(householdShows(staff, { staff: true, userId: 'staff' })).toBe(true);
    expect(householdShows(staff, { staff: false, userId: 'parent-a' })).toBe(true);
    expect(householdShows(staff, { staff: false, userId: 'parent-b' })).toBe(false);
    expect(householdShows(on, { staff: false, userId: 'parent-b' })).toBe(true);
    expect(householdShows(on, { staff: false, userId: null })).toBe(false);
  });
});

describe('opt-in persistence', () => {
  it('stores nothing until the parent consents, then only numbers, hours and choices', async () => {
    await expect(keepHousehold('parent-a', SEASON, { campers: [camperInput] }, { consent: false, ...opts })).rejects.toThrow(HouseholdInvalid);
    expect((await db().query('SELECT count(*)::int AS n FROM "PlannerHousehold"')).rows[0].n).toBe(0);
    const h = await keepHousehold('parent-a', SEASON, { campers: [{ ...camperInput, name: 'Ada', school: 'Lincoln', id: 'tmp' }] } as unknown as HouseholdDraft, { consent: true, ...opts });
    expect(h.campers).toEqual([expect.objectContaining({ ordinal: 1, grade: 3 })]);
    expect(h.expiresOn).toBe('2031-09-30');
    const stored = JSON.stringify((await db().query('SELECT * FROM "PlannerCamper"')).rows);
    expect(stored).not.toMatch(/Ada|Lincoln/);
    await expect(keepTwo()).rejects.toThrow(HouseholdConflict);
  });

  it('rolls back the whole plan when any assignment is not the parent’s own', async () => {
    const draft = { campers: [{ ...camperInput, id: 't1', ordinal: 1 }], assignments: [{ camper: 't1', save: 'b-clay', session: 'clay-w1', status: 'PLANNED' }] };
    await expect(keepHousehold('parent-a', SEASON, draft, { consent: true, ...opts })).rejects.toThrow(/no longer available/);
    expect((await db().query('SELECT count(*)::int AS n FROM "PlannerHousehold"')).rows[0].n).toBe(0);
    expect((await db().query('SELECT count(*)::int AS n FROM "SavedSession"')).rows[0].n).toBe(0);
    const stray = { campers: [{ ...camperInput, id: 't1' }], overrides: [{ camper: 'someone-else', date: '2031-06-10', kind: 'NONE' }] };
    await expect(keepHousehold('parent-a', SEASON, stray, { consent: true, ...opts })).rejects.toThrow(/no longer in this plan/);
    expect((await db().query('SELECT count(*)::int AS n FROM "PlannerHousehold"')).rows[0].n).toBe(0);
  });

  it('keeps a temporary plan with its days and assignments, remapping temporary IDs', async () => {
    const draft = {
      campers: [{ ...camperInput, id: 'tmp-a', ordinal: 2 }, { ...camperInput, id: 'tmp-b', ordinal: 1, grade: 5 }],
      overrides: [{ camper: 'tmp-a', date: '2031-06-12', kind: 'FAMILY', start: null, end: null }],
      assignments: [{ camper: 'tmp-a', save: 'a-clay', session: 'clay-w1', status: 'REGISTERED' }, { camper: 'tmp-b', save: 'a-clay', session: 'clay-w1', status: 'PLANNED' }],
      pickupsResolved: ['2031-06-10'],
    };
    const h = await keepHousehold('parent-a', SEASON, draft, { consent: true, ...opts });
    const [one, two] = h.campers;
    expect([one.grade, two.grade]).toEqual([5, 3]); // ordinals follow the page's order
    expect(h.assignments).toEqual(expect.arrayContaining([
      expect.objectContaining({ camper: two.id, status: 'REGISTERED', seen: expect.objectContaining({ startDate: '2031-06-09' }) }),
      expect.objectContaining({ camper: one.id, status: 'PLANNED' }),
    ]));
    expect(h.overrides).toEqual([{ camper: two.id, date: '2031-06-12', kind: 'FAMILY', start: null, end: null }]);
    expect(h.pickupsResolved).toEqual(['2031-06-10']);
    // One parent selection, two children.
    expect((await db().query(`SELECT save, session FROM "SavedSession"`)).rows).toEqual([{ save: 'a-clay', session: 'clay-w1' }]);
  });
});

describe('owner and season checks', () => {
  it('lets another parent, including a Plan together partner, neither read nor change the plan', async () => {
    const h = await keepTwo();
    await db().query(`INSERT INTO "FamilyPlan"(owner, partner, area, season, invitation) VALUES ('parent-a','parent-b','denver',$1,NULL)`, [SEASON]);
    expect((await getHousehold('parent-b', SEASON, opts)).household).toBeNull();
    await expect(changeHousehold('parent-b', SEASON, { type: 'removeCamper', id: h.campers[0].id }, opts)).rejects.toThrow(HouseholdMissing);
    await keepHousehold('parent-b', SEASON, { campers: [camperInput] }, { consent: true, ...opts });
    await expect(changeHousehold('parent-b', SEASON, { type: 'removeCamper', id: h.campers[0].id }, opts)).rejects.toThrow(/no longer in this plan/);
    await expect(changeHousehold('parent-b', SEASON, { type: 'assign', camper: (await getHousehold('parent-b', SEASON, opts)).household!.campers[0].id, save: 'a-clay', session: 'clay-w1', status: 'PLANNED' }, opts))
      .rejects.toThrow(/no longer available/);
    expect((await getHousehold('parent-a', SEASON, opts)).household!.campers).toHaveLength(2);
  });

  it('refuses sessions from another camp, another season, archived or already over', async () => {
    const h = await keepTwo();
    const c = h.campers[0].id;
    const assign = (save: string, session: string, today = TODAY) => changeHousehold('parent-a', SEASON, { type: 'assign', camper: c, save, session, status: 'PLANNED' }, { ...opts, today });
    await expect(assign('a-clay', 'kayak-w1')).rejects.toThrow(HouseholdInvalid);
    await expect(assign('a-clay', 'far')).rejects.toThrow(HouseholdInvalid);
    await expect(assign('a-clay', 'clay-w1', '2031-06-20')).rejects.toThrow(HouseholdInvalid);
    await db().query(`UPDATE "CampSchedule" SET "archivedAt" = now() WHERE id = 'clay-thu'`);
    await expect(assign('a-clay', 'clay-thu')).rejects.toThrow(HouseholdInvalid);
    expect((await assign('a-clay', 'clay-w1')).assignments).toHaveLength(1);
    await expect(changeHousehold('parent-a', SEASON, { type: 'setOverride', camper: c, date: '2033-06-01', kind: 'NONE' }, opts)).rejects.toThrow(/season/);
  });
});

describe('siblings and the one-camper plan', () => {
  async function twoInClay() {
    let h = await keepTwo();
    const [one, two] = h.campers;
    h = await changeHousehold('parent-a', SEASON, { type: 'assign', camper: one.id, save: 'a-clay', session: 'clay-w1', status: 'PLANNED' }, opts);
    h = await changeHousehold('parent-a', SEASON, { type: 'assign', camper: two.id, save: 'a-clay', session: 'clay-w1', status: 'REGISTERED' }, opts);
    h = await changeHousehold('parent-a', SEASON, { type: 'assign', camper: two.id, save: 'a-kayak', session: 'kayak-w1', status: 'BACKUP' }, opts);
    return { h, one, two };
  }

  it('refuses an old or replayed “remove from plan” while a camper is assigned', async () => {
    const { one, two } = await twoInClay();
    expect(await setPlannedSession('parent-a', 'clay-w1', false)).toBe('assigned');
    currentUser.value = { id: 'parent-a', email: 'a@campfit.test' };
    const replay = await savesPatch(new Request('http://localhost/api/saves', { method: 'PATCH', headers: { 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ session: 'clay-w1', selected: false }) }));
    expect(replay.status).toBe(409);
    // Saving the camp again changes nothing.
    expect(await saveCamp('parent-a', 'clay')).toBe(true);
    expect((await getHousehold('parent-a', SEASON, opts)).household!.assignments.filter((a) => a.session === 'clay-w1')).toHaveLength(2);
    // Once both are unassigned, the one-camper plan can drop it again.
    for (const c of [one, two]) await changeHousehold('parent-a', SEASON, { type: 'assign', camper: c.id, save: 'a-clay', session: 'clay-w1', status: null }, opts);
    expect(await setPlannedSession('parent-a', 'clay-w1', false)).toBe(true);
    expect((await db().query(`SELECT count(*)::int AS n FROM "SavedSession" WHERE session = 'clay-w1'`)).rows[0].n).toBe(0);
  });

  it('removing one child leaves the other child’s selection intact', async () => {
    const { one, two } = await twoInClay();
    const h = await changeHousehold('parent-a', SEASON, { type: 'removeCamper', id: one.id }, opts);
    expect(h.assignments.map((a) => [a.camper, a.session, a.status])).toEqual(expect.arrayContaining([[two.id, 'clay-w1', 'REGISTERED'], [two.id, 'kayak-w1', 'BACKUP']]));
    expect(h.assignments).toHaveLength(2);
    expect((await db().query(`SELECT count(*)::int AS n FROM "SavedSession" WHERE session = 'clay-w1'`)).rows[0].n).toBe(1);
  });

  it('losing a saved camp removes its assignments and keeps the rest', async () => {
    const { two } = await twoInClay();
    await deleteSavedCamp('parent-a', 'clay');
    const h = (await getHousehold('parent-a', SEASON, opts)).household!;
    expect(h.assignments).toEqual([expect.objectContaining({ camper: two.id, session: 'kayak-w1' })]);
  });

  it('keeps an archived session’s assignment as a private warning and never counts it', async () => {
    await twoInClay();
    await db().query(`UPDATE "CampSchedule" SET "archivedAt" = now() WHERE id = 'clay-w1'`);
    const { household, calendars } = await getHousehold('parent-a', SEASON, opts);
    expect(household!.assignments.filter((a) => a.session === 'clay-w1')).toHaveLength(2);
    const view = householdView(household!, calendars, [], { today: () => TODAY });
    expect(view.reviews.filter((r) => r.kind === 'withdrawn')).toHaveLength(3);
    expect(await householdCalendarRows('parent-a', SEASON, TODAY)).toEqual([]);
    // Deleting the session outright still removes the selection and its assignments.
    await db().query(`DELETE FROM "CampSchedule" WHERE id = 'clay-w1'`);
    expect((await getHousehold('parent-a', SEASON, opts)).household!.assignments).toHaveLength(1);
  });

  it('exports each assigned session once, without backups, and camper numbers only on request', async () => {
    await twoInClay();
    expect(await householdCalendarRows('parent-a', SEASON, TODAY)).toEqual([
      expect.objectContaining({ campId: 'clay', campers: [1, 2], session: expect.objectContaining({ id: 'clay-w1', startDate: '2031-06-09' }) }),
    ]);
  });

  it('asks for review after a session moves, until the parent keeps the new dates', async () => {
    const { h } = await twoInClay();
    await db().query(`UPDATE "CampSchedule" SET "startDate" = '2031-06-16', "endDate" = '2031-06-20' WHERE id = 'clay-w1'`);
    const options = [{ save: 'a-clay', camp: { id: 'clay', name: 'Synthetic Clay', campType: 'SUMMER_DAY' as const, ageGroups: [], pricing: [] },
      session: { id: 'clay-w1', label: 'Week 1', startDate: '2031-06-16', endDate: '2031-06-20', startTime: '8:00 AM', endTime: '5:00 PM', earlyDropOff: null, latePickup: null } }];
    const before = householdView((await getHousehold('parent-a', SEASON, opts)).household!, [], options, { today: () => TODAY });
    expect(before.reviews.filter((r) => r.kind === 'moved')).toHaveLength(2);
    await changeHousehold('parent-a', SEASON, { type: 'keepMoved', camper: h.campers[0].id, save: 'a-clay', session: 'clay-w1' }, opts);
    const after = householdView((await getHousehold('parent-a', SEASON, opts)).household!, [], options, { today: () => TODAY });
    expect(after.reviews.filter((r) => r.kind === 'moved')).toHaveLength(1);
  });
});

describe('reset, deletion and expiry', () => {
  it('deletes every camper, day and assignment and keeps saved camps and sessions', async () => {
    const h = await keepTwo();
    await changeHousehold('parent-a', SEASON, { type: 'assign', camper: h.campers[0].id, save: 'a-clay', session: 'clay-w1', status: 'PLANNED' }, opts);
    await changeHousehold('parent-a', SEASON, { type: 'setOverride', camper: h.campers[0].id, date: '2031-06-11', kind: 'TRAVEL', start: null, end: null }, opts);
    expect(await deleteHousehold('parent-b', SEASON)).toBe(false);
    expect(await deleteHousehold('parent-a', SEASON)).toBe(true);
    for (const table of ['PlannerHousehold', 'PlannerCamper', 'CareOverride', 'CamperAssignment'])
      expect((await db().query(`SELECT count(*)::int AS n FROM "${table}"`)).rows[0].n).toBe(0);
    expect((await db().query(`SELECT count(*)::int AS n FROM "SavedSession"`)).rows[0].n).toBe(1);
    expect((await db().query(`SELECT count(*)::int AS n FROM "SavedCamp" WHERE "userId" = 'parent-a'`)).rows[0].n).toBe(2);
  });

  it('removes an expired plan on the next read, for everyone', async () => {
    await keepTwo('parent-a');
    await keepTwo('parent-b');
    const after = { ...opts, today: '2031-10-01' };
    expect((await getHousehold('parent-a', SEASON, after)).household).toBeNull();
    expect((await db().query('SELECT count(*)::int AS n FROM "PlannerHousehold"')).rows[0].n).toBe(0);
  });

  it('is deleted by the daily cleanup with the switch off, and the cleanup survives a missing migration', async () => {
    await keepHousehold('parent-a', 2025, { campers: [{ ...camperInput, summerStart: null, summerEnd: null }] }, { consent: true, staff: true, today: '2025-01-15' });
    await keepTwo('parent-b');
    expect(process.env.CAMPFIT_HOUSEHOLD_PLANNER).toBeUndefined();
    await prunePrivateData();
    expect((await db().query('SELECT owner FROM "PlannerHousehold"')).rows).toEqual([{ owner: 'parent-b' }]);
    await db().query('ALTER TABLE "PlannerHousehold" RENAME TO "PlannerHouseholdAway"');
    try {
      await expect(prunePrivateData()).resolves.toBeUndefined();
    } finally {
      await db().query('ALTER TABLE "PlannerHouseholdAway" RENAME TO "PlannerHousehold"');
    }
  });

  it('exports one account’s stored plan for a manual access request', async () => {
    await keepTwo('parent-a');
    await keepTwo('parent-b');
    const data = await exportHouseholdData('parent-a');
    expect(data).toHaveLength(1);
    expect(data[0]!.campers).toHaveLength(2);
  });
});

describe('district calendars', () => {
  it('hides drafts, publishes revisions and keeps the parent’s days through a new revision', async () => {
    const draft = await importCalendar(frontRange, false);
    expect((await getHousehold('parent-a', SEASON, opts)).calendars).toEqual([]);
    const first = await (async () => {
      const client = await getPool().connect();
      try { return await publishSchoolCalendar(client, draft.id); } finally { client.release(); }
    })();
    expect(first).toMatchObject({ status: 'PUBLISHED', revision: 1, summerStart: '2031-06-09', partial: true });
    const h = await keepHousehold('parent-a', SEASON, { campers: [{ ...camperInput, calendar: first.id, summerStart: null, summerEnd: null, id: 't' }],
      overrides: [{ camper: 't', date: '2031-03-17', kind: 'FAMILY', start: null, end: null }] }, { consent: true, ...opts });
    const second = await importCalendar({ ...frontRange, summerStart: '2031-06-10' }, true);
    expect(second.revision).toBe(2);
    const state = await getHousehold('parent-a', SEASON, opts);
    expect(state.calendars.map((c) => [c.revision, c.status])).toEqual([[2, 'PUBLISHED'], [1, 'WITHDRAWN']]);
    const view = householdView(state.household!, state.calendars, [], { today: () => TODAY });
    expect(view.reviews).toEqual([expect.objectContaining({ kind: 'calendar', to: second.id, changed: ['2031-06-09'] })]);
    // Only the current revision can be newly chosen.
    await expect(changeHousehold('parent-a', SEASON, { type: 'addCamper', camper: { ...camperInput, calendar: first.id } }, opts)).rejects.toThrow(/current district/);
    const moved = await changeHousehold('parent-a', SEASON, { type: 'useCalendar', camper: h.campers[0].id, calendar: second.id }, opts);
    expect(moved.campers[0].calendar).toBe(second.id);
    expect(moved.overrides).toHaveLength(1);
    await expect(importCalendar({ ...frontRange, sourceUrl: 'http://insecure.example' }, true)).rejects.toThrow(HouseholdInvalid);
  });

  it('limits a parent’s choices to the communities in scope, but not staff', async () => {
    await importCalendar(frontRange, true);
    const scoped = householdRollout({ CAMPFIT_HOUSEHOLD_PLANNER: 'on', CAMPFIT_HOUSEHOLD_PLANNER_COMMUNITIES: 'boulder' });
    expect((await getHousehold('parent-a', SEASON, { today: TODAY, rollout: scoped })).calendars).toEqual([]);
    expect((await getHousehold('parent-a', SEASON, { today: TODAY, rollout: scoped, staff: true })).calendars).toHaveLength(1);
  });
});

describe('routes', () => {
  const same = { 'sec-fetch-site': 'same-origin', 'Content-Type': 'application/json' };
  const post = (body: unknown, headers: Record<string, string> = same) => POST(new Request('http://localhost/api/household', { method: 'POST', headers, body: JSON.stringify(body) }));

  it('answer 404 while the switch is off or the account is outside the pilot', async () => {
    currentUser.value = { id: 'parent-a', email: 'a@campfit.test' };
    expect((await GET()).status).toBe(404);
    process.env.CAMPFIT_HOUSEHOLD_PLANNER = 'staff';
    process.env.CAMPFIT_HOUSEHOLD_PLANNER_ACCOUNTS = 'parent-b';
    expect((await GET()).status).toBe(404);
    expect((await calendarRoute(new Request('http://localhost/api/household/calendar'))).status).toBe(404);
    currentUser.value = null;
    expect((await GET()).status).toBe(401);
  });

  it('keep, change, export and delete a plan for a pilot parent; refuse cross-site writes', async () => {
    process.env.CAMPFIT_HOUSEHOLD_PLANNER = 'staff';
    process.env.CAMPFIT_HOUSEHOLD_PLANNER_ACCOUNTS = 'parent-a';
    currentUser.value = { id: 'parent-a', email: 'a@campfit.test' };
    expect(await (await GET()).json()).toEqual({ household: null, calendars: [] });
    const summer = { ...camperInput, summerStart: `${SUMMER_YEAR}-06-14`, summerEnd: `${SUMMER_YEAR}-08-13` };
    expect((await post({ keep: true, draft: { campers: [summer] } }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({ keep: false, draft: { campers: [summer] } })).status).toBe(400);
    const kept = await post({ keep: true, draft: { campers: [{ ...summer, id: 'x' }, { ...summer, id: 'y' }] } });
    expect(kept.status).toBe(200);
    const { household } = await kept.json();
    expect(kept.headers.get('Cache-Control')).toBe('no-store');
    expect((await post({ keep: true, draft: { campers: [summer] } })).status).toBe(409);
    expect((await post({ action: { type: 'assign', camper: household.campers[0].id, save: 'a-clay', session: 'now-w1', status: 'BOOKED' } })).status).toBe(400);
    for (const c of household.campers) {
      expect((await post({ action: { type: 'assign', camper: c.id, save: 'a-clay', session: 'now-w1', status: 'PLANNED' } })).status).toBe(200);
    }
    const plain = await (await calendarRoute(new Request('http://localhost/api/household/calendar'))).text();
    expect(plain.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(plain).not.toMatch(/Camper|Grade|grade|Synthetic Front Range/);
    const labelled = await (await calendarRoute(new Request('http://localhost/api/household/calendar?campers=1'))).text();
    expect(labelled).toContain('Campers 1 & 2');
    expect((await DELETE(new Request('http://localhost/api/household', { method: 'DELETE', headers: same }))).status).toBe(200);
    expect((await (await GET()).json()).household).toBeNull();
    expect((await post({ action: { type: 'resolvePickup', date: `${SUMMER_YEAR}-06-15`, resolved: true } })).status).toBe(404);
  });
});
