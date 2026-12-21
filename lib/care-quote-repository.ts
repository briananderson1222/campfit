/**
 * Care sheet storage and reads (roadmap E–G, docs/care-quotes.md). The quote
 * is pure (lib/care-quote.ts); input rules are lib/care-sheet.ts.
 *
 * Nothing here runs while CAMPFIT_CARE_QUOTES is off: no read, no write, so
 * the switch can ship before migration 062 is applied.
 */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { PUBLIC_CAMP_SQL } from './public-camp';
import { prepViewer } from './registration-prep-repository';
import { ANONYMOUS, readRollout, rolloutPreview, rolloutShows, type Rollout, type RolloutViewer } from './rollout';
import { fromHhmm, hhmm, type CareQuoteListing, type CareKind, type CareOption, type CareRules, type FeeRule, type FeeUnit, type SessionScope, type Weekday } from './care-quote';
import { careSeasons, sheetState, type SheetInput, type SheetState, type SheetStatus } from './care-sheet';
import { denverDate } from './types';

export const CARE_SWITCH = 'CAMPFIT_CARE_QUOTES';
export const careQuotesRollout = (env: Record<string, string | undefined> = process.env): Rollout => readRollout(CARE_SWITCH, env);
/** Who is looking: staff and account ID, one auth read when a decision needs it (same rule as registration prep). */
export const careViewer = prepViewer;

export class CareQuoteConflict extends Error {}
export class CareQuoteInvalid extends Error {}

export type { CareQuoteListing };

type Queryable = Pick<PoolClient, 'query'>;

type SheetRow = {
  id: string; campId: string; season: number; status: SheetStatus; sourceUrl: string; reviewedOn: string; reviewedBy: string;
  closedDates: string[]; operatingWeekdays: number[]; revision: number; revisedAt: Date | string; listingWebsite: string | null;
  recheckReason: string | null; version: number; websiteUrl: string | null; communitySlug: string;
};
const SHEET = `s.id, s.camp AS "campId", s.season, s.status, s."sourceUrl", s."reviewedOn"::text AS "reviewedOn", s."reviewedBy",
  s."closedDates"::text[] AS "closedDates", s."operatingWeekdays", s.revision, s."revisedAt", s."listingWebsite",
  s."recheckReason", s.version, c."websiteUrl", c."communitySlug"`;

type OptionRow = { id: string; sheet: string; kind: CareKind; availability: CareOption['availability']; label: string; startTime: string | null;
  endTime: string | null; weekdays: number[] | null; exceptDates: string[]; allSessions: boolean; separateEnrollment: boolean };
type FeeRow = { id: string; sheet: string; role: FeeRule['role']; label: string; amountCents: number | null; unit: FeeUnit;
  condition: FeeRule['condition']; eligibility: FeeRule['eligibility']; careOption: string | null; allSessions: boolean;
  validFrom: string | null; validTo: string | null; weekdays: number[] | null; creditedToTuition: boolean; billingKey: string | null };

