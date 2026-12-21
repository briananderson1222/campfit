/**
 * Household plan storage (rules in lib/household-plan.ts, docs/household-planner.md).
 *
 * Nothing here runs while CAMPFIT_HOUSEHOLD_PLANNER is off: no read, no write,
 * so the switch can ship before migration 064 is applied. Every write runs in
 * one transaction that locks the parent's own household row for the season,
 * then checks that each camper, saved camp, session and calendar it touches
 * belongs to that account and season. Nothing joins "FamilyPlan" (Plan
 * together), invitations, public counts or email.
 */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from './db';
import {
  inSeason, nextOrdinal, parseAction, parseCalendarFile, seasonExpiry, snapshot,
  type Assignment, type Camper, type CamperInput, type CareOverride, type Household, type HouseholdAction,
  type HouseholdDraft, type SchoolCalendar,
} from './household-plan';
import { PUBLIC_CAMP_SQL, PUBLIC_NAME_SQL } from './public-camp';
import { readRollout, type Rollout, type RolloutViewer } from './rollout';
import { denverDate } from './types';

export const HOUSEHOLD_SWITCH = 'CAMPFIT_HOUSEHOLD_PLANNER';
export const householdRollout = (env: Record<string, string | undefined> = process.env): Rollout => readRollout(HOUSEHOLD_SWITCH, env);

/**
 * Whether this viewer may use the household planner. Off: nobody. Staff:
 * staff and the pilot accounts in CAMPFIT_HOUSEHOLD_PLANNER_ACCOUNTS. On:
 * every signed-in parent. _COMMUNITIES limits which district calendars a
 * non-staff parent can choose; _LISTINGS does not apply to a household.
 */
export function householdShows(rollout: Rollout, viewer: RolloutViewer): boolean {
  if (rollout.mode === 'off' || !viewer.userId) return false;
  if (viewer.staff || rollout.mode === 'on') return true;
  return rollout.accounts.has(viewer.userId);
}

export class HouseholdInvalid extends Error {}
export class HouseholdMissing extends Error {}
export class HouseholdConflict extends Error {}

type Db = Pick<PoolClient, 'query'>;

const CALENDAR = `id, district, name, community, "schoolYear", zone, "timeZone", season, revision, status,
  "summerStart"::text AS "summerStart", "summerEnd"::text AS "summerEnd", days, partial, "sourceUrl", "reviewedOn"::text AS "reviewedOn"`;

/** Published calendars a parent can choose this season, plus any revision their campers still use. */
async function calendarsFor(db: Db, season: number, referenced: string[], communities: ReadonlySet<string> | null): Promise<SchoolCalendar[]> {
  const { rows } = await db.query<SchoolCalendar>(
    `SELECT ${CALENDAR} FROM "SchoolCalendar"
     WHERE (status = 'PUBLISHED' AND season = $1 AND ($2::text[] IS NULL OR community = ANY($2::text[])))
        OR id = ANY($3::text[])
     ORDER BY name, zone, revision DESC`,
    [season, communities ? [...communities] : null, referenced],
  );
  return rows;
}

async function loadWith(db: Db, owner: string, season: number, today: string): Promise<Household | null> {
  const head = (await db.query<{ id: string; expiresOn: string; pickupsResolved: string[] }>(
    `SELECT id, "expiresOn"::text AS "expiresOn", "pickupsResolved"::text[] AS "pickupsResolved"
     FROM "PlannerHousehold" WHERE owner = $1 AND season = $2 AND "expiresOn" >= $3::date`,
    [owner, season, today],
  )).rows[0];
  if (!head) return null;
  // One query at a time: inside a transaction `db` is a single client.
  const campers = await db.query<Camper>(
      `SELECT id, ordinal, age, grade, calendar, "summerStart"::text AS "summerStart", "summerEnd"::text AS "summerEnd",
         "dropOff", pickup, weekdays FROM "PlannerCamper" WHERE household = $1 ORDER BY ordinal`, [head.id]);
  const overrides = await db.query<CareOverride>(
      `SELECT o.camper, o.date::text AS date, o.kind, o.start, o."end" FROM "CareOverride" o
       JOIN "PlannerCamper" c ON c.id = o.camper WHERE c.household = $1 ORDER BY o.date`, [head.id]);
  const assignments = await db.query<Assignment>(
      `SELECT a.camper, a.save, a.session, a.status, a.seen FROM "CamperAssignment" a
       JOIN "PlannerCamper" c ON c.id = a.camper WHERE c.household = $1`, [head.id]);
  return { id: head.id, season, expiresOn: head.expiresOn, campers: campers.rows, overrides: overrides.rows,
    assignments: assignments.rows, pickupsResolved: head.pickupsResolved };
}

