/**
 * Registration reminder delivery (roadmap package D). Runs from the existing
 * daily notify job, after the legacy seven-day opening email, and does
 * nothing unless both CAMPFIT_REGISTRATION_EVENTS and
 * CAMPFIT_REGISTRATION_REMINDERS are on (staff or on).
 *
 * One run:
 *   1. plan    — insert a ledger row for each due (account, event, revision,
 *                channel, lead). Explicit requests only, plus the saved-camp
 *                email consent for a general opening's week reminder (the
 *                one the legacy job would otherwise send). A week reminder
 *                the legacy job already sent is recorded as skipped.
 *                Earlier recipients of a changed schedule get one correction
 *                per revision.
 *   2. cancel  — pending rows for an old revision, or a disputed or withdrawn
 *                event, are cancelled before anything is grouped.
 *   3. group   — each account's pending rows become one email batch with a
 *                stored payload. Its ID is the mail provider's idempotency
 *                key.
 *   4. send    — claim one batch at a time (row lock + lease, so overlapping
 *                runs never claim the same batch), recheck every row's
 *                consent, rollout and freshness, then send the stored
 *                payload. A failure keeps the batch for a capped retry with
 *                the same key and payload, so a timeout after the provider
 *                accepted it cannot produce a second email.
 * Rollback (switch off) leaves the ledger as it is.
 */
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { PUBLIC_CAMP_SQL, PUBLIC_NAME_SQL } from './public-camp';
import {
  civilToday,
  eventState,
  LEADS,
  reminderDue,
  reminderStillUseful,
  type EventKind,
  type Lead,
} from './registration-events';
import { registrationEventsRollout, registrationRemindersRollout, reminderAudience } from './registration-events-repository';
import { addDays } from './registration-prep';
import type { Rollout } from './rollout';
import { denverDate } from './types';

export const MAX_ATTEMPTS = 4;
const LEASE_MINUTES = 10;
const SEND_TIMEOUT_MS = 15000;

export type ReminderItem = {
  eventId: string;
  kind: EventKind;
  audience: string;
  localDate: string;
  localTime: string | null;
  timeZone: string;
  startsAt: string | null;
  campName: string;
  campUrl: string;
  officialUrl: string | null;
  sessions: string[];
  /** A correction to an earlier reminder for this event. */
  correction: boolean;
  /** The event is now disputed or withdrawn: tell the family to check with the provider. */
  unconfirmed: boolean;
};
export type ReminderPayload = { to: string; items: ReminderItem[] };
/** Resolves when the provider accepted the email; 'logged' when a dry-run transport sent nothing. */
export type SendReminders = (payload: ReminderPayload, idempotencyKey: string) => Promise<void | 'logged'>;

export type ReminderRun = {
  planned: number;
  corrections: number;
  cancelled: number;
  batches: number;
  sent: number;
  failed: number;
  skipped: number;
};

type Opts = { now?: Date; send?: SendReminders; reminders?: Rollout; events?: Rollout };

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const deliveryId = (userId: string, eventId: string, revision: number, lead: Lead | 'FIX') =>
  'rd-' + sha([userId, eventId, revision, 'EMAIL', lead]).slice(0, 40);
export const batchId = (userId: string, deliveryIds: string[]) =>
  'campfit-registration-' + sha([userId, ...[...deliveryIds].sort()]).slice(0, 40);

/** Everything a freshness check needs for one ledger row. */
type MemberRow = {
  id: string; userId: string; event: string; lead: Lead | 'FIX'; revision: number; status: string; reason: string | null; batch: string | null;
  eventRevision: number; eventStatus: string; kind: EventKind; audience: string; allSessions: boolean; season: number;
  localDate: string; localTime: string | null; startsAt: Date | null; timeZone: string; officialUrl: string | null;
  sessionIds: string[]; campId: string; communitySlug: string; campType: string; campTypes: string[] | null;
  registrationSeason: number | null; public: boolean; campName: string; campSlug: string;
  email: string | null; userEmailOn: boolean | null; campEmailOn: boolean | null; subscribed: boolean;
};

