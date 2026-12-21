/**
 * Session availability storage, ingestion, watches and alert delivery
 * (rules in lib/session-availability.ts, schema in migration 065).
 *
 * Nothing here reads or writes while its switch is off, so the switches can
 * ship before the migration. Family reads fail closed: a camp page never
 * breaks for want of a status.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { evaluateAdminAccess, isConfiguredAdmin } from './admin/access';
import { getPool } from './db';
import { PUBLIC_CAMP_SQL } from './public-camp';
import { ANONYMOUS, inRolloutScope, rolloutPreview, rolloutShows, type RolloutViewer } from './rollout';
import { createGuardedFetch } from './security/egress-url-policy';
import {
  alertableSource,
  ALERT_REFRESH_LIMIT_MINUTES,
  availabilitySwitches,
  chipKind,
  decide,
  deliveryVerdict,
  isAvailabilityStatus,
  mapStatus,
  MAX_ATTEMPTS,
  nextFetchDelayMinutes,
  parseFeed,
  SHADOW_DAYS,
  type AvailabilityStatus,
  type AvailabilitySwitches,
  type DeliveryVerdict,
  type Projection,
  type SessionAvailabilityView,
  type SourceRow,
} from './session-availability';
import { createClient } from './supabase/server';

export class AvailabilityInvalid extends Error {}
export class AvailabilityConflict extends Error {}

const query = <T extends object = Record<string, unknown>>(sql: string, params: unknown[] = [], client?: PoolClient) =>
  (client ?? getPool()).query<T & Record<string, unknown>>(sql, params);

async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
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

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : new Date(String(v)).toISOString());

// ── Viewer ───────────────────────────────────────────────────────────────────

/** Staff (admin or any moderator) and the account ID, from one auth read. */
export async function availabilityViewer(known?: { id: string; email?: string | null } | null): Promise<RolloutViewer> {
  try {
    const user = known === undefined ? (await (await createClient()).auth.getUser()).data.user : known;
    if (!user?.id) return ANONYMOUS;
    const [admin, assignments] = await Promise.all([
      query<{ isAdmin: boolean }>('SELECT "isAdmin" FROM "User" WHERE id=$1', [user.id]),
      query<{ communitySlug: string; role: 'ADMIN' | 'MODERATOR' }>(
        'SELECT "communitySlug", role FROM "CommunityModeratorAssignment" WHERE "userId"=$1', [user.id]),
    ]);
    const access = evaluateAdminAccess({
      userId: user.id, email: user.email ?? '',
      isAdmin: isConfiguredAdmin(user.email ?? '') || admin.rows[0]?.isAdmin === true,
      assignments: assignments.rows, allowModerator: true,
    });
    return { staff: 'access' in access, userId: user.id };
  } catch {
    return ANONYMOUS;
  }
}

// ── What families see ────────────────────────────────────────────────────────

export type CampAvailability = {
  views: Record<string, SessionAvailabilityView>;
  preview: boolean;
  /** Present when this viewer may watch sessions on this listing. */
  alerts: null | { signedIn: boolean; watches: Record<string, 'ACTIVE' | 'PAUSED'> };
  now: string;
};

/**
 * Observed status for a listing's sessions, or null when the display switch
 * is off, the listing is out of scope, nothing is tracked or a read fails.
 */