export type HouseholdState = { household: Household | null; calendars: SchoolCalendar[] };

/**
 * The parent's saved household for this season, and the calendars to choose
 * from. Expired plans are deleted first, for everyone: a plan never outlives
 * its season by more than one visit to the planner.
 */
export async function getHousehold(owner: string, season: number, opts: { rollout?: Rollout; staff?: boolean; today?: string } = {}): Promise<HouseholdState> {
  const today = opts.today ?? denverDate();
  const pool = getPool();
  await purgeExpiredHouseholds(today, pool);
  const household = await loadWith(pool, owner, season, today);
  const rollout = opts.rollout ?? householdRollout();
  const calendars = await calendarsFor(pool, season, household?.campers.flatMap((c) => (c.calendar ? [c.calendar] : [])) ?? [],
    opts.staff ? null : rollout.communities);
  return { household, calendars };
}

export async function purgeExpiredHouseholds(today = denverDate(), db: Db = getPool()): Promise<number> {
  return (await db.query(`DELETE FROM "PlannerHousehold" WHERE "expiresOn" < $1::date`, [today])).rowCount ?? 0;
}

/**
 * The daily private-data cleanup (lib/private-requests.ts): delete expired
 * household plans whether or not the planner is switched on, and do nothing
 * before migration 064 is applied.
 */
export async function pruneHouseholds(db: Db = getPool(), today = denverDate()): Promise<number> {
  const { rows: [found] } = await db.query<{ table: string | null }>(`SELECT to_regclass('"PlannerHousehold"')::text AS table`);
  return found?.table ? purgeExpiredHouseholds(today, db) : 0;
}

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

type Ctx = { client: PoolClient; owner: string; season: number; household: string; today: string; communities: ReadonlySet<string> | null };

async function checkCalendar(ctx: Ctx, calendar: string | null) {
  if (calendar === null) return;
  const ok = await ctx.client.query(
    `SELECT FROM "SchoolCalendar" WHERE id = $1 AND status = 'PUBLISHED' AND season = $2 AND ($3::text[] IS NULL OR community = ANY($3::text[]))`,
    [calendar, ctx.season, ctx.communities ? [...ctx.communities] : null]);
  if (!ok.rowCount) throw new HouseholdInvalid('Choose a current district calendar.');
}

async function ownCamper(ctx: Ctx, camper: string) {
  const found = (await ctx.client.query<{ calendar: string | null }>(
    'SELECT calendar FROM "PlannerCamper" WHERE id = $1 AND household = $2 FOR UPDATE', [camper, ctx.household])).rows[0];
  if (!found) throw new HouseholdInvalid('That camper is no longer in this plan.');
  return found;
}

/** A session of one of this parent's own public saved camps, live, in this season and not over. */
async function ownSession(ctx: Ctx, save: string, session: string) {
  const row = (await ctx.client.query<{ startDate: string; endDate: string; startTime: string | null; endTime: string | null }>(
    `SELECT s."startDate"::text AS "startDate", coalesce(s."endDate", s."startDate")::text AS "endDate", s."startTime", s."endTime"
     FROM "SavedCamp" sc JOIN "Camp" c ON c.id = sc."campId" JOIN "CampSchedule" s ON s."campId" = c.id
     WHERE sc.id = $1 AND sc."userId" = $2 AND s.id = $3 AND s."archivedAt" IS NULL AND ${PUBLIC_CAMP_SQL}
       AND coalesce(s."endDate", s."startDate") >= $4::date
     FOR SHARE OF sc`,
    [save, ctx.owner, session, ctx.today])).rows[0];
  if (!row || !inSeason(row.startDate, ctx.season)) throw new HouseholdInvalid('That session is no longer available in this season.');
  return snapshot(row);
}

const camperValues = (c: CamperInput) => [c.age, c.grade, c.calendar, c.summerStart, c.summerEnd, c.dropOff, c.pickup, c.weekdays];

