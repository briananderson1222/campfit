/**
 * Registration event storage and reads (rules in lib/registration-events.ts).
 *
 * Two independent switches, both off by default:
 *   CAMPFIT_REGISTRATION_EVENTS     staff authoring and the family timeline
 *   CAMPFIT_REGISTRATION_REMINDERS  reminder sign-up and email delivery
 * Nothing here reads or writes while the relevant switch is off, so the code
 * can ship before migration 061 is applied.
 *
 * applyReviewedRegistrationDate is the entry point for staff-reviewed
 * per-session dates coming from another review flow (roadmap package H).
 * Its contract is in its comment and in docs/registration-events.md.
 */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { PUBLIC_CAMP_SQL } from './public-camp';
import {
  buildTimeline,
  reminderAudience,
  remindersReach,
  eventState,
  inputInstant,
  isTimeZone,
  legacyTimeZone,
  scheduleKey,
  type EventInput,
  type EventKind,
  type EventListing,
  type EventRecord,
  type EventState,
  type ReviewNote,
  type TimelineEvent,
} from './registration-events';
import { isCivilDate, prepLink } from './registration-prep';
import { prepViewer } from './registration-prep-repository';
import { ANONYMOUS, readRollout, rolloutPreview, rolloutShows, type Rollout, type RolloutViewer } from './rollout';
import { denverDate, type Camp } from './types';

export const EVENTS_SWITCH = 'CAMPFIT_REGISTRATION_EVENTS';
export const REMINDERS_SWITCH = 'CAMPFIT_REGISTRATION_REMINDERS';
type Env = Record<string, string | undefined>;
export const registrationEventsRollout = (env: Env = process.env): Rollout => readRollout(EVENTS_SWITCH, env);
export const registrationRemindersRollout = (env: Env = process.env): Rollout => readRollout(REMINDERS_SWITCH, env);

export { reminderAudience, remindersReach };
export { prepViewer as eventViewer };

export class EventConflict extends Error {}
export class EventInvalid extends Error {}

const RECORD = `e.id, e.camp AS "campId", e.season, e.kind, e.audience, e."localDate"::text AS "localDate",
  to_char(e."localTime", 'HH24:MI') AS "localTime", e."timeZone", e."startsAt", e."allSessions", e.status,
  e."reviewNote", e."sourceUrl", e."officialUrl", e.revision, e."reviewedOn"::text AS "reviewedOn", e."reviewedBy", e.version,
  COALESCE((SELECT array_agg(l.session ORDER BY l.session) FROM "RegistrationEventSession" l WHERE l.event = e.id), '{}') AS "sessionIds"`;

type Row = Omit<EventRecord, 'startsAt'> & { startsAt: Date | string | null };

function record(row: Row): EventRecord {
  return {
    ...row,
    startsAt: row.startsAt == null ? null : new Date(row.startsAt).toISOString(),
    sessionIds: row.sessionIds ?? [],
  };
}

/** The public projection fields the timeline needs. */
export type TimelineCamp = EventListing & Pick<Camp, 'registrationOpenDate' | 'registrationOpenTime'> & {
  registrationCloseDate?: string | null;
  schedules: { id: string; label: string }[];
};

/**
 * The registration timeline for these public listings, by camp ID, for this
 * viewer. Empty while the switch is off and on any read failure. `remind`
 * is set on reviewed, confirmed events when the viewer has saved the camp
 * and the reminder switch reaches them.
 */