const MEMBER_SQL = `
  SELECT d.id, d."userId", d.event, d.lead, d.revision, d.status, d.reason, d.batch,
    e.revision AS "eventRevision", e.status AS "eventStatus", e.kind, e.audience, e."allSessions", e.season,
    e."localDate"::text AS "localDate", to_char(e."localTime", 'HH24:MI') AS "localTime", e."startsAt", e."timeZone",
    e."officialUrl", COALESCE((SELECT array_agg(l.session) FROM "RegistrationEventSession" l WHERE l.event = e.id), '{}') AS "sessionIds",
    c.id AS "campId", c."communitySlug", c."campType", c."campTypes", c."registrationSeason", (${PUBLIC_CAMP_SQL}) AS public,
    ${PUBLIC_NAME_SQL} AS "campName", c.slug AS "campSlug",
    u.email, u."notifyEmail" AS "userEmailOn", sc."notifyEmail" AS "campEmailOn",
    EXISTS (SELECT FROM "RegistrationReminder" r WHERE r."userId" = d."userId" AND r.event = d.event
      AND r.channel = 'EMAIL' AND (d.lead = 'FIX' OR r.lead = d.lead)) AS subscribed
  FROM "RegistrationDelivery" d
  JOIN "RegistrationEvent" e ON e.id = d.event
  JOIN "Camp" c ON c.id = e.camp
  JOIN "User" u ON u.id = d."userId"
  LEFT JOIN "SavedCamp" sc ON sc."userId" = d."userId" AND sc."campId" = e.camp`;

async function liveSessions(client: Pick<PoolClient, 'query'>, campIds: string[], today: string) {
  const { rows } = await client.query<{ campId: string; id: string }>(
    `SELECT "campId", id FROM "CampSchedule" WHERE "campId" = ANY($1::text[]) AND "archivedAt" IS NULL
       AND COALESCE("endDate","startDate") >= $2::date AND "startDate" > DATE '1970-01-01'`, [campIds, today],
  );
  const out = new Map<string, Set<string>>();
  for (const row of rows) (out.get(row.campId) ?? out.set(row.campId, new Set()).get(row.campId)!).add(row.id);
  return out;
}

const generalOpening = (row: Pick<MemberRow, 'kind' | 'audience' | 'allSessions'>) =>
  row.kind === 'OPENING' && row.audience === '' && row.allSessions;

/**
 * Why this row must not be sent now, or null when it may. Rechecked when
 * grouping and again immediately before sending.
 */
export function staleReason(
  row: MemberRow,
  ctx: { now: Date; reminders: Rollout; events: Rollout; sessions: ReadonlySet<string>; to?: string },
): string | null {
  if (!row.public) return 'listing';
  if (row.revision !== row.eventRevision) return 'changed';
  const today = civilToday(row.timeZone, ctx.now);
  const state = eventState(
    { status: row.eventStatus as 'PUBLISHED', season: row.season, allSessions: row.allSessions, sessionIds: row.sessionIds },
    { id: row.campId, communitySlug: row.communitySlug, campType: row.campType as never, campTypes: (row.campTypes ?? []) as never, registrationSeason: row.registrationSeason },
    ctx.sessions, denverDate(ctx.now),
  );
  if (row.lead === 'FIX') {
    if (!['live', 'disputed', 'withdrawn'].includes(state)) return 'scope';
  } else {
    if (state !== 'live') return state === 'disputed' ? 'disputed' : 'changed';
    if (row.localTime && !row.startsAt) return 'time';
  }
  if (!reminderStillUseful(row.lead, row.localDate, today)) return 'passed';
  if (!reminderAudience(ctx.events, ctx.reminders, row.userId, { id: row.campId, communitySlug: row.communitySlug })) return 'audience';
  if (!row.email || !row.userEmailOn) return 'consent';
  if (row.campEmailOn === null) return 'unsaved';
  if (!row.campEmailOn) return 'consent';
  // A general opening's week reminder (and its correction) rides on the saved camp's email consent.
  if (!row.subscribed && !((row.lead === 'WEEK' || row.lead === 'FIX') && generalOpening(row))) return 'consent';
  if (ctx.to !== undefined && ctx.to !== row.email) return 'email';
  return null;
}

function item(row: MemberRow): ReminderItem {
  return {
    eventId: row.event, kind: row.kind, audience: row.audience, localDate: row.localDate, localTime: row.localTime,
    timeZone: row.timeZone, startsAt: row.startsAt ? new Date(row.startsAt).toISOString() : null,
    campName: row.campName,
    campUrl: `https://camp.fit/c/${encodeURIComponent(row.communitySlug)}/camps/${encodeURIComponent(row.campSlug)}`,
    officialUrl: row.officialUrl, sessions: [], correction: row.lead === 'FIX',
    unconfirmed: row.eventStatus !== 'PUBLISHED',
  };
}