/** Options, fees and session scope for these sheets, as quote rules. */
async function loadRules(db: Queryable, sheets: SheetRow[], opts: { liveSessionsOnly?: boolean } = {}): Promise<Map<string, CareRules>> {
  const ids = sheets.map((s) => s.id);
  const out = new Map<string, CareRules>();
  if (!ids.length) return out;
  // One after another: inside a transaction these share one client.
  const options = await db.query<OptionRow>(`SELECT id, sheet, kind, availability, label, "startTime", "endTime", weekdays, "exceptDates"::text[] AS "exceptDates",
      "allSessions", "separateEnrollment" FROM "CareOption" WHERE sheet = ANY($1::text[]) ORDER BY position, id`, [ids]);
  const fees = await db.query<FeeRow>(`SELECT id, sheet, role, label, "amountCents", unit, condition, eligibility, "careOption", "allSessions",
      "validFrom"::text AS "validFrom", "validTo"::text AS "validTo", weekdays, "creditedToTuition", "billingKey"
      FROM "FeeRule" WHERE sheet = ANY($1::text[]) ORDER BY position, id`, [ids]);
  // Archived sessions are out of every new quote.
  const links = await db.query<{ option: string | null; fee: string | null; schedule: string }>(`SELECT l.option, l.fee, l.schedule FROM "CareRuleSession" l
      JOIN "CampSchedule" cs ON cs.id = l.schedule WHERE l.sheet = ANY($1::text[]) ${opts.liveSessionsOnly ? 'AND cs."archivedAt" IS NULL' : ''}`, [ids]);
  const scope = (all: boolean, key: 'option' | 'fee', id: string): SessionScope =>
    all ? 'ALL' : links.rows.filter((l) => l[key] === id).map((l) => l.schedule);
  for (const s of sheets) {
    out.set(s.id, {
      campId: s.campId, season: s.season, revision: s.revision, sourceUrl: s.sourceUrl, reviewedOn: s.reviewedOn,
      closedDates: s.closedDates ?? [], operatingWeekdays: (s.operatingWeekdays ?? [1, 2, 3, 4, 5]) as Weekday[],
      options: options.rows.filter((o) => o.sheet === s.id).map((o) => ({
        id: o.id, kind: o.kind, availability: o.availability, label: o.label, start: fromHhmm(o.startTime), end: fromHhmm(o.endTime),
        weekdays: o.weekdays as Weekday[] | null, exceptDates: o.exceptDates ?? [], sessions: scope(o.allSessions, 'option', o.id),
        separateEnrollment: o.separateEnrollment,
      })),
      fees: fees.rows.filter((f) => f.sheet === s.id).map((f) => ({
        id: f.id, role: f.role, label: f.label, amountCents: f.amountCents, currency: 'USD' as const, unit: f.unit, condition: f.condition,
        eligibility: f.eligibility, careOption: f.careOption, sessions: scope(f.allSessions, 'fee', f.id), validFrom: f.validFrom,
        validTo: f.validTo, weekdays: f.weekdays as Weekday[] | null, creditedToTuition: f.creditedToTuition, billingKey: f.billingKey,
      })),
    });
  }
  return out;
}

/**
 * The care rules a page may quote, by camp ID: for each listing this viewer
 * sees the feature on, its live sheets (possibly none, so the page still
 * shows tuition with "Check fees"). Empty while the switch is off and on any
 * read failure: a camp page never breaks for want of a quote.
 */
export async function careRulesFor(
  campIds: string[],
  viewer: RolloutViewer | (() => Promise<RolloutViewer>) = ANONYMOUS,
  opts: { rollout?: Rollout } = {},
): Promise<Record<string, CareQuoteListing>> {
  const rollout = opts.rollout ?? careQuotesRollout();
  const ids = [...new Set(campIds)].filter(Boolean);
  if (rollout.mode === 'off' || !ids.length) return {};
  try {
    const pool = getPool();
    const camps = (await pool.query<{ id: string; communitySlug: string }>(
      `SELECT c.id, c."communitySlug" FROM "Camp" c WHERE c.id = ANY($1::text[]) AND ${PUBLIC_CAMP_SQL}`, [ids])).rows;
    let who = typeof viewer === 'function' ? null : viewer;
    const shown = new Map<string, boolean>();
    for (const camp of camps) {
      if (!who && rolloutShows(rollout, ANONYMOUS, camp)) { shown.set(camp.id, false); continue; }
      who ??= await (viewer as () => Promise<RolloutViewer>)();
      if (rolloutShows(rollout, who, camp)) shown.set(camp.id, rolloutPreview(rollout, who, camp));
    }
    if (!shown.size) return {};
    const { rows } = await pool.query<SheetRow>(
      `SELECT ${SHEET} FROM "CareSheet" s JOIN "Camp" c ON c.id = s.camp WHERE s.camp = ANY($1::text[]) AND s.status = 'PUBLISHED'`,
      [[...shown.keys()]]);
    const live = rows.filter((row) => sheetState(row, row) === 'live');
    const rules = await loadRules(pool, live, { liveSessionsOnly: true });
    const out: Record<string, CareQuoteListing> = {};
    for (const [campId, preview] of shown) {
      out[campId] = {
        preview,
        seasons: live.filter((s) => s.campId === campId).map((s) => ({ ...rules.get(s.id)!, ...(preview ? { preview } : {}) })),
      };
    }
    return out;
  } catch (err) {
    console.error('[care-quotes] read failed', err instanceof Error ? err.message : err);
    return {};
  }
}