export async function registrationTimelineFor(
  camps: TimelineCamp[],
  viewer: RolloutViewer | (() => Promise<RolloutViewer>) = ANONYMOUS,
  opts: { rollout?: Rollout; reminders?: Rollout; now?: Date } = {},
): Promise<Record<string, TimelineEvent[]>> {
  const rollout = opts.rollout ?? registrationEventsRollout();
  if (rollout.mode === 'off' || !camps.length) return {};
  const reminders = opts.reminders ?? registrationRemindersRollout();
  const today = denverDate(opts.now);
  try {
    let who = typeof viewer === 'function' ? null : viewer;
    const visible: { camp: TimelineCamp; preview: boolean }[] = [];
    for (const camp of camps) {
      const scope = { id: camp.id, communitySlug: camp.communitySlug };
      if (!who && rolloutShows(rollout, ANONYMOUS, scope)) { visible.push({ camp, preview: false }); continue; }
      who ??= await (viewer as () => Promise<RolloutViewer>)();
      if (rolloutShows(rollout, who, scope)) visible.push({ camp, preview: rolloutPreview(rollout, who, scope) });
    }
    if (!visible.length) return {};
    const ids = visible.map((v) => v.camp.id);
    const pool = getPool();
    const { rows } = await pool.query<Row>(
      `SELECT ${RECORD} FROM "RegistrationEvent" e JOIN "Camp" c ON c.id = e.camp
       WHERE e.camp = ANY($1::text[]) AND e.status IN ('PUBLISHED','DISPUTED') AND ${PUBLIC_CAMP_SQL}`,
      [ids],
    );
    // Reminder state only for a signed-in viewer the sender reaches, on camps they saved.
    if (!who && reminders.mode !== 'off') who = await (viewer as () => Promise<RolloutViewer>)();
    const userId = who?.userId ?? null;
    let saved = new Set<string>();
    let subscribed = new Set<string>();
    const reachable = userId && reminders.mode !== 'off' ? ids.filter((id) => reminderAudience(rollout, reminders, userId,
      { id, communitySlug: visible.find((v) => v.camp.id === id)!.camp.communitySlug })) : [];
    if (userId && reachable.length) {
      const [savedRows, subRows] = await Promise.all([
        pool.query<{ campId: string }>('SELECT "campId" FROM "SavedCamp" WHERE "userId"=$1 AND "campId" = ANY($2::text[])', [userId, reachable]),
        pool.query<{ event: string }>(
          `SELECT DISTINCT r.event FROM "RegistrationReminder" r JOIN "RegistrationEvent" e ON e.id = r.event
           WHERE r."userId"=$1 AND e.camp = ANY($2::text[])`, [userId, reachable]),
      ]);
      saved = new Set(savedRows.rows.map((r) => r.campId));
      subscribed = new Set(subRows.rows.map((r) => r.event));
    }
    const out: Record<string, TimelineEvent[]> = {};
    for (const { camp, preview } of visible) {
      const events = rows.filter((row) => row.campId === camp.id).map(record);
      const list = buildTimeline(camp, events, today, { preview, reminders: saved.has(camp.id) ? subscribed : null })
        .map((e) => (e.legacy || !e.confirmed ? { ...e, remind: undefined } : e));
      if (list.length) out[camp.id] = list;
    }
    return out;
  } catch (err) {
    console.error('[registration-events] read failed', err instanceof Error ? err.message : err);
    return {};
  }
}

// ---- Staff ----

export type EventLogEntry = { action: string; revision: number; changedBy: string; changedAt: string };
export type StaffEvent = EventRecord & { state: EventState; log: EventLogEntry[] };
export type StaffSession = { id: string; label: string; startDate: string };
export type StaffEvents = {
  events: StaffEvent[];
  sessions: StaffSession[];
  /** The listing's own fields, shown as a general event until a reviewed one replaces them. */
  listed: { opening: string | null; openingTime: string | null; closing: string | null };
  defaultZone: string | null;
};

async function currentSessions(client: Pick<PoolClient, 'query'>, campId: string, today: string): Promise<StaffSession[]> {
  return (await client.query<StaffSession>(
    `SELECT id, label, "startDate"::text AS "startDate" FROM "CampSchedule"
     WHERE "campId"=$1 AND "archivedAt" IS NULL AND COALESCE("endDate","startDate") >= $2::date
       AND "startDate" > DATE '1970-01-01' ORDER BY "startDate", label`, [campId, today],
  )).rows;
}