export async function sessionAvailabilityFor(
  camp: { id: string; communitySlug: string },
  sessionIds: string[],
  viewer: RolloutViewer | (() => Promise<RolloutViewer>) = ANONYMOUS,
  opts: { switches?: AvailabilitySwitches; now?: Date } = {},
): Promise<CampAvailability | null> {
  const switches = opts.switches ?? availabilitySwitches();
  const now = opts.now ?? new Date();
  if (switches.display.mode === 'off' || !sessionIds.length) return null;
  try {
    const { rows } = await query<{ session: string; status: AvailabilityStatus; observedAt: Date; expiresAt: Date;
      refreshMinutes: number | null; kind: string; state: string }>(
      `SELECT a.session, a.status, a."observedAt", a."expiresAt", src."refreshMinutes", src.kind, src.state
         FROM "SessionAvailability" a
         JOIN "AvailabilitySource" src ON src.id = a.source AND src.state <> 'PAUSED'
         JOIN "CampSchedule" s ON s.id = a.session AND s."archivedAt" IS NULL
         JOIN "Camp" c ON c.id = s."campId"
        WHERE a.session = ANY($1::text[]) AND c.id = $2 AND ${PUBLIC_CAMP_SQL}
          AND session_availability_revision(s) = a.revision`,
      [sessionIds, camp.id],
    );
    if (!rows.length) return null;
    let who = typeof viewer === 'function' ? null : viewer;
    const resolve = async () => (who ??= await (viewer as () => Promise<RolloutViewer>)());
    // Ask who is looking only when the answer changes what is shown.
    if (!rolloutShows(switches.display, ANONYMOUS, camp) || switches.alerts.mode !== 'off' || rows.some((r) => r.state === 'TEST')) await resolve();
    const seen = who ?? ANONYMOUS;
    if (!rolloutShows(switches.display, seen, camp)) return null;
    const views: Record<string, SessionAvailabilityView> = {};
    for (const r of rows) {
      // A source in test is unvalidated: staff see it as a preview, families never.
      if (r.state === 'TEST' && !seen.staff) continue;
      views[r.session] = {
        kind: chipKind(r.status, iso(r.expiresAt)!, now), observedAt: iso(r.observedAt)!, checkEvery: r.refreshMinutes,
        alertable: r.state !== 'TEST' && alertableSource(r), test: r.state === 'TEST',
      };
    }
    if (!Object.keys(views).length) return null;
    let alerts: CampAvailability['alerts'] = null;
    if (rolloutShows(switches.alerts, seen, camp)) {
      const watches: Record<string, 'ACTIVE' | 'PAUSED'> = {};
      if (seen.userId) {
        const w = await query<{ session: string; state: 'ACTIVE' | 'PAUSED' }>(
          `SELECT session, state FROM "SessionWatch" WHERE "userId"=$1 AND session = ANY($2::text[])
             AND state IN ('ACTIVE','PAUSED') AND "expiresAt" > $3`, [seen.userId, Object.keys(views), now]);
        for (const row of w.rows) watches[row.session] = row.state;
      }
      alerts = { signedIn: Boolean(seen.userId), watches };
    }
    return { views, preview: rolloutPreview(switches.display, seen, camp), alerts, now: now.toISOString() };
  } catch (err) {
    console.error('[availability] read failed', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Listings whose fresh, family-visible sessions show more than one state,
 * for a small "mixed" mark on cards. One query for the whole page, only
 * while the display switch is fully on, and never per card or per viewer.
 */
export async function mixedAvailabilityFor(camps: Array<{ id: string; communitySlug: string }>,
  opts: { switches?: AvailabilitySwitches; now?: Date } = {}): Promise<Set<string>> {
  const switches = opts.switches ?? availabilitySwitches();
  const ids = camps.filter((c) => inRolloutScope(switches.display, c)).map((c) => c.id);
  if (switches.display.mode !== 'on' || !ids.length) return new Set();
  try {
    const { rows } = await query<{ camp: string }>(
      `SELECT c.id AS camp
         FROM "SessionAvailability" a
         JOIN "AvailabilitySource" src ON src.id = a.source AND src.state = 'ACTIVE'
         JOIN "CampSchedule" s ON s.id = a.session AND s."archivedAt" IS NULL
         JOIN "Camp" c ON c.id = s."campId"
        WHERE c.id = ANY($1::text[]) AND ${PUBLIC_CAMP_SQL} AND a."expiresAt" > $2
          AND a.status <> 'UNKNOWN' AND session_availability_revision(s) = a.revision
        GROUP BY c.id HAVING count(DISTINCT a.status) > 1`, [ids, opts.now ?? new Date()]);
    return new Set(rows.map((r) => r.camp));
  } catch (err) {
    console.error('[availability] card read failed', err instanceof Error ? err.message : err);
    return new Set();
  }
}

// ── Watches ──────────────────────────────────────────────────────────────────

export type WatchAction = 'watch' | 'pause' | 'resume' | 'stop';

/** A family's watch on one supported session. Returns the resulting state. */
export async function setWatch(
  viewer: RolloutViewer, sessionId: string, action: WatchAction,
  opts: { switches?: AvailabilitySwitches; now?: Date } = {},
): Promise<'ACTIVE' | 'PAUSED' | 'STOPPED'> {
  const switches = opts.switches ?? availabilitySwitches();
  const now = opts.now ?? new Date();
  if (!viewer.userId) throw new AvailabilityInvalid('Sign in first.');
  if (action !== 'watch') {
    const state = action === 'pause' ? 'PAUSED' : action === 'resume' ? 'ACTIVE' : 'STOPPED';
    const { rows } = await query<{ state: string }>(
      `UPDATE "SessionWatch" SET state=$3, "changedAt"=$4
        WHERE "userId"=$1 AND session=$2 AND state <> 'STOPPED' AND state <> $3 AND ($3 <> 'ACTIVE' OR "expiresAt" > $4)
        RETURNING state`, [viewer.userId, sessionId, state, now]);
    if (rows.length) return state;
    // No change: already in that state, stopped, or ended.
    const current = await query<{ state: 'ACTIVE' | 'PAUSED' | 'STOPPED'; expiresAt: Date }>(
      `SELECT state, "expiresAt" FROM "SessionWatch" WHERE "userId"=$1 AND session=$2`, [viewer.userId, sessionId]);
    const was = current.rows[0];
    if (action === 'resume' && (!was || was.state === 'STOPPED' || was.expiresAt.getTime() <= now.getTime()))
      throw new AvailabilityInvalid('This alert has ended.');
    return was?.state ?? 'STOPPED';
  }
  // The session's first day at local midnight in the source's time zone: a reopening after that is moot.
  const { rows } = await query<{ campId: string; communitySlug: string; startDate: string; expiresAt: Date | null }>(
    `SELECT c.id AS "campId", c."communitySlug", s."startDate"::text AS "startDate",
            (SELECT s."startDate"::timestamp AT TIME ZONE src."timeZone"
               FROM "AvailabilityBinding" b JOIN "AvailabilitySource" src ON src.id=b.source
              WHERE b.session=s.id AND b.state='ACTIVE' AND src.state = 'ACTIVE' AND src.kind = 'FEED'
                AND src."refreshMinutes" < ${ALERT_REFRESH_LIMIT_MINUTES}
                AND b.revision = session_availability_revision(s)) AS "expiresAt"
       FROM "CampSchedule" s JOIN "Camp" c ON c.id=s."campId"
      WHERE s.id=$1 AND s."archivedAt" IS NULL AND ${PUBLIC_CAMP_SQL}`, [sessionId]);
  const s = rows[0];
  if (!s || !s.expiresAt) throw new AvailabilityInvalid('Alerts are not available for this session.');
  const scope = { id: s.campId, communitySlug: s.communitySlug };
  if (!rolloutShows(switches.alerts, viewer, scope) || !rolloutShows(switches.display, viewer, scope))
    throw new AvailabilityInvalid('Alerts are not available for this session.');
  if (s.expiresAt.getTime() <= now.getTime()) throw new AvailabilityInvalid('This session has started.');
  const { rows: saved } = await query<{ state: 'ACTIVE' }>(
    `INSERT INTO "SessionWatch"(id, "userId", session, season, token, "expiresAt", "createdAt", "changedAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
     ON CONFLICT ("userId", session, channel) DO UPDATE
       SET state='ACTIVE', "expiresAt"=EXCLUDED."expiresAt",
           "changedAt"=CASE WHEN "SessionWatch".state='ACTIVE' THEN "SessionWatch"."changedAt" ELSE EXCLUDED."changedAt" END
     RETURNING state`,
    [randomUUID(), viewer.userId, sessionId, Number(s.startDate.slice(0, 4)), randomBytes(24).toString('hex'), s.expiresAt, now],
  );
  return saved[0].state;
}

export type WatchRow = {
  session: string; state: 'ACTIVE' | 'PAUSED'; expiresAt: string;
  campName: string; campSlug: string; communitySlug: string; label: string; startDate: string; endDate: string;
};

/** The account's current watches, soonest first. */
export async function listWatches(userId: string, now = new Date()): Promise<WatchRow[]> {
  const { rows } = await query<WatchRow & { expiresAt: Date }>(
    `SELECT w.session, w.state, w."expiresAt", c.name AS "campName", c.slug AS "campSlug", c."communitySlug",
            s.label, s."startDate"::text AS "startDate", s."endDate"::text AS "endDate"
       FROM "SessionWatch" w JOIN "CampSchedule" s ON s.id=w.session JOIN "Camp" c ON c.id=s."campId"
      WHERE w."userId"=$1 AND w.state IN ('ACTIVE','PAUSED') AND w."expiresAt" > $2
      ORDER BY s."startDate", c.name LIMIT 200`, [userId, now]);
  return rows.map((r) => ({ ...r, expiresAt: iso(r.expiresAt)! }));
}

/** One-click unsubscribe from an alert email. */
export async function stopWatchByToken(token: string): Promise<boolean> {
  if (!/^[0-9a-f]{48}$/.test(token)) return false;
  const { rowCount } = await query(`UPDATE "SessionWatch" SET state='STOPPED', "changedAt"=now() WHERE token=$1 AND state <> 'STOPPED'`, [token]);
  return Boolean(rowCount);
}

// ── Sources (admins only) ────────────────────────────────────────────────────

export type SourceInput = {
  name: string; kind: 'EXPORT' | 'FEED'; authoritative: boolean;
  feedUrl: string | null; refreshMinutes: number | null; ttlMinutes: number;
  statusMap: Record<string, AvailabilityStatus>; timeZone: string;
  permissionRef: string; contact: string; camps: string[];
};

export type SourceSummary = {
  id: string; name: string; kind: 'EXPORT' | 'FEED'; state: 'TEST' | 'ACTIVE' | 'PAUSED'; authoritative: boolean;
  feedUrl: string | null; refreshMinutes: number | null; ttlMinutes: number; statusMap: Record<string, string>;
  timeZone: string; permissionRef: string; contact: string; version: number; camps: Array<{ id: string; name: string }>;
  failures: number; nextFetchAt: string | null; firstRunAt: string | null;
  lastRun: { at: string; ok: boolean; error: string | null; counts: Record<string, number> } | null;
};

export async function listSources(): Promise<SourceSummary[]> {
  const { rows } = await query<SourceSummary & { nextFetchAt: Date | null; firstRunAt: Date | null; lastRun: SourceSummary['lastRun'] }>(
    `SELECT src.id, src.name, src.kind, src.state, src.authoritative, src."feedUrl", src."refreshMinutes", src."ttlMinutes",
            src."statusMap", src."timeZone", src."permissionRef", src.contact, src.version, src.failures, src."nextFetchAt",
            COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
                        FROM "AvailabilitySourceCamp" sc JOIN "Camp" c ON c.id=sc.camp WHERE sc.source=src.id), '[]') AS camps,
            (SELECT min("startedAt") FROM "AvailabilityRun" r WHERE r.source=src.id AND r.ok AND r.kind <> 'STAFF') AS "firstRunAt",
            (SELECT jsonb_build_object('at', r."startedAt", 'ok', r.ok, 'error', r.error, 'counts', r.counts)
               FROM "AvailabilityRun" r WHERE r.source=src.id ORDER BY r."startedAt" DESC LIMIT 1) AS "lastRun"
       FROM "AvailabilitySource" src ORDER BY src.name`);
  return rows.map((r) => ({ ...r, nextFetchAt: iso(r.nextFetchAt), firstRunAt: iso(r.firstRunAt) }));
}

async function assertCampsInScope(camps: string[], switches: AvailabilitySwitches, client?: PoolClient) {
  const { rows } = await query<{ id: string; communitySlug: string }>(
    `SELECT id, "communitySlug" FROM "Camp" c WHERE id = ANY($1::text[]) AND ${PUBLIC_CAMP_SQL}`, [camps], client);
  if (rows.length !== new Set(camps).size) throw new AvailabilityInvalid('Bind only public listings.');
  if (rows.some((c) => !inRolloutScope(switches.ingest, c))) throw new AvailabilityInvalid('A listing is outside the ingestion scope.');
}

/**
 * Create a source, or edit one. Kind and feed URL never change: a different
 * feed is a different source. Any edit invalidates the source's current
 * states, and unbinding a listing retires its session bindings.
 */
export async function saveSource(input: SourceInput, by: string, edit?: { id: string; version: number },
  switches = availabilitySwitches()): Promise<string> {
  if (switches.ingest.mode === 'off') throw new AvailabilityInvalid('Ingestion is off.');
  return transaction(async (client) => {
    await assertCampsInScope(input.camps, switches, client);
    let id = edit?.id;
    if (!edit) {
      id = randomUUID();
      await client.query(
        `INSERT INTO "AvailabilitySource"(id,name,kind,authoritative,"feedUrl","refreshMinutes","ttlMinutes","statusMap","timeZone","permissionRef",contact,"createdBy")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [id, input.name, input.kind, input.authoritative, input.kind === 'FEED' ? input.feedUrl : null,
          input.kind === 'FEED' ? input.refreshMinutes : null, input.ttlMinutes, JSON.stringify(input.statusMap),
          input.timeZone, input.permissionRef, input.contact, by]);
    } else {
      const { rowCount } = await client.query(
        `UPDATE "AvailabilitySource" SET name=$3, authoritative=$4, "refreshMinutes"=CASE WHEN kind='FEED' THEN $5::int END,
                "ttlMinutes"=$6, "statusMap"=$7, "timeZone"=$8, "permissionRef"=$9, contact=$10,
                version=version+1, "updatedAt"=now()
          WHERE id=$1 AND version=$2`,
        [edit.id, edit.version, input.name, input.authoritative, input.refreshMinutes, input.ttlMinutes,
          JSON.stringify(input.statusMap), input.timeZone, input.permissionRef, input.contact]);
      if (!rowCount) throw new AvailabilityConflict('Someone else changed this source. Reload and try again.');
      // Unbound listings lose their bindings; every current state is rechecked.
      await client.query(
        `UPDATE "AvailabilityBinding" b SET state='RETIRED', "retiredAt"=now()
           FROM "CampSchedule" s WHERE b.session=s.id AND b.source=$1 AND b.state='ACTIVE' AND NOT (s."campId" = ANY($2::text[]))`,
        [edit.id, input.camps]);
      await client.query(`DELETE FROM "AvailabilitySourceCamp" WHERE source=$1 AND NOT (camp = ANY($2::text[]))`, [edit.id, input.camps]);
      await client.query(`DELETE FROM "SessionAvailability" WHERE source=$1`, [edit.id]);
    }
    await client.query(
      `INSERT INTO "AvailabilitySourceCamp"(source,camp) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`, [id, input.camps]);
    return id!;
  });
}

/**
 * The source's stop switch (PAUSED clears its current states), resume to
 * test, or activate alerts after at least SHADOW_DAYS of recorded runs.
 */
export async function setSourceState(id: string, state: 'TEST' | 'ACTIVE' | 'PAUSED', version: number, now = new Date()) {
  return transaction(async (client) => {
    if (state === 'ACTIVE') {
      // Going live shows the source to families. A feed first runs in test for
      // SHADOW_DAYS; an operator export needs one import staff have reviewed.
      const { rows } = await client.query<{ first: Date | null; kind: string }>(
        `SELECT (SELECT min("startedAt") FROM "AvailabilityRun" r WHERE r.source=src.id AND r.ok AND r.kind <> 'STAFF') AS first, src.kind
           FROM "AvailabilitySource" src WHERE src.id=$1`, [id]);
      const first = rows[0]?.first;
      if (rows[0]?.kind === 'EXPORT' ? !first : (!first || now.getTime() - first.getTime() < SHADOW_DAYS * 86400_000))
        throw new AvailabilityInvalid(rows[0]?.kind === 'EXPORT' ? 'Import and review an export before going live.'
          : `Run in test for ${SHADOW_DAYS} days before going live.`);
    }
    const { rowCount } = await client.query(
      `UPDATE "AvailabilitySource" SET state=$3, version=version+1, "updatedAt"=now(), failures=0,
              "nextFetchAt"=CASE WHEN $3='PAUSED' THEN NULL ELSE "nextFetchAt" END
        WHERE id=$1 AND version=$2`, [id, version, state]);
    if (!rowCount) throw new AvailabilityConflict('Someone else changed this source. Reload and try again.');
    if (state === 'PAUSED') await client.query(`DELETE FROM "SessionAvailability" WHERE source=$1`, [id]);
  });
}

// ── Ingestion ────────────────────────────────────────────────────────────────

type Source = {
  id: string; kind: 'EXPORT' | 'FEED'; state: 'TEST' | 'ACTIVE' | 'PAUSED'; authoritative: boolean;
  feedUrl: string | null; refreshMinutes: number | null; ttlMinutes: number; statusMap: Record<string, string>; failures: number;
};

export type IngestCounts = { rows: number; applied: number; outOfOrder: number; stale: number; unmatched: number; quarantined: number; duplicate: number; reopenings: number };

const emptyCounts = (): IngestCounts => ({ rows: 0, applied: 0, outOfOrder: 0, stale: 0, unmatched: 0, quarantined: 0, duplicate: 0, reopenings: 0 });

async function loadSource(id: string, client?: PoolClient): Promise<Source | null> {
  const { rows } = await query<Source>(
    `SELECT id, kind, state, authoritative, "feedUrl", "refreshMinutes", "ttlMinutes", "statusMap", failures
       FROM "AvailabilitySource" WHERE id=$1`, [id], client);
  return rows[0] ?? null;
}

async function sourceInScope(sourceId: string, switches: AvailabilitySwitches, client?: PoolClient) {
  const { rows } = await query<{ id: string; communitySlug: string }>(
    `SELECT c.id, c."communitySlug" FROM "AvailabilitySourceCamp" sc JOIN "Camp" c ON c.id=sc.camp WHERE sc.source=$1`, [sourceId], client);
  return rows.length > 0 && rows.every((c) => inRolloutScope(switches.ingest, c));
}

type Match = { session: string; revision: string } | { outcome: 'UNMATCHED' | 'QUARANTINED'; reason: string; session?: string };

/** Map one row to its staff-bound session on a listing the source may describe, or say why not. */
async function match(client: PoolClient, source: Source, row: SourceRow): Promise<Match> {
  const bound = await client.query<{ session: string; revision: string; current: string; start: string; end: string; archived: boolean; allowed: boolean }>(
    `SELECT b.session, b.revision, session_availability_revision(s) AS current, s."startDate"::text AS start,
            s."endDate"::text AS "end", s."archivedAt" IS NOT NULL AS archived,
            EXISTS (SELECT 1 FROM "AvailabilitySourceCamp" sc WHERE sc.source=b.source AND sc.camp=s."campId") AS allowed
       FROM "AvailabilityBinding" b JOIN "CampSchedule" s ON s.id=b.session
      WHERE b.source=$1 AND b."externalId"=$2 AND b.state='ACTIVE'`, [source.id, row.externalId]);
  const b = bound.rows[0];
  if (b) {
    if (!b.allowed) return { outcome: 'QUARANTINED', reason: 'LISTING_NOT_BOUND', session: b.session };
    if (b.archived) return { outcome: 'QUARANTINED', reason: 'SESSION_ARCHIVED', session: b.session };
    if (b.revision !== b.current) return { outcome: 'QUARANTINED', reason: 'SESSION_CHANGED', session: b.session };
    // The same ID now describes other dates: the provider reused it.
    if ((row.startDate && row.startDate !== b.start) || (row.endDate && row.endDate !== b.end))
      return { outcome: 'QUARANTINED', reason: 'ID_REUSED', session: b.session };
    return { session: b.session, revision: b.current };
  }
  // Never bound automatically: dates alone cannot tell two activities or age
  // tiers apart. Staff bind from the queue, which suggests same-dated sessions.
  const retired = await client.query(
    `SELECT 1 FROM "AvailabilityBinding" WHERE source=$1 AND "externalId"=$2 AND state='RETIRED' LIMIT 1`, [source.id, row.externalId]);
  if (retired.rows.length) return { outcome: 'QUARANTINED', reason: 'ID_RETIRED' };
  return { outcome: 'UNMATCHED', reason: 'NO_BINDING' };
}

type ProjectionRow = {
  status: AvailabilityStatus; observedAt: Date; expiresAt: Date; revision: string; observation: string; run: string;
  pending: string | null; pendingFrom: 'FULL' | 'WAITLIST' | null; pendingRun: string | null; reopening: string | null;
};

const toProjection = (r: ProjectionRow): Projection => ({
  status: r.status, observedAt: iso(r.observedAt)!, expiresAt: iso(r.expiresAt)!, revision: r.revision,
  observation: String(r.observation), run: r.run, reopening: r.reopening,
  pending: r.pending && r.pendingFrom && r.pendingRun ? { observation: String(r.pending), from: r.pendingFrom, run: r.pendingRun } : null,
});

/**
 * Record a batch of rows from one source in one transaction. Each row is
 * appended as an observation with its outcome; matched, fresh, in-order rows
 * move the session's current state, and a confirmed full/waitlist → open
 * transition records one reopening.
 */
async function ingest(client: PoolClient, source: Source, run: string, rows: SourceRow[], opts: {
  now: Date; fallbackObservedAt: string; expiresBy?: string | null; evidence: string; by: string;
  origin?: 'SOURCE' | 'STAFF'; statusOverride?: AvailabilityStatus;
}): Promise<IngestCounts> {
  const counts = emptyCounts();
  counts.rows = rows.length;
  for (const row of rows) {
    const status = opts.statusOverride ?? mapStatus(source.statusMap, row.rawStatus);
    const observedAt = row.observedAt ?? opts.fallbackObservedAt;
    const ttlEnd = Date.parse(observedAt) + source.ttlMinutes * 60_000;
    const expiresAt = new Date(opts.expiresBy ? Math.min(ttlEnd, Date.parse(opts.expiresBy)) : ttlEnd);
    const future = Date.parse(observedAt) > opts.now.getTime() + 5 * 60_000;
    const m = await match(client, source, row);
    const session = 'session' in m ? m.session ?? null : null;
    if (session) await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['availability:' + session]);
    let outcome: string, reason: string | null = null, next: Projection | null = null;
    let reopen: { from: 'FULL' | 'WAITLIST'; opened: string; confirmed: string } | null = null;
    if ('outcome' in m) { outcome = m.outcome; reason = m.reason; }
    else if (future || expiresAt.getTime() <= Date.parse(observedAt)) { outcome = 'STALE'; reason = future ? 'FUTURE_TIME' : 'EXPIRED'; }
    else {
      const cur = await client.query<ProjectionRow>(
        `SELECT status, "observedAt", "expiresAt", revision, observation, run, pending, "pendingFrom", "pendingRun", reopening
           FROM "SessionAvailability" WHERE session=$1 AND source=$2`, [m.session, source.id]);
      const decision = decide(cur.rows[0] ? toProjection(cur.rows[0]) : null, {
        observation: 'NEW', status, observedAt, expiresAt: expiresAt.toISOString(), revision: m.revision, run,
      }, opts.now, source.authoritative);
      outcome = decision.outcome;
      next = decision.outcome === 'APPLIED' ? decision.next : null;
      reopen = decision.reopen;
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO "AvailabilityObservation"(source,run,"externalId",session,revision,status,"rawStatus","rowStart","rowEnd",
              "observedAt","receivedAt","expiresAt",evidence,origin,outcome,reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (source,"externalId","observedAt",origin) DO NOTHING RETURNING id`,
      [source.id, run, row.externalId, session, 'revision' in m ? m.revision : null, status, row.rawStatus.slice(0, 60),
        row.startDate, row.endDate, observedAt, opts.now, expiresAt.toISOString() > observedAt ? expiresAt : new Date(Date.parse(observedAt) + 1000),
        opts.evidence.slice(0, 500), opts.origin ?? 'SOURCE', outcome, reason]);
    const id = inserted.rows[0]?.id;
    if (!id) { counts.duplicate++; continue; }
    const key = ({ APPLIED: 'applied', OUT_OF_ORDER: 'outOfOrder', STALE: 'stale', UNMATCHED: 'unmatched', QUARANTINED: 'quarantined' } as const)[outcome as 'APPLIED'];
    counts[key]++;
    if (!next || !('revision' in m)) continue;
    const real = (v: string) => (v === 'NEW' ? String(id) : v);
    let reopening = next.reopening;
    if (reopen) {
      reopening = createHash('sha256').update(`${m.session}:${real(reopen.opened)}`).digest('hex').slice(0, 32);
      await client.query(
        `INSERT INTO "AvailabilityReopening"(id,session,source,"fromStatus",opened,confirmed,"detectedAt",watchers)
         SELECT $1,$2,$3,$4,$5,$6,$7,(SELECT count(*) FROM "SessionWatch" w WHERE w.session=$2 AND w.state='ACTIVE' AND w."expiresAt" > $7)
         ON CONFLICT (id) DO NOTHING`,
        [reopening, m.session, source.id, reopen.from, real(reopen.opened), real(reopen.confirmed), opts.now]);
      counts.reopenings++;
    }
    await client.query(
      `INSERT INTO "SessionAvailability"(session,source,observation,status,"observedAt","expiresAt",revision,run,pending,"pendingFrom","pendingRun",reopening,"updatedAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
       ON CONFLICT (session) DO UPDATE SET source=EXCLUDED.source, observation=EXCLUDED.observation, status=EXCLUDED.status,
         "observedAt"=EXCLUDED."observedAt", "expiresAt"=EXCLUDED."expiresAt", revision=EXCLUDED.revision, run=EXCLUDED.run,
         pending=EXCLUDED.pending, "pendingFrom"=EXCLUDED."pendingFrom", "pendingRun"=EXCLUDED."pendingRun",
         reopening=EXCLUDED.reopening, "updatedAt"=now()`,
      [m.session, source.id, real(next.observation), next.status, next.observedAt, next.expiresAt, next.revision, next.run,
        next.pending ? real(next.pending.observation) : null, next.pending?.from ?? null, next.pending?.run ?? null, reopening]);
  }
  return counts;
}

async function recordRun<T extends IngestCounts | null>(sourceId: string, kind: 'IMPORT' | 'FETCH' | 'STAFF',
  work: (client: PoolClient, run: string) => Promise<T>, meta: { digest?: string; confirmedBy?: string; now: Date }) {
  const run = randomUUID();
  return transaction(async (client) => {
    await client.query(`INSERT INTO "AvailabilityRun"(id,source,kind,ok,digest,"confirmedBy","startedAt") VALUES ($1,$2,$3,true,$4,$5,$6)`,
      [run, sourceId, kind, meta.digest ?? null, meta.confirmedBy ?? null, meta.now]);
    const counts = await work(client, run);
    await client.query(`UPDATE "AvailabilityRun" SET rows=$2, counts=$3, "finishedAt"=now() WHERE id=$1`,
      [run, counts?.rows ?? 0, JSON.stringify(counts ?? {})]);
    return { run, counts };
  });
}

/**
 * An operator-confirmed export, pasted by an admin. Rows expire at the
 * export's own expiry or the source's TTL, whichever is first.
 */
export async function importExport(sourceId: string, rows: SourceRow[], opts: {
  by: string; confirmed: boolean; evidence: string; expiresOn: string; text: string; now?: Date; switches?: AvailabilitySwitches;
}) {
  const now = opts.now ?? new Date();
  const switches = opts.switches ?? availabilitySwitches();
  if (switches.ingest.mode === 'off') throw new AvailabilityInvalid('Ingestion is off.');
  if (!opts.confirmed) throw new AvailabilityInvalid('Confirm the operator sent this export.');
  if (!opts.evidence.trim()) throw new AvailabilityInvalid('Say where the export is kept.');
  const source = await loadSource(sourceId);
  if (!source) throw new AvailabilityInvalid('Source not found.');
  // Exports and feeds stay separate paths: a feed is only ever read from its address.
  if (source.kind !== 'EXPORT') throw new AvailabilityInvalid('Import exports only into an operator-export source.');
  if (source.state === 'PAUSED') throw new AvailabilityInvalid('This source is paused.');
  if (!(await sourceInScope(sourceId, switches))) throw new AvailabilityInvalid('This source is outside the ingestion scope.');
  const expiresBy = new Date(opts.expiresOn + 'T23:59:59Z');
  if (!Number.isFinite(expiresBy.getTime()) || expiresBy.getTime() <= now.getTime()) throw new AvailabilityInvalid('Set an export expiry after today.');
  return recordRun(sourceId, 'IMPORT', (client, run) => ingest(client, source, run, rows, {
    now, fallbackObservedAt: now.toISOString(), expiresBy: expiresBy.toISOString(), evidence: opts.evidence.trim(), by: opts.by,
  }), { digest: createHash('sha256').update(opts.text).digest('hex'), confirmedBy: opts.by, now });
}

/** A staff member checked the provider's page: a correction, counted as such. */
export async function staffCheck(sessionId: string, status: AvailabilityStatus, evidence: string, by: string, now = new Date(),
  switches = availabilitySwitches()) {
  if (switches.ingest.mode === 'off') throw new AvailabilityInvalid('Ingestion is off.');
  if (!isAvailabilityStatus(status)) throw new AvailabilityInvalid('Choose a status.');
  if (!evidence.trim()) throw new AvailabilityInvalid('Link the page you checked.');
  const { rows } = await query<{ source: string; externalId: string }>(
    `SELECT source, "externalId" FROM "AvailabilityBinding" WHERE session=$1 AND state='ACTIVE'`, [sessionId]);
  if (!rows[0]) throw new AvailabilityInvalid('Bind this session first.');
  const source = await loadSource(rows[0].source);
  if (!source || source.state === 'PAUSED') throw new AvailabilityInvalid('This source is paused.');
  return recordRun(source.id, 'STAFF', (client, run) => ingest(client, source, run,
    [{ externalId: rows[0].externalId, rawStatus: status, observedAt: now.toISOString(), startDate: null, endDate: null }],
    { now, fallbackObservedAt: now.toISOString(), evidence: evidence.trim(), by, origin: 'STAFF', statusOverride: status }),
  { confirmedBy: by, now });
}

/** Bind a quarantined or unmatched external ID to one session of a bound listing. */
export async function bindExternal(sourceId: string, externalId: string, sessionId: string, by: string) {
  return transaction(async (client) => {
    const { rows } = await client.query<{ revision: string }>(
      `SELECT session_availability_revision(s) AS revision FROM "CampSchedule" s
         JOIN "AvailabilitySourceCamp" sc ON sc.camp=s."campId" AND sc.source=$1
        WHERE s.id=$2 AND s."archivedAt" IS NULL`, [sourceId, sessionId]);
    if (!rows[0]) throw new AvailabilityInvalid('Choose a current session on a listing this source may describe.');
    // Rebinding the same ID or session retires the old binding first.
    await client.query(
      `UPDATE "AvailabilityBinding" SET state='RETIRED', "retiredAt"=now()
        WHERE state='ACTIVE' AND ((source=$1 AND "externalId"=$2) OR session=$3)`, [sourceId, externalId, sessionId]);
    await client.query(`DELETE FROM "SessionAvailability" WHERE session=$1`, [sessionId]);
    await client.query(
      `INSERT INTO "AvailabilityBinding"(source,"externalId",session,revision,"boundBy") VALUES ($1,$2,$3,$4,$5)`,
      [sourceId, externalId, sessionId, rows[0].revision, by]);
  });
}

export async function retireBinding(id: number) {
  await transaction(async (client) => {
    const { rows } = await client.query<{ session: string }>(
      `UPDATE "AvailabilityBinding" SET state='RETIRED', "retiredAt"=now() WHERE id=$1 AND state='ACTIVE' RETURNING session`, [id]);
    if (rows[0]) await client.query(`DELETE FROM "SessionAvailability" WHERE session=$1`, [rows[0].session]);
  });
}

export type FeedFetch = (url: string, init: RequestInit) => Promise<Response>;
const guardedFeedFetch: FeedFetch = createGuardedFetch({ profile: 'storedCrawlTarget', maxRedirects: 0, maxBytes: 2_000_000 });

/**
 * Fetch every due feed once, within its permitted refresh rate. A failed
 * fetch records a failed run and backs off; it never marks a session closed
 * or unknown, and a row missing from the feed changes nothing.
 */
export async function fetchDueFeeds(opts: { now?: Date; fetch?: FeedFetch; switches?: AvailabilitySwitches } = {}) {
  const now = opts.now ?? new Date();
  const switches = opts.switches ?? availabilitySwitches();
  if (switches.ingest.mode !== 'on') return { fetched: 0, failed: 0 };
  const doFetch = opts.fetch ?? guardedFeedFetch;
  // Claim each due source so overlapping runs never fetch it twice.
  const { rows } = await query<Source>(
    `UPDATE "AvailabilitySource" SET "nextFetchAt" = $1::timestamptz + make_interval(mins => "refreshMinutes")
      WHERE kind='FEED' AND state <> 'PAUSED' AND ("nextFetchAt" IS NULL OR "nextFetchAt" <= $1)
      RETURNING id, kind, state, authoritative, "feedUrl", "refreshMinutes", "ttlMinutes", "statusMap", failures`, [now]);
  let fetched = 0, failed = 0;
  for (const source of rows) {
    if (!(await sourceInScope(source.id, switches))) continue;
    let error: string | null = null;
    let parsed: ReturnType<typeof parseFeed> | null = null;
    try {
      const res = await doFetch(source.feedUrl!, {
        headers: { accept: 'application/json', 'user-agent': 'CampFit availability check' },
        signal: AbortSignal.timeout(15_000), redirect: 'manual',
      });
      if (!res.ok) error = 'HTTP_' + res.status;
      else parsed = parseFeed(await res.json().catch(() => null));
      if (parsed && 'error' in parsed) error = parsed.error;
    } catch (err) {
      error = (err as { name?: string })?.name === 'EgressUrlPolicyError' ? 'EGRESS_DENIED' : 'FETCH_FAILED';
    }
    if (error || !parsed || 'error' in parsed) {
      failed++;
      await transaction(async (client) => {
        await client.query(`INSERT INTO "AvailabilityRun"(id,source,kind,ok,error,"startedAt") VALUES ($1,$2,'FETCH',false,$3,$4)`,
          [randomUUID(), source.id, error ?? 'FEED_SHAPE', now]);
        await client.query(
          `UPDATE "AvailabilitySource" SET failures=failures+1, "nextFetchAt"=$2::timestamptz + make_interval(mins => $3) WHERE id=$1`,
          [source.id, now, nextFetchDelayMinutes(source.refreshMinutes ?? 60, source.failures + 1)]);
      });
      continue;
    }
    const feed = parsed.value;
    await recordRun(source.id, 'FETCH', (client, run) => ingest(client, source, run, feed.rows, {
      now, fallbackObservedAt: feed.generatedAt ?? now.toISOString(), evidence: source.feedUrl!, by: 'feed',
    }), { now });
    await query(`UPDATE "AvailabilitySource" SET failures=0 WHERE id=$1`, [source.id]);
    fetched++;
  }
  return { fetched, failed };
}

// ── Staff views ──────────────────────────────────────────────────────────────

export type QuarantineRow = {
  source: string; sourceName: string; externalId: string; reason: string; rawStatus: string;
  rowStart: string | null; rowEnd: string | null; receivedAt: string; candidates: Array<{ id: string; label: string; camp: string; city: string | null; ages: string | null; startDate: string; endDate: string }>;
};

/** The latest unapplied row per external ID that still has no working binding. */
export async function quarantineQueue(): Promise<QuarantineRow[]> {
  const { rows } = await query<QuarantineRow & { receivedAt: Date }>(
    `SELECT DISTINCT ON (o.source, o."externalId") o.source, src.name AS "sourceName", o."externalId",
            COALESCE(o.reason, o.outcome) AS reason, o."rawStatus", o."rowStart"::text AS "rowStart", o."rowEnd"::text AS "rowEnd",
            o."receivedAt",
            COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'camp', c.name, 'city', c.city,
                        'startDate', s."startDate"::text, 'endDate', s."endDate"::text,
                        'ages', CASE WHEN s."minGrade" IS NOT NULL THEN 'grades ' || s."minGrade" || '–' || s."maxGrade"
                                     WHEN s."minAge" IS NOT NULL THEN 'ages ' || s."minAge" || '–' || s."maxAge" END) ORDER BY s."startDate", c.name)
                        FROM "CampSchedule" s JOIN "AvailabilitySourceCamp" sc ON sc.camp=s."campId" AND sc.source=o.source
                        JOIN "Camp" c ON c.id=s."campId"
                       WHERE s."archivedAt" IS NULL AND (o."rowStart" IS NULL OR s."startDate"=o."rowStart")), '[]') AS candidates
       FROM "AvailabilityObservation" o JOIN "AvailabilitySource" src ON src.id=o.source
      WHERE o.outcome IN ('UNMATCHED','QUARANTINED') AND o."receivedAt" > now() - interval '30 days'
        AND NOT EXISTS (SELECT 1 FROM "AvailabilityObservation" later
                         WHERE later.source=o.source AND later."externalId"=o."externalId" AND later.id > o.id
                           AND later.outcome NOT IN ('UNMATCHED','QUARANTINED'))
        AND NOT EXISTS (SELECT 1 FROM "AvailabilityBinding" b JOIN "CampSchedule" s ON s.id=b.session
                         WHERE b.source=o.source AND b."externalId"=o."externalId" AND b.state='ACTIVE'
                           AND b.revision = session_availability_revision(s) AND b."boundAt" > o."receivedAt")
      ORDER BY o.source, o."externalId", o.id DESC
      LIMIT 200`);
  return rows.map((r) => ({ ...r, receivedAt: iso(r.receivedAt)! }));
}

export type BindingRow = {
  id: number; source: string; externalId: string; session: string; label: string; camp: string; startDate: string;
  status: AvailabilityStatus | null; observedAt: string | null; expiresAt: string | null; changed: boolean; watchers: number;
};

export async function listBindings(): Promise<BindingRow[]> {
  const { rows } = await query<BindingRow & { observedAt: Date | null; expiresAt: Date | null }>(
    `SELECT b.id::int AS id, b.source, b."externalId", b.session, s.label, c.name AS camp, s."startDate"::text AS "startDate",
            a.status, a."observedAt", a."expiresAt", b.revision <> session_availability_revision(s) AS changed,
            (SELECT count(*)::int FROM "SessionWatch" w WHERE w.session=b.session AND w.state='ACTIVE') AS watchers
       FROM "AvailabilityBinding" b JOIN "CampSchedule" s ON s.id=b.session JOIN "Camp" c ON c.id=s."campId"
       LEFT JOIN "SessionAvailability" a ON a.session=b.session
      WHERE b.state='ACTIVE' ORDER BY c.name, s."startDate" LIMIT 500`);
  return rows.map((r) => ({ ...r, observedAt: iso(r.observedAt), expiresAt: iso(r.expiresAt) }));
}

export type ShadowMetrics = {
  days: number; runs: number; okRuns: number; rows: number; applied: number; matchFailures: number;
  outOfOrder: number; stale: number; reopenings: number; corrections: number; projectedEmails: number;
  shadowDeliveries: number; sent: number; suppressed: number; tracked: number; freshTracked: number; medianAgeMinutes: number | null;
};

/** The evidence for turning alerts on: success, matching, freshness, transitions, corrections, projected email. */
export async function shadowMetrics(days = SHADOW_DAYS, now = new Date()): Promise<ShadowMetrics> {
  const since = new Date(now.getTime() - days * 86400_000);
  const [runs, obs, reopen, deliveries, fresh] = await Promise.all([
    query<{ runs: number; ok: number }>(`SELECT count(*)::int AS runs, count(*) FILTER (WHERE ok)::int AS ok
       FROM "AvailabilityRun" WHERE kind <> 'STAFF' AND "startedAt" > $1`, [since]),
    query<{ rows: number; applied: number; failures: number; ooo: number; stale: number; corrections: number }>(
      `SELECT count(*) FILTER (WHERE origin='SOURCE')::int AS rows,
              count(*) FILTER (WHERE origin='SOURCE' AND outcome='APPLIED')::int AS applied,
              count(*) FILTER (WHERE outcome IN ('UNMATCHED','QUARANTINED'))::int AS failures,
              count(*) FILTER (WHERE outcome='OUT_OF_ORDER')::int AS ooo,
              count(*) FILTER (WHERE outcome='STALE')::int AS stale,
              count(*) FILTER (WHERE origin='STAFF')::int AS corrections
         FROM "AvailabilityObservation" WHERE "receivedAt" > $1`, [since]),
    query<{ n: number; watchers: number }>(`SELECT count(*)::int AS n, COALESCE(sum(watchers),0)::int AS watchers
       FROM "AvailabilityReopening" WHERE "detectedAt" > $1`, [since]),
    query<{ shadow: number; sent: number; suppressed: number }>(
      `SELECT count(*) FILTER (WHERE status='SHADOW')::int AS shadow, count(*) FILTER (WHERE status='SENT')::int AS sent,
              count(*) FILTER (WHERE status='SUPPRESSED')::int AS suppressed
         FROM "SessionAlertDelivery" WHERE "createdAt" > $1`, [since]),
    query<{ tracked: number; fresh: number; median: number | null }>(
      `SELECT count(*)::int AS tracked, count(*) FILTER (WHERE "expiresAt" > $1)::int AS fresh,
              (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ($1 - "observedAt")) / 60))::int AS median
         FROM "SessionAvailability"`, [now]),
  ]);
  const o = obs.rows[0];
  return {
    days, runs: runs.rows[0].runs, okRuns: runs.rows[0].ok, rows: o.rows, applied: o.applied, matchFailures: o.failures,
    outOfOrder: o.ooo, stale: o.stale, reopenings: reopen.rows[0].n, corrections: o.corrections,
    projectedEmails: reopen.rows[0].watchers, shadowDeliveries: deliveries.rows[0].shadow, sent: deliveries.rows[0].sent,
    suppressed: deliveries.rows[0].suppressed, tracked: fresh.rows[0].tracked, freshTracked: fresh.rows[0].fresh,
    medianAgeMinutes: fresh.rows[0].median,
  };
}

// ── Delivery ─────────────────────────────────────────────────────────────────

export type ReopenedAlert = {
  idempotencyKey: string; to: string; campName: string; sessionLabel: string; startDate: string; endDate: string;
  location: string; observedAt: string; timeZone: string; officialUrl: string | null; campUrl: string; unsubscribeUrl: string;
};
export type Mailer = (alert: ReopenedAlert) => Promise<void>;

const CLAIM_MINUTES = 10;

/**
 * Turn fresh reopenings into at most one delivery per watch, then recheck
 * and send (or record as SHADOW while sends are off or the source is in
 * test). Overlapping runs claim rows transactionally; a retry reuses the
 * delivery ID as the mail provider's idempotency key.
 */
export async function processAlerts(opts: { mailer: Mailer; now?: Date; switches?: AvailabilitySwitches; origin?: string }) {
  const now = opts.now ?? new Date();
  const switches = opts.switches ?? availabilitySwitches();
  const result = { created: 0, sent: 0, shadow: 0, suppressed: 0, failed: 0 };
  if (switches.alerts.mode === 'off') return result;
  // The ID is derived from watch and reopening, so any unique conflict (the
  // key or the pair) means another worker already created this delivery.
  const created = await query<{ status: string }>(
    `INSERT INTO "SessionAlertDelivery"(id,watch,reopening,session,"userId",status,reason,"createdAt")
     SELECT encode(sha256(convert_to(w.id || ':' || r.id, 'UTF8')), 'hex'), w.id, r.id, r.session, w."userId",
            CASE WHEN $2 AND src.state='ACTIVE' THEN 'PENDING' ELSE 'SHADOW' END,
            CASE WHEN NOT $2 THEN 'SENDS_OFF' WHEN src.state <> 'ACTIVE' THEN 'SOURCE_TEST' END, $1
       FROM "AvailabilityReopening" r
       JOIN "SessionAvailability" a ON a.session=r.session AND a.reopening=r.id AND a.status='OPEN' AND a."expiresAt" > $1
       JOIN "AvailabilitySource" src ON src.id=r.source AND src.state <> 'PAUSED'
            AND src.kind='FEED' AND src."refreshMinutes" < ${ALERT_REFRESH_LIMIT_MINUTES}
       JOIN "SessionWatch" w ON w.session=r.session AND w.state='ACTIVE' AND w."expiresAt" > $1 AND w."changedAt" <= r."detectedAt"
      WHERE r."detectedAt" > $1::timestamptz - interval '24 hours'
     ON CONFLICT DO NOTHING RETURNING status`, [now, switches.live]);
  result.created = created.rows.length;
  result.shadow = created.rows.filter((r) => r.status === 'SHADOW').length;
  if (!switches.live) return result;

  const due = await query<{ id: string }>(
    `SELECT id FROM "SessionAlertDelivery"
      WHERE (status='PENDING' AND ("claimedAt" IS NULL OR "claimedAt" < $1::timestamptz - make_interval(mins => $2)))
         OR (status='FAILED' AND attempts < $3)
      ORDER BY "createdAt" LIMIT 500`, [now, CLAIM_MINUTES, MAX_ATTEMPTS]);
  for (const { id } of due.rows) {
    const claimed = await query<{ id: string }>(
      `UPDATE "SessionAlertDelivery" SET status='PENDING', "claimedAt"=$2, attempts=attempts+1
        WHERE id=$1 AND ((status='PENDING' AND ("claimedAt" IS NULL OR "claimedAt" < $2::timestamptz - make_interval(mins => $3)))
                      OR (status='FAILED' AND attempts < $4))
        RETURNING id`, [id, now, CLAIM_MINUTES, MAX_ATTEMPTS]);
    if (!claimed.rows[0]) continue;
    const outcome = await deliverOne(id, now, switches, opts);
    if (outcome) result[outcome]++;
  }
  return result;
}

/**
 * Recheck and send one claimed delivery while holding the family's lock, so
 * concurrent workers never pass the cooldown or daily cap together. Returns
 * null when the delivery vanished or another worker holds the family.
 */
async function deliverOne(id: string, now: Date, switches: AvailabilitySwitches, opts: { mailer: Mailer; origin?: string }):
  Promise<'sent' | 'suppressed' | 'failed' | null> {
  const owner = await query<{ userId: string }>(`SELECT "userId" FROM "SessionAlertDelivery" WHERE id=$1`, [id]);
  if (!owner.rows[0]) return null;
  const client = await getPool().connect();
  const lockKey = 'availability-family:' + owner.rows[0].userId;
  let locked = false;
  try {
    locked = (await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [lockKey])).rows[0].ok;
    if (!locked) {
      // Another worker is sending to this family: hand the row back for the next run.
      await client.query(`UPDATE "SessionAlertDelivery" SET "claimedAt"=NULL, attempts=GREATEST(attempts-1,0) WHERE id=$1 AND status='PENDING'`, [id]);
      return null;
    }
    return await sendLocked(client, id, now, switches, opts);
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey]).catch(() => {});
    client.release();
  }
}

async function sendLocked(client: PoolClient, id: string, now: Date, switches: AvailabilitySwitches, opts: { mailer: Mailer; origin?: string }):
  Promise<'sent' | 'suppressed' | 'failed' | null> {
    const facts = await query<{
      watchState: 'ACTIVE' | 'PAUSED' | 'STOPPED' | null; watchExpires: Date | null; watchSince: Date; detectedAt: Date;
      token: string; email: string; notifyEmail: boolean;
      isAdmin: boolean; moderator: boolean; userId: string; public: boolean; campId: string; communitySlug: string;
      sourceState: string; sourceKind: string; refreshMinutes: number | null; status: AvailabilityStatus | null; expiresAt: Date | null; currentReopening: string | null;
      reopening: string; session: string; observedAt: Date | null; timeZone: string; campName: string; campSlug: string;
      label: string; startDate: string; endDate: string; city: string | null; neighborhood: string | null;
      applicationUrl: string | null; websiteUrl: string | null;
    }>(
      `SELECT w.state AS "watchState", w."expiresAt" AS "watchExpires", w."changedAt" AS "watchSince", r."detectedAt", w.token, u.email, u."notifyEmail", u."isAdmin",
              EXISTS (SELECT 1 FROM "CommunityModeratorAssignment" m WHERE m."userId"=u.id) AS moderator, u.id AS "userId",
              ((${PUBLIC_CAMP_SQL}) AND s."archivedAt" IS NULL) AS public,
              c.id AS "campId", c."communitySlug", src.state AS "sourceState", src.kind AS "sourceKind", src."refreshMinutes", a.status, a."expiresAt", a.reopening AS "currentReopening",
              d.reopening, d.session, a."observedAt", src."timeZone", c.name AS "campName", c.slug AS "campSlug",
              s.label, s."startDate"::text AS "startDate", s."endDate"::text AS "endDate", c.city, c.neighborhood,
              c."applicationUrl", c."websiteUrl"
         FROM "SessionAlertDelivery" d
         JOIN "SessionWatch" w ON w.id=d.watch JOIN "User" u ON u.id=d."userId"
         JOIN "CampSchedule" s ON s.id=d.session JOIN "Camp" c ON c.id=s."campId"
         JOIN "AvailabilityReopening" r ON r.id=d.reopening JOIN "AvailabilitySource" src ON src.id=r.source
         LEFT JOIN "SessionAvailability" a ON a.session=d.session
        WHERE d.id=$1 AND d.status='PENDING'`, [id], client);
    const f = facts.rows[0];
    // The account, watch or session was deleted after the claim.
    if (!f) return null;
    const recent = await query<{ session: string; sentAt: Date }>(
      `SELECT session, "sentAt" FROM "SessionAlertDelivery" WHERE "userId"=$1 AND status='SENT' AND "sentAt" > $2::timestamptz - interval '24 hours'`,
      [f.userId, now], client);
    const viewer = { staff: f.isAdmin || f.moderator || isConfiguredAdmin(f.email), userId: f.userId };
    const scope = { id: f.campId, communitySlug: f.communitySlug };
    let verdict: DeliveryVerdict | 'OUT_OF_ROLLOUT' = deliveryVerdict({
      watch: f.watchState ? { state: f.watchState, expiresAt: iso(f.watchExpires)!, since: iso(f.watchSince)! } : null,
      detectedAt: iso(f.detectedAt)!,
      consent: f.notifyEmail && Boolean(f.email), publicListing: f.public, sourceActive: f.sourceState === 'ACTIVE' && alertableSource({ kind: f.sourceKind, refreshMinutes: f.refreshMinutes }),
      current: f.status ? { status: f.status, expiresAt: iso(f.expiresAt)!, reopening: f.currentReopening } : null,
      reopening: f.reopening, recent: recent.rows.map((r) => ({ session: r.session, sentAt: iso(r.sentAt)! })), session: f.session,
    }, now);
    if (verdict === 'SEND' && !rolloutShows(switches.alerts, viewer, scope)) verdict = 'OUT_OF_ROLLOUT';
    if (verdict !== 'SEND') {
      await query(`UPDATE "SessionAlertDelivery" SET status='SUPPRESSED', reason=$2 WHERE id=$1 AND status='PENDING'`, [id, verdict], client);
      return 'suppressed';
    }
    const origin = opts.origin ?? 'https://camp.fit';
    try {
      await opts.mailer({
        idempotencyKey: 'session-reopened-' + id, to: f.email, campName: f.campName, sessionLabel: f.label.trim() || f.campName,
        startDate: f.startDate, endDate: f.endDate, location: [f.neighborhood, f.city].filter(Boolean).join(', '),
        observedAt: iso(f.observedAt)!, timeZone: f.timeZone, officialUrl: f.applicationUrl || f.websiteUrl,
        campUrl: `${origin}/c/${encodeURIComponent(f.communitySlug)}/camps/${encodeURIComponent(f.campSlug)}#session-${encodeURIComponent(f.session)}`,
        unsubscribeUrl: `${origin}/api/availability/unsubscribe?token=${f.token}`,
      });
    } catch {
      await query(`UPDATE "SessionAlertDelivery" SET status='FAILED' WHERE id=$1 AND status='PENDING'`, [id], client);
      return 'failed';
    }
    await query(`UPDATE "SessionAlertDelivery" SET status='SENT', "sentAt"=$2, reason=NULL WHERE id=$1 AND status='PENDING'`, [id, now], client);
    return 'sent';
}