/** Every live sheet for these public listings, ignoring the switch. Read-only measurement (scripts/pilot-baseline.ts). */
export async function publishedCareRules(campIds: string[]): Promise<Record<string, CareRules[]>> {
  const pool = getPool();
  const { rows } = await pool.query<SheetRow>(
    `SELECT ${SHEET} FROM "CareSheet" s JOIN "Camp" c ON c.id = s.camp
     WHERE s.camp = ANY($1::text[]) AND s.status = 'PUBLISHED' AND ${PUBLIC_CAMP_SQL}`, [campIds]);
  const live = rows.filter((row) => sheetState(row, row) === 'live');
  const rules = await loadRules(pool, live, { liveSessionsOnly: true });
  const out: Record<string, CareRules[]> = {};
  for (const s of live) (out[s.campId] ??= []).push(rules.get(s.id)!);
  return out;
}

// ── staff ─────────────────────────────────────────────────────────────────

export type CareLogEntry = { action: string; revision: number; changedBy: string; changedAt: string };
export type StaffSheet = {
  id: string; season: number; status: SheetStatus; state: SheetState; sourceUrl: string; reviewedOn: string; reviewedBy: string;
  revision: number; version: number; recheckReason: string | null; rules: CareRules; log: CareLogEntry[];
};
export type StaffSession = { id: string; label: string; startDate: string; endDate: string; season: number;
  startTime: string | null; endTime: string | null; earlyDropOff: string | null; latePickup: string | null };

/** The listing's current sessions by season, for scope choices. */
export async function careSessions(campId: string, db: Queryable = getPool()): Promise<StaffSession[]> {
  return (await db.query<StaffSession>(
    `SELECT id, label, "startDate"::text AS "startDate", "endDate"::text AS "endDate", EXTRACT(year FROM "startDate")::int AS season,
       "startTime", "endTime", "earlyDropOff", "latePickup"
     FROM "CampSchedule" WHERE "campId"=$1 AND "archivedAt" IS NULL ORDER BY "startDate", label`, [campId])).rows;
}

/** Every sheet on one camp, newest season first, with why each is or is not quoted. */
export async function getStaffSheets(campId: string): Promise<StaffSheet[]> {
  const pool = getPool();
  const { rows } = await pool.query<SheetRow>(
    `SELECT ${SHEET} FROM "CareSheet" s JOIN "Camp" c ON c.id = s.camp WHERE s.camp=$1 ORDER BY s.season DESC`, [campId]);
  if (!rows.length) return [];
  const rules = await loadRules(pool, rows);
  const { rows: log } = await pool.query<CareLogEntry & { sheet: string; changedAt: Date }>(
    `SELECT sheet, action, revision, "changedBy", "changedAt" FROM (
       SELECT l.*, row_number() OVER (PARTITION BY sheet ORDER BY "changedAt" DESC, id DESC) AS n
       FROM "CareSheetLog" l WHERE sheet = ANY($1::text[])) recent
     WHERE n <= 5 ORDER BY "changedAt" DESC, id DESC`, [rows.map((r) => r.id)]);
  return rows.map((row) => ({
    id: row.id, season: row.season, status: row.status, state: sheetState(row, row), sourceUrl: row.sourceUrl,
    reviewedOn: row.reviewedOn, reviewedBy: row.reviewedBy, revision: row.revision, version: row.version,
    recheckReason: row.recheckReason, rules: rules.get(row.id)!,
    log: log.filter((l) => l.sheet === row.id).map(({ action, revision, changedBy, changedAt }) => ({
      action, revision, changedBy, changedAt: new Date(changedAt).toISOString() })),
  }));
}