/** Every event on one camp, newest season and date first, with why each is or is not shown. */
export async function getStaffEvents(campId: string, today = denverDate()): Promise<StaffEvents | null> {
  const pool = getPool();
  const camp = (await pool.query<EventListing & { registrationOpenDate: string | null; registrationOpenTime: string | null; registrationCloseDate: string | null }>(
    `SELECT id, "communitySlug", "campType", "campTypes", "registrationSeason",
       "registrationOpenDate"::text AS "registrationOpenDate", "registrationOpenTime",
       "registrationCloseDate"::text AS "registrationCloseDate" FROM "Camp" WHERE id=$1`, [campId],
  )).rows[0];
  if (!camp) return null;
  const [events, sessions] = await Promise.all([
    pool.query<Row>(`SELECT ${RECORD} FROM "RegistrationEvent" e WHERE e.camp=$1 ORDER BY e.season DESC, e."localDate", e.kind`, [campId]),
    currentSessions(pool, campId, today),
  ]);
  const live = new Set(sessions.map((s) => s.id));
  const ids = events.rows.map((row) => row.id);
  const log = ids.length ? (await pool.query<EventLogEntry & { event: string; changedAt: Date }>(
    `SELECT event, action, revision, "changedBy", "changedAt" FROM (
       SELECT l.*, row_number() OVER (PARTITION BY event ORDER BY "changedAt" DESC, id DESC) AS n
       FROM "RegistrationEventLog" l WHERE event = ANY($1::text[])) recent
     WHERE n <= 5 ORDER BY "changedAt" DESC, id DESC`, [ids],
  )).rows : [];
  return {
    events: events.rows.map(record).map((e) => ({
      ...e,
      state: eventState(e, { ...camp, campTypes: camp.campTypes ?? [] }, live, today),
      log: log.filter((l) => l.event === e.id).map(({ action, revision, changedBy, changedAt }) =>
        ({ action, revision, changedBy, changedAt: new Date(changedAt).toISOString() })),
    })),
    sessions,
    listed: { opening: camp.registrationOpenDate, openingTime: camp.registrationOpenTime, closing: camp.registrationCloseDate },
    defaultZone: legacyTimeZone(camp.communitySlug),
  };
}