/** One email's items: one per event, a correction winning over a reminder, date order. */
export function payloadItems(rows: MemberRow[], labels: Map<string, string>): ReminderItem[] {
  const byEvent = new Map<string, ReminderItem>();
  for (const row of rows) {
    const next = { ...item(row), sessions: row.allSessions ? [] : row.sessionIds.map((id) => labels.get(id) ?? '').filter(Boolean).sort() };
    const prior = byEvent.get(row.event);
    if (!prior || (next.correction && !prior.correction)) byEvent.set(row.event, next);
  }
  return [...byEvent.values()].sort((a, b) => a.localDate.localeCompare(b.localDate)
    || (a.startsAt ?? '\uffff').localeCompare(b.startsAt ?? '\uffff') || a.campName.localeCompare(b.campName)
    || a.audience.localeCompare(b.audience));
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

type PlanEvent = {
  id: string; campId: string; communitySlug: string; kind: EventKind; audience: string; allSessions: boolean;
  revision: number; status: string; season: number; localDate: string; localTime: string | null; startsAt: Date | null;
  timeZone: string; sessionIds: string[]; campType: string; campTypes: string[] | null; registrationSeason: number | null;
};

/** Step 1: ledger rows for every due reminder and every owed correction. */
async function plan(now: Date, reminders: Rollout, eventsRollout: Rollout) {
  const pool = getPool();
  const denver = denverDate(now);
  const { rows: events } = await pool.query<PlanEvent>(
    `SELECT e.id, e.camp AS "campId", c."communitySlug", e.kind, e.audience, e."allSessions", e.revision, e.status, e.season,
       e."localDate"::text AS "localDate", to_char(e."localTime", 'HH24:MI') AS "localTime", e."startsAt", e."timeZone",
       COALESCE((SELECT array_agg(l.session) FROM "RegistrationEventSession" l WHERE l.event = e.id), '{}') AS "sessionIds",
       c."campType", c."campTypes", c."registrationSeason"
     FROM "RegistrationEvent" e JOIN "Camp" c ON c.id = e.camp
     WHERE ${PUBLIC_CAMP_SQL} AND e.status IN ('PUBLISHED','DISPUTED','WITHDRAWN') AND e."localDate" >= $1::date
       AND (e."localDate" <= $2::date OR EXISTS (
         SELECT FROM "RegistrationDelivery" d WHERE d.event = e.id AND d.status = 'SENT' AND d.lead <> 'FIX'))`,
    [addDays(denver, -1), addDays(denver, 8)],
  );
  if (!events.length) return { planned: 0, corrections: 0, skipped: 0 };
  const sessions = await liveSessions(pool, [...new Set(events.map((e) => e.campId))], denver);
  const live = new Map<string, PlanEvent>();
  const due: { event: PlanEvent; lead: Lead }[] = [];
  for (const e of events) {
    const state = eventState({ status: e.status as 'PUBLISHED', season: e.season, allSessions: e.allSessions, sessionIds: e.sessionIds },
      { id: e.campId, communitySlug: e.communitySlug, campType: e.campType as never, campTypes: (e.campTypes ?? []) as never, registrationSeason: e.registrationSeason },
      sessions.get(e.campId) ?? new Set(), denver);
    live.set(e.id, e);
    if (state !== 'live' || (e.localTime && !e.startsAt)) continue;
    const today = civilToday(e.timeZone, now);
    for (const lead of LEADS) if (reminderDue(lead, e.localDate, today)) due.push({ event: e, lead });
  }

  const ids = events.map((e) => e.id);
  const general = events.filter(generalOpening).map((e) => e.id);
  // Who asked: explicit requests (any lead), plus saved-camp email consent for a general opening.
  const { rows: asked } = await pool.query<{ event: string; lead: Lead | 'ANY'; userId: string }>(
    `SELECT r.event, r.lead, r."userId" FROM "RegistrationReminder" r
       JOIN "RegistrationEvent" e ON e.id = r.event
       JOIN "User" u ON u.id = r."userId" AND u."notifyEmail" AND u.email <> ''
       JOIN "SavedCamp" sc ON sc."userId" = r."userId" AND sc."campId" = e.camp AND sc."notifyEmail"
     WHERE r.event = ANY($1::text[]) AND r.channel = 'EMAIL'
     UNION
     SELECT e.id, 'ANY', sc."userId" FROM "RegistrationEvent" e
       JOIN "SavedCamp" sc ON sc."campId" = e.camp AND sc."notifyEmail"
       JOIN "User" u ON u.id = sc."userId" AND u."notifyEmail" AND u.email <> ''
     WHERE e.id = ANY($2::text[])`,
    [ids, general],
  );
  const reach = (userId: string, e: PlanEvent) => reminderAudience(eventsRollout, reminders, userId, { id: e.campId, communitySlug: e.communitySlug });

  const rows: { id: string; u: string; e: string; r: number; l: string; general: boolean; camp: string; d: string }[] = [];
  for (const { event, lead } of due) {
    for (const a of asked) {
      if (a.event !== event.id || !(a.lead === lead || (a.lead === 'ANY' && lead === 'WEEK')) || !reach(a.userId, event)) continue;
      rows.push({ id: deliveryId(a.userId, event.id, event.revision, lead), u: a.userId, e: event.id, r: event.revision, l: lead,
        general: generalOpening(event), camp: event.campId, d: event.localDate });
    }
  }

  // Corrections: earlier recipients of an older revision, or of a now disputed or withdrawn date.
  const { rows: owed } = await pool.query<{ userId: string; event: string }>(
    `SELECT DISTINCT d."userId", d.event FROM "RegistrationDelivery" d JOIN "RegistrationEvent" e ON e.id = d.event
     WHERE d.event = ANY($1::text[]) AND d.status = 'SENT' AND d.lead <> 'FIX'
       AND (d.revision < e.revision OR (e.status IN ('DISPUTED','WITHDRAWN') AND d.revision = e.revision))
       AND NOT EXISTS (SELECT FROM "RegistrationDelivery" f
         WHERE f."userId" = d."userId" AND f.event = d.event AND f.lead = 'FIX' AND f.revision = e.revision)`,
    [ids],
  );
  let corrections = 0;
  for (const o of owed) {
    const event = live.get(o.event)!;
    if (event.localDate < civilToday(event.timeZone, now) || !reach(o.userId, event)) continue;
    if (!asked.some((a) => a.event === o.event && a.userId === o.userId)) continue;
    rows.push({ id: deliveryId(o.userId, o.event, event.revision, 'FIX'), u: o.userId, e: o.event, r: event.revision, l: 'FIX',
      general: generalOpening(event), camp: event.campId, d: event.localDate });
    corrections++;
  }
  if (!rows.length) return { planned: 0, corrections: 0, skipped: 0 };
  // A general opening's week reminder the legacy job already sent stays with the legacy sender.
  const inserted = await pool.query(
    `INSERT INTO "RegistrationDelivery"(id, "userId", event, revision, channel, lead, status, reason)
     SELECT x.id, x.u, x.e, x.r, 'EMAIL', x.l, CASE WHEN legacy THEN 'SKIPPED' ELSE 'PENDING' END, CASE WHEN legacy THEN 'legacy' END
     FROM jsonb_to_recordset($1::jsonb) AS x(id text, u text, e text, r int, l text, general boolean, camp text, d text),
     LATERAL (SELECT x.l = 'WEEK' AND x.general AND EXISTS (
       SELECT FROM "Notification" n WHERE n."userId" = x.u AND n."campId" = x.camp AND n.type = 'REGISTRATION_OPENS'
         AND n.status = 'SENT' AND n.body = 'Registration opens ' || x.d) AS legacy) l
     ON CONFLICT DO NOTHING
     RETURNING status`,
    [JSON.stringify(rows)],
  );
  const skipped = inserted.rows.filter((r: { status: string }) => r.status === 'SKIPPED').length;
  return { planned: inserted.rows.length - skipped, corrections, skipped };
}

/** Step 2: pending rows for an old revision or a no-longer-published event never go out. */
async function cancelStale() {
  const { rowCount } = await getPool().query(
    `UPDATE "RegistrationDelivery" d SET status = 'CANCELLED', reason = 'changed'
     FROM "RegistrationEvent" e
     WHERE e.id = d.event AND d.status IN ('PENDING','FAILED')
       AND (d.revision <> e.revision OR (d.lead <> 'FIX' AND e.status <> 'PUBLISHED'))`,
  );
  return rowCount ?? 0;
}

async function members(client: Pick<PoolClient, 'query'>, where: string, params: unknown[]) {
  return (await client.query<MemberRow>(`${MEMBER_SQL} WHERE ${where}`, params)).rows;
}

async function labelsFor(client: Pick<PoolClient, 'query'>, sessionIds: string[]) {
  if (!sessionIds.length) return new Map<string, string>();
  const { rows } = await client.query<{ id: string; label: string }>('SELECT id, label FROM "CampSchedule" WHERE id = ANY($1::text[])', [sessionIds]);
  return new Map(rows.map((r) => [r.id, r.label]));
}

/** Step 3: one batch per account for its pending rows, with the payload stored. */
async function group(now: Date, reminders: Rollout, events: Rollout) {
  return inTransaction(async (client) => {
    const { rows: locked } = await client.query<{ id: string }>(
      `SELECT id FROM "RegistrationDelivery" WHERE status = 'PENDING' AND batch IS NULL ORDER BY "userId", id FOR UPDATE SKIP LOCKED`,
    );
    if (!locked.length) return { batches: 0, cancelled: 0 };
    const rows = await members(client, 'd.id = ANY($1::text[])', [locked.map((r) => r.id)]);
    const sessions = await liveSessions(client, [...new Set(rows.map((r) => r.campId))], denverDate(now));
    const labels = await labelsFor(client, rows.flatMap((r) => r.sessionIds));
    let cancelled = 0;
    const byUser = new Map<string, MemberRow[]>();
    for (const row of rows) {
      const reason = staleReason(row, { now, reminders, events, sessions: sessions.get(row.campId) ?? new Set() });
      if (reason) {
        await client.query(`UPDATE "RegistrationDelivery" SET status = 'CANCELLED', reason = $2 WHERE id = $1`, [row.id, reason]);
        cancelled++;
        continue;
      }
      (byUser.get(row.userId) ?? byUser.set(row.userId, []).get(row.userId)!).push(row);
    }
    let batches = 0;
    for (const [userId, list] of byUser) {
      const id = batchId(userId, list.map((r) => r.id));
      const payload: ReminderPayload = { to: list[0].email!, items: payloadItems(list, labels) };
      await client.query(
        `INSERT INTO "RegistrationDeliveryBatch"(id, "userId", payload, status) VALUES ($1, $2, $3, 'PENDING') ON CONFLICT (id) DO NOTHING`,
        [id, userId, JSON.stringify(payload)],
      );
      await client.query(`UPDATE "RegistrationDelivery" SET batch = $2 WHERE id = ANY($1::text[])`, [list.map((r) => r.id), id]);
      batches++;
    }
    return { batches, cancelled };
  });
}

type Claimed = { id: string; userId: string; payload: ReminderPayload; attempts: number };

/** Claim the next due batch: row lock now, lease afterwards, so an overlapping run skips it. */
async function claim(now: Date): Promise<Claimed | null> {
  const { rows } = await getPool().query<Claimed>(
    `UPDATE "RegistrationDeliveryBatch" b SET "claimedAt" = $1, attempts = attempts + 1
     WHERE id = (SELECT id FROM "RegistrationDeliveryBatch"
       WHERE status IN ('PENDING','FAILED') AND attempts < $2
         AND ("claimedAt" IS NULL OR "claimedAt" < $1::timestamptz - make_interval(mins => $3))
       ORDER BY "createdAt", id FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING id, "userId", payload, attempts`,
    [now, MAX_ATTEMPTS, LEASE_MINUTES],
  );
  return rows[0] ?? null;
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Mail send timed out')), ms);
    work.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

/** Step 4: recheck and send claimed batches. Returns whether any batch was superseded and needs regrouping. */
async function deliver(now: Date, reminders: Rollout, events: Rollout, send: SendReminders, totals: ReminderRun) {
  const pool = getPool();
  let superseded = false;
  for (let batch = await claim(now); batch; batch = await claim(now)) {
    // Every row the stored payload covers, whatever its status: a row cancelled
    // since grouping (cancelStale, a withdrawn date) makes the payload unsendable.
    const rows = await members(pool, `d.batch = $1`, [batch.id]);
    const sessions = await liveSessions(pool, [...new Set(rows.map((r) => r.campId))], denverDate(now));
    const covered = new Set(batch.payload.items.map((i) => i.eventId));
    const stale = rows.map((row) => [row, !['PENDING', 'FAILED'].includes(row.status) ? (row.reason ?? 'changed')
      : staleReason(row, { now, reminders, events, sessions: sessions.get(row.campId) ?? new Set(), to: batch.payload.to })] as const)
      .filter(([, reason]) => reason);
    const exact = rows.length > 0 && [...covered].every((id) => rows.some((r) => r.event === id))
      && rows.every((r) => covered.has(r.event));
    if (!exact || stale.length) {
      // The stored payload no longer matches what may be sent. Never send it.
      // A batch never attempted is regrouped without the stale rows. One
      // already attempted may have been accepted, so regrouping under a new
      // key could repeat it: its other rows are cancelled as uncertain.
      const attempted = batch.attempts > 1;
      const open = rows.filter((r) => ['PENDING', 'FAILED'].includes(r.status));
      await inTransaction(async (client) => {
        for (const [row, reason] of stale)
          await client.query(`UPDATE "RegistrationDelivery" SET status = 'CANCELLED', reason = $2 WHERE id = $1 AND status IN ('PENDING','FAILED')`, [row.id, reason]);
        if (attempted) {
          await client.query(`UPDATE "RegistrationDelivery" SET status = 'CANCELLED', reason = 'uncertain' WHERE batch = $1 AND status IN ('PENDING','FAILED')`, [batch.id]);
        } else {
          await client.query(`UPDATE "RegistrationDelivery" SET status = 'PENDING', batch = NULL WHERE batch = $1 AND status IN ('PENDING','FAILED')`, [batch.id]);
        }
        await client.query(`UPDATE "RegistrationDeliveryBatch" SET status = 'SUPERSEDED' WHERE id = $1`, [batch.id]);
      });
      totals.cancelled += attempted ? open.length : open.filter((r) => stale.some(([s]) => s.id === r.id)).length;
      superseded ||= !attempted;
      continue;
    }
    let result: void | 'logged';
    try {
      result = await withTimeout(send(batch.payload, batch.id), SEND_TIMEOUT_MS);
    } catch (err) {
      const message = (err instanceof Error ? err.message : 'Send failed').slice(0, 200);
      await pool.query(`UPDATE "RegistrationDeliveryBatch" SET status = 'FAILED', error = $2 WHERE id = $1`, [batch.id, message]);
      await pool.query(`UPDATE "RegistrationDelivery" SET status = 'FAILED' WHERE batch = $1 AND status IN ('PENDING','FAILED')`, [batch.id]);
      totals.failed++;
      continue;
    }
    if (result === 'logged') {
      // Dry run: nothing went out, so nothing counts as sent.
      await pool.query(`UPDATE "RegistrationDeliveryBatch" SET status = 'SUPERSEDED', error = 'dry run' WHERE id = $1`, [batch.id]);
      await pool.query(`UPDATE "RegistrationDelivery" SET status = 'SKIPPED', reason = 'dry-run' WHERE batch = $1 AND status IN ('PENDING','FAILED')`, [batch.id]);
      totals.skipped++;
      continue;
    }
    await pool.query(`UPDATE "RegistrationDeliveryBatch" SET status = 'SENT', "sentAt" = $2, error = NULL WHERE id = $1`, [batch.id, now]);
    await pool.query(`UPDATE "RegistrationDelivery" SET status = 'SENT', "sentAt" = $2 WHERE batch = $1 AND status IN ('PENDING','FAILED')`, [batch.id, now]);
    totals.sent++;
  }
  return superseded;
}

/**
 * The reminder run. Null while either switch is off: nothing is read or
 * written. `send` defaults to the Resend sender; tests pass a fake.
 */
export async function runRegistrationReminders(opts: Opts = {}): Promise<ReminderRun | null> {
  const reminders = opts.reminders ?? registrationRemindersRollout();
  const events = opts.events ?? registrationEventsRollout();
  if (reminders.mode === 'off' || events.mode === 'off') return null;
  const now = opts.now ?? new Date();
  const send = opts.send ?? (await import('./notifications/registration-reminder-email')).sendRegistrationReminders;
  const totals: ReminderRun = { planned: 0, corrections: 0, cancelled: 0, batches: 0, sent: 0, failed: 0, skipped: 0 };
  const planned = await plan(now, reminders, events);
  totals.planned = planned.planned;
  totals.corrections = planned.corrections;
  totals.skipped = planned.skipped;
  totals.cancelled += await cancelStale();
  for (let pass = 0; pass < 2; pass++) {
    const grouped = await group(now, reminders, events);
    totals.batches += grouped.batches;
    totals.cancelled += grouped.cancelled;
    if (!(await deliver(now, reminders, events, send, totals))) break;
  }
  return totals;
}