/** Seasons staff may write and the listing's sessions per season. Null for an unknown or archived camp. */
export async function careSheetContext(campId: string, today = denverDate()) {
  const camp = (await getPool().query('SELECT 1 FROM "Camp" WHERE id=$1 AND "archivedAt" IS NULL', [campId])).rows[0];
  if (!camp) return null;
  const sessions: Record<number, string[]> = {};
  for (const s of await careSessions(campId)) (sessions[s.season] ??= []).push(s.id);
  return { seasons: careSeasons(today), sessions };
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

async function liveCamp(client: Queryable, campId: string) {
  const camp = (await client.query<{ websiteUrl: string | null }>(
    `SELECT "websiteUrl" FROM "Camp" WHERE id=$1 AND "archivedAt" IS NULL FOR SHARE`, [campId])).rows[0];
  if (!camp) throw new CareQuoteConflict('Restore the camp before changing its care and fees.');
  return camp;
}

async function lockedSheet(client: Queryable, campId: string, id: unknown, version: unknown) {
  if (typeof id !== 'string' || !Number.isInteger(version)) throw new CareQuoteInvalid('Choose a care sheet to change.');
  const row = (await client.query<SheetRow>(
    `SELECT ${SHEET} FROM "CareSheet" s JOIN "Camp" c ON c.id = s.camp WHERE s.id=$1 AND s.camp=$2 FOR UPDATE OF s`, [id, campId])).rows[0];
  if (!row || row.version !== version) throw new CareQuoteConflict('These care rules changed since you opened them. Reload and try again.');
  return row;
}

/** What families are quoted, for the revision check and the log. Ids are stable, so they are part of it. */
function content(rules: CareRules) {
  return JSON.stringify({
    closedDates: rules.closedDates, operatingWeekdays: rules.operatingWeekdays,
    options: rules.options.map((o) => ({ ...o, sessions: o.sessions === 'ALL' ? 'ALL' : [...o.sessions].sort() })),
    fees: rules.fees.map((f) => ({ ...f, sessions: f.sessions === 'ALL' ? 'ALL' : [...f.sessions].sort() })),
  });
}

async function logSheet(client: Queryable, sheetId: string, action: 'DRAFT' | 'PUBLISH' | 'WITHDRAW' | 'APPLY', by: string) {
  const row = (await client.query<SheetRow>(`SELECT ${SHEET} FROM "CareSheet" s JOIN "Camp" c ON c.id = s.camp WHERE s.id=$1`, [sheetId])).rows[0];
  const rules = (await loadRules(client, [row])).get(row.id)!;
  await client.query(`INSERT INTO "CareSheetLog"(sheet, action, revision, snapshot, "changedBy") VALUES ($1,$2,$3,$4,$5)`, [
    sheetId, action, row.revision,
    JSON.stringify({ status: row.status, season: row.season, sourceUrl: row.sourceUrl, reviewedOn: row.reviewedOn, listingWebsite: row.listingWebsite, rules: JSON.parse(content(rules)) }),
    by,
  ]);
}

async function writeRules(client: Queryable, sheetId: string, input: SheetInput) {
  const existing = await client.query<{ id: string; kind: 'option' | 'fee' }>(
    `SELECT id, 'option' AS kind FROM "CareOption" WHERE sheet=$1 UNION ALL SELECT id, 'fee' FROM "FeeRule" WHERE sheet=$1`, [sheetId]);
  const ownOptions = new Set(existing.rows.filter((r) => r.kind === 'option').map((r) => r.id));
  const ownFees = new Set(existing.rows.filter((r) => r.kind === 'fee').map((r) => r.id));
  // A key that is not one of this sheet's options is a new option.
  const optionId = new Map(input.options.map((o) => [o.key, ownOptions.has(o.key) ? o.key : randomUUID()]));
  const feeIds = input.fees.map((f) => (f.id && ownFees.has(f.id) ? f.id : randomUUID()));
  await client.query('DELETE FROM "CareRuleSession" WHERE sheet=$1', [sheetId]);
  await client.query('DELETE FROM "FeeRule" WHERE sheet=$1 AND NOT (id = ANY($2::text[]))', [sheetId, feeIds]);
  await client.query('DELETE FROM "CareOption" WHERE sheet=$1 AND NOT (id = ANY($2::text[]))', [sheetId, [...optionId.values()]]);
  for (const [position, o] of input.options.entries()) {
    await client.query(
      `INSERT INTO "CareOption"(id, sheet, position, kind, availability, label, "startTime", "endTime", weekdays, "exceptDates", "allSessions", "separateEnrollment")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date[],$11,$12)
       ON CONFLICT (id) DO UPDATE SET position=EXCLUDED.position, kind=EXCLUDED.kind, availability=EXCLUDED.availability, label=EXCLUDED.label,
         "startTime"=EXCLUDED."startTime", "endTime"=EXCLUDED."endTime", weekdays=EXCLUDED.weekdays, "exceptDates"=EXCLUDED."exceptDates",
         "allSessions"=EXCLUDED."allSessions", "separateEnrollment"=EXCLUDED."separateEnrollment"`,
      [optionId.get(o.key), sheetId, position, o.kind, o.availability, o.label, o.start, o.end, o.weekdays, o.exceptDates, o.sessions === 'ALL', o.separateEnrollment]);
    if (o.sessions !== 'ALL') for (const schedule of o.sessions)
      await client.query('INSERT INTO "CareRuleSession"(sheet, option, schedule) VALUES ($1,$2,$3)', [sheetId, optionId.get(o.key), schedule]);
  }
  for (const [position, f] of input.fees.entries()) {
    const id = feeIds[position];
    await client.query(
      `INSERT INTO "FeeRule"(id, sheet, position, role, label, "amountCents", unit, condition, eligibility, "careOption", "allSessions",
         "validFrom", "validTo", weekdays, "creditedToTuition", "billingKey")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO UPDATE SET position=EXCLUDED.position, role=EXCLUDED.role, label=EXCLUDED.label, "amountCents"=EXCLUDED."amountCents",
         unit=EXCLUDED.unit, condition=EXCLUDED.condition, eligibility=EXCLUDED.eligibility, "careOption"=EXCLUDED."careOption",
         "allSessions"=EXCLUDED."allSessions", "validFrom"=EXCLUDED."validFrom", "validTo"=EXCLUDED."validTo", weekdays=EXCLUDED.weekdays,
         "creditedToTuition"=EXCLUDED."creditedToTuition", "billingKey"=EXCLUDED."billingKey"`,
      [id, sheetId, position, f.role, f.label, f.amountCents, f.unit, f.condition, f.eligibility, f.careOption ? optionId.get(f.careOption) : null,
        f.sessions === 'ALL', f.validFrom, f.validTo, f.weekdays, f.creditedToTuition, f.billingKey]);
    if (f.sessions !== 'ALL') for (const schedule of f.sessions)
      await client.query('INSERT INTO "CareRuleSession"(sheet, fee, schedule) VALUES ($1,$2,$3)', [sheetId, id, schedule]);
  }
}

/** Sessions must be this camp's, current and in the sheet's season. */
async function checkScope(client: Queryable, campId: string, input: SheetInput) {
  const ids = [...new Set([...input.options, ...input.fees].flatMap((r) => (r.sessions === 'ALL' ? [] : r.sessions)))];
  if (!ids.length) return;
  const ok = await client.query(
    `SELECT id FROM "CampSchedule" WHERE id = ANY($1::text[]) AND "campId"=$2 AND "archivedAt" IS NULL AND EXTRACT(year FROM "startDate")=$3`,
    [ids, campId, input.season]);
  if (ok.rowCount !== ids.length) throw new CareQuoteConflict('A chosen session changed or left this season. Reload and choose again.');
}

const RETURN = 'RETURNING id, revision, version, status';

/**
 * Save staff's care sheet, as a draft or published. Publishing records that
 * staff checked every amount on the provider's page on the review date. A
 * published sheet cannot go back to a draft: publish the change or withdraw.
 * A published change to options, fees, closures or scope is a new revision.
 */
export async function saveSheet(
  campId: string,
  input: SheetInput,
  opts: { publish: boolean; checked?: boolean; id?: unknown; version?: unknown; by: string },
): Promise<{ id: string; revision: number; version: number; status: SheetStatus }> {
  if (opts.publish && opts.checked !== true) throw new CareQuoteInvalid('Confirm you checked every amount on the provider’s page.');
  return inTransaction(async (client) => {
    const camp = await liveCamp(client, campId);
    await checkScope(client, campId, input);
    const status: SheetStatus = opts.publish ? 'PUBLISHED' : 'DRAFT';
    let id: string;
    if (opts.id === undefined || opts.id === null) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO "CareSheet"(id, camp, season, status, "sourceUrl", "reviewedOn", "reviewedBy", "closedDates", "operatingWeekdays", "listingWebsite")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date[],$9,$10) ON CONFLICT (camp, season) DO NOTHING RETURNING id`,
        [randomUUID(), campId, input.season, status, input.sourceUrl, input.reviewedOn, opts.by, input.closedDates, input.operatingWeekdays, camp.websiteUrl]);
      if (!inserted.rows[0]) throw new CareQuoteConflict('This season already has care rules. Edit those instead.');
      id = inserted.rows[0].id;
      await writeRules(client, id, input);
    } else {
      const old = await lockedSheet(client, campId, opts.id, opts.version);
      if (old.season !== input.season) throw new CareQuoteInvalid('Care rules keep their season. Start new ones for another season.');
      if (old.status === 'PUBLISHED' && !opts.publish) throw new CareQuoteInvalid('Publish the change, or withdraw the care rules.');
      const before = content((await loadRules(client, [old])).get(old.id)!);
      await client.query(`UPDATE "CareSheet" SET "closedDates"=$2::date[], "operatingWeekdays"=$3 WHERE id=$1`, [old.id, input.closedDates, input.operatingWeekdays]);
      await writeRules(client, old.id, input);
      const after = content((await loadRules(client, [{ ...old, closedDates: input.closedDates, operatingWeekdays: input.operatingWeekdays }])).get(old.id)!);
      // Families never saw a draft, so its edits stay one revision.
      const revise = old.status !== 'DRAFT' && before !== after ? 1 : 0;
      await client.query(
        `UPDATE "CareSheet" SET status=$2, "sourceUrl"=$3, "reviewedOn"=$4, "reviewedBy"=$5, "listingWebsite"=$6, revision=revision+$7::int,
           "revisedAt"=CASE WHEN $7::int > 0 THEN now() ELSE "revisedAt" END, "recheckReason"=CASE WHEN $8 THEN NULL ELSE "recheckReason" END,
           version=version+1, "updatedAt"=now() WHERE id=$1`,
        [old.id, status, input.sourceUrl, input.reviewedOn, opts.by, camp.websiteUrl, revise, opts.publish]);
      id = old.id;
    }
    await logSheet(client, id, opts.publish ? 'PUBLISH' : 'DRAFT', opts.by);
    return (await client.query(`SELECT id, revision, version, status FROM "CareSheet" WHERE id=$1`, [id])).rows[0];
  });
}

export async function withdrawSheet(campId: string, opts: { id: unknown; version: unknown; by: string }) {
  return inTransaction(async (client) => {
    const old = await lockedSheet(client, campId, opts.id, opts.version);
    if (old.status !== 'PUBLISHED') throw new CareQuoteInvalid('These care rules are not published.');
    const saved = (await client.query(`UPDATE "CareSheet" SET status='WITHDRAWN', version=version+1, "updatedAt"=now() WHERE id=$1 ${RETURN}`, [old.id])).rows[0];
    await logSheet(client, old.id, 'WITHDRAW', opts.by);
    return saved as { id: string; revision: number; version: number; status: SheetStatus };
  });
}

// ── for provider season updates (roadmap H) ───────────────────────────────

/** A provider's care fee for one session, as H's season form sends it (lib/provider-season.ts). */
export interface ReviewedCareFee {
  campId: string;
  scheduleId: string;
  care: 'early' | 'late' | 'EARLY' | 'LATE';
  cents: number;
  unit: 'day' | 'week' | 'PER_DAY' | 'PER_WEEK';
  /** Who decided. Recorded in the log. */
  by: string;
  /** The page the fee was confirmed on. Needed only when the camp has no sheet for this season yet. */
  sourceUrl?: string;
}

export type AppliedCareFee = {
  sheetId: string; feeId: string; optionId: string; status: SheetStatus; revision: number;
  /** False when the same amount was already on file: nothing changed. */
  changed: boolean;
  /** A camp-wide fee for the same care differs: staff should recheck it. The session fee wins for this session. */
  recheck: boolean;
};

/**
 * Apply one reviewed care fee to one session, inside the caller's transaction.
 *
 * Contract:
 *  - `client` is a pg PoolClient with BEGIN already issued. This never
 *    commits or rolls back; on any thrown error the caller rolls back.
 *  - The caller has already recorded the staff decision that approved this
 *    fee (H's review path). This helper only applies it and logs `by`.
 *  - The session must belong to the camp, not be archived, and its start
 *    year is the season. A title match never stands in for the session ID.
 *  - The care option is the sheet's offered EARLY or LATE option for this
 *    session (session-scoped first, then all-sessions). Without one, it is
 *    created from the session's listed early drop-off or late pickup and
 *    its regular hours, scoped to this session; without those hours it
 *    throws CareQuoteInvalid.
 *  - The fee is a session-scoped CARE fee, per day or per week. Repeating
 *    the same amount changes nothing (`changed: false`). A different
 *    camp-wide fee for the same care sets the sheet's recheck reason.
 *  - With no sheet for the season, a DRAFT sheet is created: one fee never
 *    makes a complete quote, so staff review the rest before publishing.
 *    A published sheet gets a new revision; a draft does not.
 */
export async function applyReviewedCareFee(client: PoolClient, fee: ReviewedCareFee): Promise<AppliedCareFee> {
  const kind: CareKind = fee.care.toUpperCase() === 'EARLY' ? 'EARLY' : 'LATE';
  const unit: FeeUnit = fee.unit === 'day' || fee.unit === 'PER_DAY' ? 'PER_DAY' : 'PER_WEEK';
  if (!Number.isInteger(fee.cents) || fee.cents < 0 || fee.cents > 10_000_000) throw new CareQuoteInvalid('A care fee is whole cents up to $100,000.');
  const camp = await liveCamp(client, fee.campId);
  const session = (await client.query<{ startTime: string | null; endTime: string | null; earlyDropOff: string | null; latePickup: string | null; season: number; label: string }>(
    `SELECT "startTime", "endTime", "earlyDropOff", "latePickup", label, EXTRACT(year FROM "startDate")::int AS season
     FROM "CampSchedule" WHERE id=$1 AND "campId"=$2 AND "archivedAt" IS NULL FOR SHARE`, [fee.scheduleId, fee.campId])).rows[0];
  if (!session) throw new CareQuoteConflict('That session is no longer on this listing.');

  let sheet = (await client.query<SheetRow>(
    `SELECT ${SHEET} FROM "CareSheet" s JOIN "Camp" c ON c.id = s.camp WHERE s.camp=$1 AND s.season=$2 FOR UPDATE OF s`,
    [fee.campId, session.season])).rows[0];
  if (!sheet) {
    if (!fee.sourceUrl || !/^https?:\/\/\S+$/.test(fee.sourceUrl)) throw new CareQuoteInvalid('Name the page this fee was confirmed on.');
    await client.query(
      `INSERT INTO "CareSheet"(id, camp, season, status, "sourceUrl", "reviewedOn", "reviewedBy", "listingWebsite") VALUES ($1,$2,$3,'DRAFT',$4,$5,$6,$7)`,
      [randomUUID(), fee.campId, session.season, fee.sourceUrl, denverDate(), fee.by, camp.websiteUrl]);
    sheet = (await client.query<SheetRow>(`SELECT ${SHEET} FROM "CareSheet" s JOIN "Camp" c ON c.id = s.camp WHERE s.camp=$1 AND s.season=$2 FOR UPDATE OF s`,
      [fee.campId, session.season])).rows[0];
  }
  const rules = (await loadRules(client, [sheet])).get(sheet.id)!;
  const inScope = (s: SessionScope) => s === 'ALL' || s.includes(fee.scheduleId);
  const offered = rules.options.filter((o) => o.kind === kind && o.availability === 'OFFERED' && inScope(o.sessions));
  let option = offered.find((o) => o.sessions !== 'ALL') ?? offered[0];
  if (!option) {
    const { clockMinutes } = await import('./ingestion/session-time');
    const start = clockMinutes(kind === 'EARLY' ? session.earlyDropOff : session.endTime);
    const end = clockMinutes(kind === 'EARLY' ? session.startTime : session.latePickup);
    if (start === null || end === null || start >= end) throw new CareQuoteInvalid(`Add the session’s ${kind === 'EARLY' ? 'early drop-off' : 'late pickup'} time before its fee.`);
    const id = randomUUID();
    await client.query(
      `INSERT INTO "CareOption"(id, sheet, position, kind, availability, label, "startTime", "endTime", "allSessions") VALUES ($1,$2,$3,$4,'OFFERED',$5,$6,$7,false)`,
      [id, sheet.id, rules.options.length, kind, kind === 'EARLY' ? 'Early care' : 'Late care', hhmm(start), hhmm(end)]);
    await client.query('INSERT INTO "CareRuleSession"(sheet, option, schedule) VALUES ($1,$2,$3)', [sheet.id, id, fee.scheduleId]);
    option = { id, kind, availability: 'OFFERED', label: '', start, end, weekdays: null, exceptDates: [], sessions: [fee.scheduleId], separateEnrollment: false };
  }
  const careFees = rules.fees.filter((f) => f.role === 'CARE' && f.careOption === option!.id && f.unit === unit && f.eligibility === 'ALL');
  const own = careFees.find((f) => f.sessions !== 'ALL' && f.sessions.includes(fee.scheduleId));
  const wide = careFees.find((f) => f.sessions === 'ALL');
  let feeId: string, changed = true;
  if (own) {
    feeId = own.id;
    changed = own.amountCents !== fee.cents;
    if (changed) {
      // Only this session's fee changes, even if the rule was shared with others.
      if (own.sessions !== 'ALL' && own.sessions.length > 1) {
        await client.query('DELETE FROM "CareRuleSession" WHERE fee=$1 AND schedule=$2', [own.id, fee.scheduleId]);
        feeId = randomUUID();
        await insertFee(client, sheet.id, feeId, option.id, kind, unit, fee.cents, rules.fees.length, fee.scheduleId);
      } else {
        await client.query('UPDATE "FeeRule" SET "amountCents"=$2 WHERE id=$1', [own.id, fee.cents]);
      }
    }
  } else if (wide && wide.amountCents === fee.cents) {
    feeId = wide.id;
    changed = false;
  } else {
    feeId = randomUUID();
    await insertFee(client, sheet.id, feeId, option.id, kind, unit, fee.cents, rules.fees.length, fee.scheduleId);
  }
  const recheck = Boolean(wide && wide.amountCents !== fee.cents);
  if (changed) {
    await client.query(
      `UPDATE "CareSheet" SET revision=revision+CASE WHEN status='PUBLISHED' THEN 1 ELSE 0 END,
         "revisedAt"=CASE WHEN status='PUBLISHED' THEN now() ELSE "revisedAt" END,
         "recheckReason"=CASE WHEN $2::text IS NOT NULL THEN $2::text ELSE "recheckReason" END, version=version+1, "updatedAt"=now() WHERE id=$1`,
      [sheet.id, recheck ? `${session.label}: a session fee for ${kind === 'EARLY' ? 'early' : 'late'} care differs from the camp-wide fee` : null]);
    await logSheet(client, sheet.id, 'APPLY', fee.by);
  }
  const after = (await client.query<{ status: SheetStatus; revision: number }>('SELECT status, revision FROM "CareSheet" WHERE id=$1', [sheet.id])).rows[0];
  return { sheetId: sheet.id, feeId, optionId: option.id, status: after.status, revision: after.revision, changed, recheck };
}

async function insertFee(client: Queryable, sheet: string, id: string, option: string, kind: CareKind, unit: FeeUnit, cents: number, position: number, schedule: string) {
  await client.query(
    `INSERT INTO "FeeRule"(id, sheet, position, role, label, "amountCents", unit, condition, eligibility, "careOption", "allSessions")
     VALUES ($1,$2,$3,'CARE',$4,$5,$6,'ELECTIVE','ALL',$7,false)`,
    [id, sheet, position, kind === 'EARLY' ? 'Early care' : 'Late care', cents, unit, option]);
  await client.query('INSERT INTO "CareRuleSession"(sheet, fee, schedule) VALUES ($1,$2,$3)', [sheet, id, schedule]);
}