/** Current session IDs staff may scope an event to. Null for an unknown or archived camp. */
export async function eventSessionChoices(campId: string, today = denverDate()): Promise<Set<string> | null> {
  const pool = getPool();
  const camp = (await pool.query('SELECT 1 FROM "Camp" WHERE id=$1 AND "archivedAt" IS NULL', [campId])).rows[0];
  if (!camp) return null;
  return new Set((await currentSessions(pool, campId, today)).map((s) => s.id));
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

async function lockCamp(client: PoolClient, campId: string) {
  const camp = (await client.query<{ communitySlug: string }>(
    'SELECT "communitySlug" FROM "Camp" WHERE id=$1 AND "archivedAt" IS NULL FOR SHARE', [campId],
  )).rows[0];
  if (!camp) throw new EventConflict('Restore the camp before changing its registration dates.');
  return camp;
}

async function lockEvent(client: PoolClient, campId: string, id: unknown, version?: unknown): Promise<EventRecord> {
  if (typeof id !== 'string' || (version !== undefined && !Number.isInteger(version))) throw new EventInvalid('Choose a date to change.');
  const row = (await client.query<Row>(`SELECT ${RECORD} FROM "RegistrationEvent" e WHERE e.id=$1 AND e.camp=$2 FOR UPDATE OF e`, [id, campId])).rows[0];
  if (!row || (version !== undefined && row.version !== version))
    throw new EventConflict('This date changed since you opened it. Reload and try again.');
  return record(row);
}

type Action = 'DRAFT' | 'PUBLISH' | 'DISPUTE' | 'WITHDRAW' | 'APPLY';

async function log(client: PoolClient, e: EventRecord, action: Action, by: string) {
  const { season, kind, audience, localDate, localTime, timeZone, startsAt, allSessions, sessionIds, status, reviewNote, sourceUrl, officialUrl, reviewedOn } = e;
  await client.query(
    `INSERT INTO "RegistrationEventLog"(event, action, revision, snapshot, "changedBy") VALUES ($1,$2,$3,$4,$5)`,
    [e.id, action, e.revision, JSON.stringify({ season, kind, audience, localDate, localTime, timeZone, startsAt, allSessions, sessionIds, status, reviewNote, sourceUrl, officialUrl, reviewedOn }), by],
  );
}

async function linkSessions(client: PoolClient, eventId: string, sessionIds: string[]) {
  await client.query('DELETE FROM "RegistrationEventSession" WHERE event=$1 AND NOT (session = ANY($2::text[]))', [eventId, sessionIds]);
  if (sessionIds.length) {
    await client.query(
      `INSERT INTO "RegistrationEventSession"(event, session) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,
      [eventId, sessionIds],
    );
  }
}

/** Sessions must be current sessions of this camp, checked under lock. */
async function checkSessions(client: PoolClient, campId: string, sessionIds: string[]) {
  if (!sessionIds.length) return;
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM "CampSchedule" WHERE "campId"=$1 AND id = ANY($2::text[]) AND "archivedAt" IS NULL FOR SHARE`,
    [campId, sessionIds],
  );
  if (rows.length !== sessionIds.length) throw new EventConflict('A chosen session was archived or moved. Reload and choose again.');
}

/**
 * Write the event's row from `input`, inserting when `old` is absent. A
 * schedule change on an event families could already have seen starts a new
 * revision. Returns the saved record.
 */
async function writeEvent(
  client: PoolClient, campId: string, input: EventInput, status: 'DRAFT' | 'PUBLISHED' | 'DISPUTED',
  by: string, today: string, old?: EventRecord, keepNote: ReviewNote | null = null,
): Promise<EventRecord> {
  const { startsAt, note } = inputInstant(input);
  if (note && status !== 'DRAFT') throw new EventInvalid(note === 'time-ambiguous'
    ? 'That time happens twice on that day in this zone. Check the provider’s page, or leave the time blank.'
    : 'That time does not exist on that day in this zone. Check the provider’s page, or leave the time blank.');
  await checkSessions(client, campId, input.sessionIds);
  const reviewNote = note ?? keepNote;
  const values = [input.season, input.kind, input.audience, input.localDate, input.localTime, input.timeZone, startsAt,
    input.allSessions, status, reviewNote, input.sourceUrl, input.officialUrl, today, by];
  let id: string;
  if (!old) {
    id = randomUUID();
    await client.query(
      `INSERT INTO "RegistrationEvent"(id, camp, season, kind, audience, "localDate", "localTime", "timeZone", "startsAt",
         "allSessions", status, "reviewNote", "sourceUrl", "officialUrl", "reviewedOn", "reviewedBy")
       VALUES ($15,$16,$1,$2,$3,$4,$5::time,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [...values, id, campId],
    );
  } else {
    id = old.id;
    // Families never saw a draft, so its edits stay one revision.
    const revise = old.status !== 'DRAFT' && scheduleKey(old) !== scheduleKey({ ...input, sessionIds: input.sessionIds });
    await client.query(
      `UPDATE "RegistrationEvent" SET season=$1, kind=$2, audience=$3, "localDate"=$4, "localTime"=$5::time, "timeZone"=$6,
         "startsAt"=$7, "allSessions"=$8, status=$9, "reviewNote"=$10, "sourceUrl"=$11, "officialUrl"=$12, "reviewedOn"=$13,
         "reviewedBy"=$14, revision=revision+$16::int, "revisedAt"=CASE WHEN $16::int > 0 THEN now() ELSE "revisedAt" END,
         version=version+1, "updatedAt"=now()
       WHERE id=$15`,
      [...values, id, revise ? 1 : 0],
    );
  }
  await linkSessions(client, id, input.allSessions ? [] : input.sessionIds);
  return lockEvent(client, campId, id);
}

/**
 * Staff save an event as a draft or publish it. Publishing records that staff
 * checked the date on the provider's page today. A published event cannot go
 * back to a draft: publish the change, dispute it or withdraw it.
 */
export async function saveEvent(
  campId: string,
  input: EventInput,
  opts: { publish: boolean; checked?: boolean; id?: unknown; version?: unknown; by: string; today?: string },
): Promise<EventRecord> {
  if (opts.publish && opts.checked !== true) throw new EventInvalid('Confirm you checked the date on the provider’s page.');
  const today = opts.today ?? denverDate();
  return inTransaction(async (client) => {
    await lockCamp(client, campId);
    let old: EventRecord | undefined;
    if (opts.id !== undefined) {
      old = await lockEvent(client, campId, opts.id, opts.version);
      if (old.status !== 'DRAFT' && !opts.publish) throw new EventInvalid('Publish the change, or withdraw the date.');
    }
    const saved = await writeEvent(client, campId, input, opts.publish ? 'PUBLISHED' : 'DRAFT', opts.by, today, old);
    await log(client, saved, opts.publish ? 'PUBLISH' : 'DRAFT', opts.by);
    return saved;
  });
}

/**
 * Dispute (shown as unconfirmed, no timed reminder), confirm again, or
 * withdraw. Pending reminders for a disputed or withdrawn event are cancelled
 * by the next reminder run before anything is sent.
 */
export async function setEventStatus(
  campId: string,
  opts: { id: unknown; version: unknown; to: 'DISPUTED' | 'PUBLISHED' | 'WITHDRAWN'; checked?: boolean; by: string },
): Promise<EventRecord> {
  return inTransaction(async (client) => {
    const old = await lockEvent(client, campId, opts.id, opts.version);
    if (opts.to === 'DISPUTED' && old.status !== 'PUBLISHED') throw new EventInvalid('Only a published date can be disputed.');
    if (opts.to === 'PUBLISHED') {
      if (old.status !== 'DISPUTED') throw new EventInvalid('Edit and publish this date instead.');
      if (opts.checked !== true) throw new EventInvalid('Confirm you checked the date on the provider’s page.');
      await lockCamp(client, campId);
    }
    if (opts.to === 'WITHDRAWN' && !['PUBLISHED', 'DISPUTED'].includes(old.status)) throw new EventInvalid('This date is not shown.');
    await client.query(
      `UPDATE "RegistrationEvent" SET status=$2, version=version+1, "updatedAt"=now(),
         "reviewedOn"=CASE WHEN $2='PUBLISHED' THEN (now() AT TIME ZONE 'America/Denver')::date ELSE "reviewedOn" END,
         "reviewedBy"=CASE WHEN $2='PUBLISHED' THEN $3 ELSE "reviewedBy" END,
         "reviewNote"=CASE WHEN $2='PUBLISHED' AND "reviewNote"='conflict' THEN NULL ELSE "reviewNote" END
       WHERE id=$1`,
      [old.id, opts.to, opts.by],
    );
    const saved = await lockEvent(client, campId, old.id);
    await log(client, saved, opts.to === 'DISPUTED' ? 'DISPUTE' : opts.to === 'WITHDRAWN' ? 'WITHDRAW' : 'PUBLISH', opts.by);
    return saved;
  });
}

// ---- Package H: apply one staff-reviewed session date ----

export type ReviewedSessionDate = {
  campId: string;
  /** A current, unarchived session of campId. */
  sessionId: string;
  season: number;
  kind: Extract<EventKind, 'OPENING' | 'CLOSING'>;
  /** The provider's civil date, YYYY-MM-DD. */
  localDate: string;
  /** 'HH:MM' 24-hour wall time, or null/absent when the source gives none. */
  localTime?: string | null;
  /** IANA zone. Defaults to the camp's existing events' zone, then the Colorado fallback. */
  timeZone?: string | null;
  /** Priority group in the provider's words. Empty or absent: everyone. */
  audience?: string;
  /** The page staff checked. */
  sourceUrl: string;
  officialUrl?: string | null;
  /** Staff identity recorded in the event log (an email, as elsewhere in review). */
  reviewedBy: string;
  /** Review date; defaults to today in Denver. */
  reviewedOn?: string;
};

export type AppliedSessionDate = {
  eventId: string;
  revision: number;
  /** created / updated (new revision) / unchanged (copy only) / queued (saved as a draft for staff: see reason). */
  outcome: 'created' | 'updated' | 'unchanged' | 'queued';
  reason?: ReviewNote;
  /** Camp-wide events of the same kind, audience and season whose date differs: flagged 'conflict' for staff. */
  conflicts: string[];
};

/**
 * Apply one staff-reviewed per-session opening or closing date inside the
 * caller's transaction. For package H's batch review.
 *
 * Contract:
 * - `client` is a pg PoolClient with an open transaction. This function never
 *   begins, commits or rolls back; on any thrown error the caller rolls back.
 * - Call it only after staff approved the change. It publishes immediately,
 *   except a time that is ambiguous or nonexistent in the zone, which is
 *   saved as a draft with `reason` and reported as `queued`.
 * - It owns exactly one event per (camp, season, kind, audience, session):
 *   the non-withdrawn event scoped to that session alone. It never edits a
 *   camp-wide event or another session's event, and never moves a date to a
 *   replacement session. A differing camp-wide event is only flagged.
 * - Idempotent: reapplying the same values returns `unchanged` and no new
 *   revision, so a retried submission sends no reminder correction.
 * - Throws EventInvalid for bad input and EventConflict when the camp is
 *   archived or the session is archived or belongs to another camp.
 */
export async function applyReviewedRegistrationDate(client: PoolClient, input: ReviewedSessionDate): Promise<AppliedSessionDate> {
  if (!['OPENING', 'CLOSING'].includes(input.kind)) throw new EventInvalid('Only an opening or closing date can be applied.');
  if (!isCivilDate(input.localDate)) throw new EventInvalid('The date is not a date.');
  if (!Number.isInteger(input.season) || input.season < 2020 || input.season > 2100) throw new EventInvalid('The season is not a year.');
  const localTime = input.localTime || null;
  if (localTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(localTime)) throw new EventInvalid('The time must be HH:MM.');
  const audience = (input.audience ?? '').replace(/\s+/g, ' ').trim();
  if (audience.length > 60) throw new EventInvalid('The group name is too long.');
  const sourceUrl = prepLink(input.sourceUrl);
  if (!sourceUrl) throw new EventInvalid('The source must be a full http or https address.');
  const officialUrl = prepLink(input.officialUrl);
  if (officialUrl === undefined) throw new EventInvalid('The registration link must be a full http or https address.');
  if (!input.reviewedBy?.trim()) throw new EventInvalid('Say who reviewed the date.');
  const today = input.reviewedOn && isCivilDate(input.reviewedOn) ? input.reviewedOn : denverDate();

  const camp = await lockCamp(client, input.campId);
  const session = (await client.query(
    `SELECT 1 FROM "CampSchedule" WHERE id=$1 AND "campId"=$2 AND "archivedAt" IS NULL FOR SHARE`, [input.sessionId, input.campId],
  )).rows[0];
  if (!session) throw new EventConflict('The session is archived or belongs to another camp.');

  const knownZone = (await client.query<{ timeZone: string }>(
    `SELECT "timeZone" FROM "RegistrationEvent" WHERE camp=$1 AND status <> 'WITHDRAWN' ORDER BY "updatedAt" DESC LIMIT 1`, [input.campId],
  )).rows[0]?.timeZone;
  const timeZone = input.timeZone ?? knownZone ?? legacyTimeZone(camp.communitySlug);
  if (!isTimeZone(timeZone)) throw new EventInvalid('Give the provider’s time zone.');

  const existing = (await client.query<{ id: string }>(
    `SELECT e.id FROM "RegistrationEvent" e
     WHERE e.camp=$1 AND e.season=$2 AND e.kind=$3 AND e.audience=$4 AND NOT e."allSessions" AND e.status <> 'WITHDRAWN'
       AND (SELECT array_agg(session) FROM "RegistrationEventSession" WHERE event=e.id) = ARRAY[$5::text]
     ORDER BY e."createdAt" LIMIT 1 FOR UPDATE OF e`,
    [input.campId, input.season, input.kind, audience, input.sessionId],
  )).rows[0];
  const old = existing ? await lockEvent(client, input.campId, existing.id) : undefined;

  const eventInput: EventInput = {
    season: input.season, kind: input.kind, audience, localDate: input.localDate, localTime, timeZone,
    allSessions: false, sessionIds: [input.sessionId], sourceUrl, officialUrl,
  };
  const { note } = inputInstant(eventInput);
  const status = note ? (old && old.status !== 'DRAFT' ? old.status as 'PUBLISHED' | 'DISPUTED' : 'DRAFT') : 'PUBLISHED';
  // A queued time leaves a shown event as it was; staff resolve the draft or the note.
  let saved: EventRecord;
  if (note && old && old.status !== 'DRAFT') {
    await client.query(`UPDATE "RegistrationEvent" SET "reviewNote"=$2, version=version+1, "updatedAt"=now() WHERE id=$1`, [old.id, note]);
    saved = await lockEvent(client, input.campId, old.id);
  } else {
    saved = await writeEvent(client, input.campId, eventInput, status, input.reviewedBy, today, old);
  }
  await log(client, saved, 'APPLY', input.reviewedBy);

  const { rows: conflicts } = await client.query<{ id: string }>(
    `UPDATE "RegistrationEvent" SET "reviewNote"='conflict', version=version+1, "updatedAt"=now()
     WHERE camp=$1 AND season=$2 AND kind=$3 AND audience=$4 AND "allSessions" AND status IN ('PUBLISHED','DISPUTED')
       AND "localDate" <> $5::date AND "reviewNote" IS DISTINCT FROM 'conflict'
     RETURNING id`,
    [input.campId, input.season, input.kind, audience, input.localDate],
  );
  const outcome = note ? 'queued' : !old ? 'created' : saved.revision > old.revision ? 'updated' : 'unchanged';
  return { eventId: saved.id, revision: saved.revision, outcome, ...(note ? { reason: note } : {}), conflicts: conflicts.map((c) => c.id) };
}

// ---- Family reminders ----

export class ReminderRefused extends Error {}

/**
 * Turn a family's reminder for one event on or off: a week and a day before,
 * by email. Only for a published, confirmed event on a camp they saved with
 * email on, while both switches reach them. Off deletes the request, which
 * the sender rechecks before every send.
 */
export async function setReminder(viewer: RolloutViewer, eventId: string, on: boolean): Promise<boolean> {
  if (!viewer.userId) throw new ReminderRefused('Sign in to get reminders.');
  const pool = getPool();
  if (!on) {
    await pool.query('DELETE FROM "RegistrationReminder" WHERE "userId"=$1 AND event=$2', [viewer.userId, eventId]);
    return false;
  }
  const row = (await pool.query<{ campId: string; communitySlug: string; status: string; saved: boolean; email: boolean }>(
    `SELECT c.id AS "campId", c."communitySlug", e.status,
       sc.id IS NOT NULL AS saved, COALESCE(sc."notifyEmail" AND u."notifyEmail" AND u.email <> '', false) AS email
     FROM "RegistrationEvent" e JOIN "Camp" c ON c.id = e.camp
     LEFT JOIN "SavedCamp" sc ON sc."campId" = c.id AND sc."userId" = $2
     LEFT JOIN "User" u ON u.id = $2
     WHERE e.id = $1 AND ${PUBLIC_CAMP_SQL}`, [eventId, viewer.userId],
  )).rows[0];
  const scope = row && { id: row.campId, communitySlug: row.communitySlug };
  if (!row || row.status !== 'PUBLISHED'
    || !reminderAudience(registrationEventsRollout(), registrationRemindersRollout(), viewer.userId, scope!))
    throw new ReminderRefused('Reminders are not available for this date.');
  if (!row.saved) throw new ReminderRefused('Save the camp first.');
  if (!row.email) throw new ReminderRefused('Turn on email for this camp in Saved first.');
  await pool.query(
    `INSERT INTO "RegistrationReminder"("userId", event, channel, lead)
     SELECT $1, $2, 'EMAIL', lead FROM unnest(ARRAY['WEEK','DAY']) lead ON CONFLICT DO NOTHING`,
    [viewer.userId, eventId],
  );
  return true;
}

// ---- One sender per event ----

/**
 * Saved-camp recipients the legacy seven-day opening email must skip, so each
 * opening has one sender:
 *  - anyone the new sender already emailed about this camp's general opening
 *    on the same date (checked even with the switch off, so a rollback never
 *    repeats it);
 *  - while both switches reach them (reminderAudience), anyone on a camp with a reviewed
 *    general opening for its current season (published or disputed): the new
 *    sender owns that opening for them, and sends nothing for a disputed one.
 * Any failure (such as migration 061 not applied) skips no one.
 */
export async function legacyRecipientsToSkip(
  camp: { id: string; communitySlug: string; registrationOpenDate: string },
  userIds: string[],
  opts: { reminders?: Rollout; events?: Rollout } = {},
): Promise<Set<string>> {
  const skip = new Set<string>();
  if (!userIds.length) return skip;
  try {
    const pool = getPool();
    if (!(await pool.query<{ ok: boolean }>(`SELECT to_regclass('"RegistrationDelivery"') IS NOT NULL AS ok`)).rows[0]?.ok) return skip;
    const sent = await pool.query<{ userId: string }>(
      `SELECT DISTINCT d."userId" FROM "RegistrationDelivery" d JOIN "RegistrationEvent" e ON e.id = d.event
       WHERE e.camp=$1 AND e.kind='OPENING' AND e.audience='' AND e."allSessions" AND e."localDate"=$2::date AND d.status='SENT'
         AND d.lead IN ('WEEK','FIX') AND d."userId" = ANY($3::text[])`,
      [camp.id, camp.registrationOpenDate, userIds],
    );
    for (const row of sent.rows) skip.add(row.userId);
    const reminders = opts.reminders ?? registrationRemindersRollout();
    const events = opts.events ?? registrationEventsRollout();
    const reached = userIds.filter((id) => reminderAudience(events, reminders, id, camp));
    if (reached.length) {
      const owned = await pool.query(
        `SELECT 1 FROM "RegistrationEvent" e JOIN "Camp" c ON c.id = e.camp
         WHERE e.camp=$1 AND e.kind='OPENING' AND e.audience='' AND e."allSessions" AND e.status IN ('PUBLISHED','DISPUTED')
           AND e.season >= GREATEST(registration_season((now() AT TIME ZONE 'America/Denver')::date, c."campTypes", c."campType"::text), COALESCE(c."registrationSeason", 0))
         LIMIT 1`, [camp.id],
      );
      if (owned.rows.length) for (const id of reached) skip.add(id);
    }
  } catch (err) {
    console.error('[registration-events] legacy reconcile failed', err instanceof Error ? err.message : err);
  }
  return skip;
}