async function insertCamper(ctx: Ctx, camper: CamperInput, taken: { ordinal: number }[]) {
  const ordinal = nextOrdinal(taken);
  if (ordinal === null) throw new HouseholdInvalid('A plan holds up to 4 campers.');
  await checkCalendar(ctx, camper.calendar);
  const id = randomUUID();
  await ctx.client.query(
    `INSERT INTO "PlannerCamper"(id, household, ordinal, age, grade, calendar, "summerStart", "summerEnd", "dropOff", pickup, weekdays)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, ctx.household, ordinal, ...camperValues(camper)]);
  return { id, ordinal };
}

async function run(ctx: Ctx, action: HouseholdAction) {
  const { client } = ctx;
  switch (action.type) {
    case 'addCamper': {
      const taken = (await client.query<{ ordinal: number }>('SELECT ordinal FROM "PlannerCamper" WHERE household = $1', [ctx.household])).rows;
      await insertCamper(ctx, action.camper, taken);
      return;
    }
    case 'updateCamper': {
      const old = await ownCamper(ctx, action.id);
      if (action.camper.calendar !== old.calendar) await checkCalendar(ctx, action.camper.calendar);
      await client.query(
        `UPDATE "PlannerCamper" SET age=$2, grade=$3, calendar=$4, "summerStart"=$5, "summerEnd"=$6, "dropOff"=$7, pickup=$8, weekdays=$9 WHERE id=$1`,
        [action.id, ...camperValues(action.camper)]);
      return;
    }
    case 'removeCamper':
      await ownCamper(ctx, action.id);
      // Cascades to this camper's days and assignments only. The parent's
      // saved sessions stay, and so do every other camper's assignments.
      await client.query('DELETE FROM "PlannerCamper" WHERE id = $1', [action.id]);
      return;
    case 'setOverride':
      await ownCamper(ctx, action.camper);
      if (!action.kind) await client.query('DELETE FROM "CareOverride" WHERE camper = $1 AND date = $2', [action.camper, action.date]);
      else await client.query(
        `INSERT INTO "CareOverride"(camper, date, kind, start, "end") VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (camper, date) DO UPDATE SET kind = EXCLUDED.kind, start = EXCLUDED.start, "end" = EXCLUDED."end"`,
        [action.camper, action.date, action.kind, action.start, action.end]);
      return;
    case 'assign': {
      await ownCamper(ctx, action.camper);
      if (!action.status) {
        await client.query('DELETE FROM "CamperAssignment" WHERE camper = $1 AND save = $2 AND session = $3', [action.camper, action.save, action.session]);
        return;
      }
      const seen = await ownSession(ctx, action.save, action.session);
      // The parent's selection: add it if the one-camper plan did not have it.
      await client.query('INSERT INTO "SavedSession"(save, session) VALUES ($1,$2) ON CONFLICT DO NOTHING', [action.save, action.session]);
      await client.query(
        `INSERT INTO "CamperAssignment"(camper, save, session, status, seen) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (camper, save, session) DO UPDATE SET status = EXCLUDED.status, "updatedAt" = now()`,
        [action.camper, action.save, action.session, action.status, JSON.stringify(seen)]);
      return;
    }
    case 'keepMoved': {
      await ownCamper(ctx, action.camper);
      const seen = await ownSession(ctx, action.save, action.session);
      const done = await client.query(
        `UPDATE "CamperAssignment" SET seen = $4, "updatedAt" = now() WHERE camper = $1 AND save = $2 AND session = $3`,
        [action.camper, action.save, action.session, JSON.stringify(seen)]);
      if (!done.rowCount) throw new HouseholdInvalid('That session is no longer assigned.');
      return;
    }
    case 'useCalendar':
      await ownCamper(ctx, action.camper);
      await checkCalendar(ctx, action.calendar);
      await client.query('UPDATE "PlannerCamper" SET calendar = $2 WHERE id = $1', [action.camper, action.calendar]);
      return;
    case 'resolvePickup':
      await client.query(
        `UPDATE "PlannerHousehold" SET "pickupsResolved" = CASE WHEN $2 THEN array(SELECT DISTINCT unnest("pickupsResolved" || $3::date))
           ELSE array_remove("pickupsResolved", $3::date) END WHERE id = $1`,
        [ctx.household, action.resolved, action.date]);
      return;
  }
}

async function lockHousehold(client: PoolClient, owner: string, season: number, today: string) {
  const row = (await client.query<{ id: string }>(
    `SELECT id FROM "PlannerHousehold" WHERE owner = $1 AND season = $2 AND "expiresOn" >= $3::date FOR UPDATE`,
    [owner, season, today])).rows[0];
  if (!row) throw new HouseholdMissing('Your household plan is not saved. Keep it in your account first.');
  return row.id;
}

/** Apply one change to the parent's saved household. `raw` comes from the browser and is validated here. */
export async function changeHousehold(
  owner: string, season: number, raw: unknown,
  opts: { rollout?: Rollout; staff?: boolean; today?: string } = {},
): Promise<Household> {
  const action = parseAction(raw, season);
  if (typeof action === 'string') throw new HouseholdInvalid(action);
  const today = opts.today ?? denverDate();
  const communities = opts.staff ? null : (opts.rollout ?? householdRollout()).communities;
  return inTransaction(async (client) => {
    const household = await lockHousehold(client, owner, season, today);
    await run({ client, owner, season, household, today, communities }, action);
    await client.query('UPDATE "PlannerHousehold" SET "updatedAt" = now() WHERE id = $1', [household]);
    return (await loadWith(client, owner, season, today))!;
  });
}

/**
 * The parent chose to keep the plan in their account. Saves the temporary
 * plan from the page, re-checking every camper, day and assignment exactly as
 * a single change would. Nothing is stored before this.
 */
export async function keepHousehold(
  owner: string, season: number, raw: unknown,
  opts: { consent: boolean; rollout?: Rollout; staff?: boolean; today?: string },
): Promise<Household> {
  if (opts.consent !== true) throw new HouseholdInvalid('Choose to keep this plan in your account first.');
  const draft = (raw ?? {}) as Partial<HouseholdDraft>;
  const campers = Array.isArray(draft.campers) ? draft.campers : [];
  if (campers.length > 4) throw new HouseholdInvalid('A plan holds up to 4 campers.');
  const today = opts.today ?? denverDate();
  const communities = opts.staff ? null : (opts.rollout ?? householdRollout()).communities;
  return inTransaction(async (client) => {
    const id = randomUUID();
    const created = await client.query(
      `INSERT INTO "PlannerHousehold"(id, owner, season, "expiresOn") VALUES ($1,$2,$3,$4)
       ON CONFLICT (owner, season) DO NOTHING`, [id, owner, season, seasonExpiry(season)]);
    if (!created.rowCount) throw new HouseholdConflict('Your household plan is already saved. Reload to see it.');
    const ctx: Ctx = { client, owner, season, household: id, today, communities };
    // Temporary camper IDs from the page map to new ones; ordinals are reassigned in order.
    const ids = new Map<string, string>();
    const taken: { ordinal: number }[] = [];
    for (const c of [...campers].sort((a, b) => (a?.ordinal ?? 0) - (b?.ordinal ?? 0))) {
      const action = parseAction({ type: 'addCamper', camper: c }, season);
      if (typeof action === 'string' || action.type !== 'addCamper') throw new HouseholdInvalid(typeof action === 'string' ? action : 'Check each camper.');
      const added = await insertCamper(ctx, action.camper, taken);
      taken.push(added);
      if (typeof c?.id === 'string') ids.set(c.id, added.id);
    }
    const mapped = (camper: unknown) => (typeof camper === 'string' ? ids.get(camper) : undefined) ?? 'missing-camper';
    for (const o of Array.isArray(draft.overrides) ? draft.overrides.slice(0, 2000) : []) {
      await run(ctx, check({ type: 'setOverride', camper: mapped(o?.camper), date: o?.date, kind: o?.kind, start: o?.start ?? null, end: o?.end ?? null }, season));
    }
    for (const a of Array.isArray(draft.assignments) ? draft.assignments.slice(0, 400) : []) {
      await run(ctx, check({ type: 'assign', camper: mapped(a?.camper), save: a?.save, session: a?.session, status: a?.status }, season));
    }
    for (const date of Array.isArray(draft.pickupsResolved) ? draft.pickupsResolved.slice(0, 400) : []) {
      await run(ctx, check({ type: 'resolvePickup', date, resolved: true }, season));
    }
    return (await loadWith(client, owner, season, today))!;
  });
}

function check(raw: unknown, season: number): HouseholdAction {
  const action = parseAction(raw, season);
  if (typeof action === 'string') throw new HouseholdInvalid(action);
  return action;
}

/** Delete the parent's household plan for this season: every camper, day and assignment. Saved camps and sessions stay. */
export async function deleteHousehold(owner: string, season: number): Promise<boolean> {
  return ((await getPool().query('DELETE FROM "PlannerHousehold" WHERE owner = $1 AND season = $2', [owner, season])).rowCount ?? 0) > 0;
}

/** Everything stored for one account, for a manual access request (docs/household-planner.md). */
export async function exportHouseholdData(owner: string, db: Db = getPool()) {
  const { rows } = await db.query<{ season: number }>('SELECT season FROM "PlannerHousehold" WHERE owner = $1 ORDER BY season', [owner]);
  return Promise.all(rows.map((r) => loadWith(db, owner, r.season, '1900-01-01')));
}

// ── Calendar export ──────────────────────────────────────────────────────

export type HouseholdCalendarRow = {
  campId: string; communitySlug: string; slug: string; name: string; address: string | null; websiteUrl: string | null;
  session: { id: string; label: string | null; startDate: string; endDate: string | null; startTime: string | null; endTime: string | null };
  campers: number[];
};

/** Each assigned, live session once, with the camper ordinals attending. Backups and waitlists are left out. */
export async function householdCalendarRows(owner: string, season: number, today = denverDate()): Promise<HouseholdCalendarRow[]> {
  const { rows } = await getPool().query<HouseholdCalendarRow>(
    `SELECT c.id AS "campId", c."communitySlug", c.slug, ${PUBLIC_NAME_SQL} AS name, c.address, c."websiteUrl",
       json_build_object('id', s.id, 'label', s.label, 'startDate', s."startDate"::text, 'endDate', s."endDate"::text,
         'startTime', s."startTime", 'endTime', s."endTime") AS session,
       array_agg(DISTINCT pc.ordinal ORDER BY pc.ordinal) AS campers
     FROM "PlannerHousehold" h
     JOIN "PlannerCamper" pc ON pc.household = h.id
     JOIN "CamperAssignment" a ON a.camper = pc.id AND a.status IN ('PLANNED','REGISTERED')
     JOIN "SavedCamp" sc ON sc.id = a.save AND sc."userId" = h.owner
     JOIN "Camp" c ON c.id = sc."campId"
     JOIN "CampSchedule" s ON s.id = a.session AND s."campId" = c.id AND s."archivedAt" IS NULL
     WHERE h.owner = $1 AND h.season = $2 AND h."expiresOn" >= $3::date AND ${PUBLIC_CAMP_SQL}
     GROUP BY c.id, s.id
     ORDER BY s."startDate", c.id, s.id`,
    [owner, season, today]);
  return rows;
}

// ── District calendar import (staff, from a reviewed file) ───────────────

/**
 * Add a reviewed district calendar as the next revision. A draft is never
 * shown to families. Publishing withdraws the previous published revision,
 * and families using it are asked to review the changed days.
 */
export async function importSchoolCalendar(db: PoolClient, raw: unknown, opts: { publish: boolean; by: string }): Promise<SchoolCalendar> {
  const file = parseCalendarFile(raw);
  if (typeof file === 'string') throw new HouseholdInvalid(file);
  if (!opts.by.trim()) throw new HouseholdInvalid('Say who reviewed this calendar.');
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 64))', [`school-calendar:${file.district}:${file.schoolYear}:${file.zone}`]);
  const revision = Number((await db.query<{ n: number }>(
    'SELECT coalesce(max(revision), 0) + 1 AS n FROM "SchoolCalendar" WHERE district = $1 AND "schoolYear" = $2 AND zone = $3',
    [file.district, file.schoolYear, file.zone])).rows[0].n);
  if (opts.publish) {
    await db.query(`UPDATE "SchoolCalendar" SET status = 'WITHDRAWN' WHERE district = $1 AND "schoolYear" = $2 AND zone = $3 AND status = 'PUBLISHED'`,
      [file.district, file.schoolYear, file.zone]);
  }
  const { rows } = await db.query<SchoolCalendar>(
    `INSERT INTO "SchoolCalendar"(id, district, name, community, "schoolYear", zone, "timeZone", season, revision, status,
       "summerStart", "summerEnd", days, partial, "sourceUrl", "reviewedOn", "reviewedBy")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING ${CALENDAR}`,
    [randomUUID(), file.district, file.name, file.community, file.schoolYear, file.zone, file.timeZone, file.season, revision,
      opts.publish ? 'PUBLISHED' : 'DRAFT', file.summerStart, file.summerEnd, JSON.stringify(file.days), file.partial,
      file.sourceUrl, file.reviewedOn, opts.by.trim()]);
  return rows[0];
}

/** Publish an imported draft (and withdraw the revision it replaces). */
export async function publishSchoolCalendar(db: PoolClient, id: string): Promise<SchoolCalendar> {
  const draft = (await db.query<SchoolCalendar>(`SELECT ${CALENDAR} FROM "SchoolCalendar" WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!draft || draft.status !== 'DRAFT') throw new HouseholdInvalid('Only a draft calendar can be published.');
  await db.query(`UPDATE "SchoolCalendar" SET status = 'WITHDRAWN' WHERE district = $1 AND "schoolYear" = $2 AND zone = $3 AND status = 'PUBLISHED'`,
    [draft.district, draft.schoolYear, draft.zone]);
  const { rows } = await db.query<SchoolCalendar>(`UPDATE "SchoolCalendar" SET status = 'PUBLISHED' WHERE id = $1 RETURNING ${CALENDAR}`, [id]);
  return rows[0];
}
