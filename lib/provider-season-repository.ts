/**
 * Provider season view: reads, server-side preview, submission and staff
 * decisions (docs/provider-season.md, migration 063).
 *
 * - Only active, approved "ListingAccess" grants for the signed-in member and
 *   email, on listings still matching the grant (same site, owner and
 *   community), within the CAMPFIT_PROVIDER_SEASON rollout scope.
 * - A submission is one pending "CampReport" per camp in the existing staff
 *   queue, plus typed changes. Each camp commits on its own; a retry with the
 *   same submission key returns the stored receipt and never adds a report.
 * - Nothing changes a public field until staff apply it, and staff can never
 *   apply their own submission.
 */
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { active, sameListing } from './listing-scope';
import { sourcePage } from './listing-access';
import { readRollout, rolloutShows, type Rollout } from './rollout';
import {
  beforeValue,
  cleanNote,
  LIMITS,
  parseSeasonEdit,
  sameValue,
  seasonReportText,
  toClock24,
  seasonRows,
  rowCounts,
  type ChangeRow,
  type SeasonCamp,
  type SeasonEdit,
  type SeasonField,
  type SeasonSession,
} from './provider-season';
import { lockCampClaims, lockCampForClaimWrites } from './admin/unreviewed-change';
import { updateLockedCampFields } from './admin/camp-repository';
import { applyLockedSessionTimes, type SessionTimes } from './admin/season-editor';
import type { AdminAccess } from './admin/access';
import {
  applyReviewedRegistrationDate,
  EventConflict,
  EventInvalid,
  registrationEventsRollout,
} from './registration-events-repository';
import { applyReviewedCareFee, CareQuoteConflict, CareQuoteInvalid, careQuotesRollout } from './care-quote-repository';

type Db = Pick<PoolClient, 'query'>;
export type Member = { id: string; email: string };

export function seasonRollout(env?: Record<string, string | undefined>): Rollout {
  return readRollout('CAMPFIT_PROVIDER_SEASON', env);
}

/** Whether a provider account sees a provider feature at all ("staff" mode: only named pilot accounts). */
export function providerSees(rollout: Rollout, userId: string | null | undefined) {
  return rollout.mode === 'on' || (rollout.mode === 'staff' && !!userId && rollout.accounts.has(userId));
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const pendingFor = `EXISTS (SELECT FROM "CampReport" r WHERE r."listingAccess"=a.id AND r.status='PENDING'
  AND NOT r."recrawlRequest" AND r."providerProposal" IS NULL)`;

type CampRow = Omit<SeasonCamp, 'sessions' | 'status'> & { access: string; pending: boolean; verifiedOn: string | null };

/** The member's approved listings in rollout scope, with their sessions for the season. */
export async function loadSeason(
  db: Db,
  member: Member,
  season: number,
  options: { camps?: string[]; rollout?: Rollout; lock?: boolean } = {},
): Promise<(SeasonCamp & { access: string })[]> {
  const rollout = options.rollout ?? seasonRollout();
  if (rollout.mode === 'off') return [];
  const { rows } = await db.query<CampRow>(
    `SELECT c.id,c.name,c.city,c."communitySlug",c."websiteUrl" AS website,c."applicationUrl",c."campType",
      c."registrationStatus",c."registrationOpenDate"::text AS "registrationOpenDate",
      c."registrationCloseDate"::text AS "registrationCloseDate",a.id::text AS access,${pendingFor} AS pending,
      to_char(c."lastVerifiedAt" AT TIME ZONE 'America/Denver','YYYY-MM-DD') AS "verifiedOn"
    FROM "Camp" c JOIN "ListingAccess" a ON a.camp=c.id
    WHERE a.member=$1 AND a.email=$2 AND a.approved IS NOT NULL AND ${active} AND ${sameListing}
      AND c."websiteUrl" ~* '^https?://' AND ($3::text[] IS NULL OR c.id=ANY($3))
    ORDER BY c.name,c.id ${options.lock ? 'FOR UPDATE OF a,c' : ''}`,
    [member.id, member.email, options.camps ?? null],
  );
  const camps = rows.filter((c) => rolloutShows(rollout, { staff: false, userId: member.id }, c));
  if (!camps.length) return [];
  const ids = camps.map((c) => c.id);
  // One at a time: `db` may be a transaction client.
  const sessions = await db.query<SeasonSession & { campId: string }>(
      `SELECT s.id,s."campId",s.label,s."startDate"::text AS "startDate",s."endDate"::text AS "endDate",
        s."startTime",s."endTime",s."earlyDropOff",s."latePickup",h.guidance AS "hoursGuide",
        EXISTS (SELECT FROM "CampPricing" p WHERE p."campId"=s."campId" AND (p."scheduleId" IS NULL OR p."scheduleId"=s.id)) AS priced
      FROM "CampSchedule" s LEFT JOIN "SessionHours" h ON h.session=s.id
      WHERE s."campId"=ANY($1) AND s."archivedAt" IS NULL AND EXTRACT(YEAR FROM s."startDate")=$2
      ORDER BY s."startDate",s.label,s.id`,
      [ids, season],
  );
  const latest = await db.query<{ camp: string; outcome: string; decision: string | null; note: string | null; at: string }>(
      `SELECT DISTINCT ON (pc.camp) pc.camp,pc.outcome,pc.decision,pc."decisionNote" AS note,
        to_char(COALESCE(pc."decidedAt",pc."createdAt") AT TIME ZONE 'America/Denver','YYYY-MM-DD') AS at
      FROM "ProviderSeasonCamp" pc JOIN "ProviderSeasonBatch" b ON b.id=pc.batch
      WHERE b.member=$1 AND pc.camp=ANY($2) AND pc.outcome='SUBMITTED' ORDER BY pc.camp,pc."createdAt" DESC`,
      [member.id, ids],
  );
  const attested = await db.query<{ camp: string; on: string }>(
      `SELECT camp,max("attestedOn")::text AS on FROM "ProviderAttestation"
      WHERE camp=ANY($1) AND season=$2 GROUP BY camp`,
      [ids, season],
  );
  return camps.map(({ pending, verifiedOn, ...camp }) => {
    const confirmed = [attested.rows.find((r) => r.camp === camp.id)?.on ?? null, verifiedOn]
      .filter((d): d is string => !!d)
      .sort()
      .pop() ?? null;
    const last = latest.rows.find((r) => r.camp === camp.id);
    return {
      ...camp,
      sessions: sessions.rows.filter((s) => s.campId === camp.id).map(({ campId: _campId, ...s }) => s),
      status: {
        pending,
        latest: last ? { outcome: last.outcome, decision: last.decision, note: last.note, at: last.at } : null,
        confirmedOn: confirmed,
      },
    };
  });
}

/** The season view's data: the member's scope with each camp's version, without grant IDs. */
export async function seasonView(member: Member, season: number) {
  const camps = await loadSeason(getPool(), member, season);
  return camps.map(({ access, ...camp }) => ({ ...camp, version: campVersion({ ...camp, access }) }));
}

/** Every value a submission depends on. Any change to the listing or its season sessions makes a preview stale. */
export function campVersion(camp: SeasonCamp & { access: string }) {
  return digest([
    camp.id, camp.access, camp.website, camp.communitySlug, camp.applicationUrl,
    camp.registrationStatus, camp.registrationOpenDate, camp.registrationCloseDate,
    camp.sessions.map((s) => [s.id, s.label, s.startDate, s.endDate, s.startTime, s.endTime, s.earlyDropOff, s.latePickup, s.hoursGuide ?? null]),
  ]);
}

export type SeasonInput = {
  season: number;
  sessions: string[];
  exceptions: string[];
  edit: SeasonEdit;
  note: string;
};

const ID = /^[A-Za-z0-9_-]{1,64}$/;
function ids(value: unknown, max: number) {
  if (!Array.isArray(value) || value.length > max || value.some((v) => typeof v !== 'string' || !ID.test(v))) return null;
  return [...new Set(value as string[])];
}

export function parseSeasonInput(raw: unknown): SeasonInput | { error: string } {
  const input = (raw ?? {}) as Record<string, unknown>;
  const season = Number(input.season);
  if (!Number.isInteger(season) || season < 2020 || season > 2100) return { error: 'Choose a season.' };
  const sessions = ids(input.sessions, LIMITS.sessions);
  const exceptions = ids(input.exceptions ?? [], LIMITS.sessions);
  if (!sessions?.length || !exceptions) return { error: 'Select at least one session.' };
  const parsed = parseSeasonEdit(input.edit);
  if ('error' in parsed) return parsed;
  const note = cleanNote(input.note);
  if (note === null) return { error: `Keep the note under ${LIMITS.note} characters.` };
  return { season, sessions, exceptions, edit: parsed.edit, note };
}

export type PreviewCamp = {
  id: string;
  name: string;
  version: string;
  source: string;
  host: string;
  rows: ChangeRow[];
  exceptions: { id: string; label: string }[];
  pending: boolean;
};

/** Server-side preview over the member's current scope. Sessions outside it are counted, never shown. */
export async function previewSeason(member: Member, input: SeasonInput, db: Db = getPool()) {
  const camps = await loadSeason(db, member, input.season);
  const selected = new Set(input.sessions);
  const exceptions = new Set(input.exceptions);
  const known = new Set(camps.flatMap((c) => c.sessions.map((s) => s.id)));
  const preview: PreviewCamp[] = [];
  for (const camp of camps) {
    if (!camp.sessions.some((s) => selected.has(s.id))) continue;
    const { rows, exceptions: excepted } = seasonRows(camp, selected, exceptions, input.edit);
    const site = new URL(camp.website);
    preview.push({
      id: camp.id,
      name: camp.name,
      version: campVersion(camp),
      source: site.protocol === 'https:' && !site.search && !site.hash ? site.href : '',
      host: site.host,
      rows,
      exceptions: excepted,
      pending: camp.status.pending,
    });
  }
  if (preview.length > LIMITS.camps) return { error: `Choose sessions from up to ${LIMITS.camps} camps at a time.` } as const;
  return {
    camps: preview,
    unavailable: input.sessions.filter((id) => !known.has(id)).length,
    counts: rowCounts(preview.flatMap((c) => c.rows)),
  } as const;
}

export type Receipt = {
  camp: string;
  name: string;
  outcome: 'submitted' | 'pending' | 'stale' | 'rejected' | 'nothing';
  changes: number;
};
const OUTCOME = { SUBMITTED: 'submitted', PENDING: 'pending', STALE: 'stale', REJECTED: 'rejected', NOTHING: 'nothing' } as const;

/**
 * Submit a previewed batch. Each camp is checked and committed on its own:
 * the grant, rollout scope, listing match, season sessions and version are
 * read again under the camp's claim lock. Only an unchanged, still-authorized
 * camp with real changes becomes a pending report.
 */
export async function submitSeason(
  member: Member,
  input: SeasonInput & { key: string; versions: Record<string, string>; sources: Record<string, string> },
): Promise<{ receipts: Receipt[] } | { error: string }> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(input.key)) return { error: 'Preview again before sending.' };
  const campIds = Object.keys(input.versions ?? {});
  if (!campIds.length || campIds.length > LIMITS.camps || campIds.some((id) => !ID.test(id) || typeof input.versions[id] !== 'string'))
    return { error: 'Preview again before sending.' };
  const payload = digest([
    input.season, [...input.sessions].sort(), [...input.exceptions].sort(), input.edit, input.note,
    campIds.sort().map((id) => [id, input.versions[id], input.sources?.[id] ?? '']),
  ]);
  const pool = getPool();
  let batch: string;
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO "ProviderSeasonBatch"(member,"submissionKey",payload,season) VALUES ($1,$2,$3,$4)
      ON CONFLICT (member,"submissionKey") DO NOTHING RETURNING id`,
      [member.id, input.key, payload, input.season],
    );
    if (inserted.rows[0]) batch = inserted.rows[0].id;
    else {
      const { rows: [existing] } = await pool.query<{ id: string; payload: string }>(
        `SELECT id,payload FROM "ProviderSeasonBatch" WHERE member=$1 AND "submissionKey"=$2`,
        [member.id, input.key],
      );
      if (!existing || existing.payload !== payload) return { error: 'This preview was already sent. Preview again to send other changes.' };
      batch = existing.id;
    }
  } catch (error) {
    if ((error as { code?: string }).code === '23503') return { error: 'Sign in again to send changes.' };
    throw error;
  }
  const receipts: Receipt[] = [];
  for (const camp of campIds) receipts.push(await submitCamp(batch, camp, member, input));
  return { receipts };
}

async function submitCamp(
  batch: string,
  campId: string,
  member: Member,
  input: SeasonInput & { versions: Record<string, string>; sources: Record<string, string> },
): Promise<Receipt> {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    // The same lock as provider feedback, staff edits and proposal refresh.
    await lockCampClaims(db, campId);
    const { rows: [named] } = await db.query<{ name: string }>('SELECT name FROM "Camp" WHERE id=$1', [campId]);
    if (!named) {
      await db.query('ROLLBACK');
      return { camp: campId, name: '', outcome: 'rejected', changes: 0 };
    }
    const done = async (outcome: keyof typeof OUTCOME, extra: { access?: string; report?: string; version?: string; exceptions?: unknown[]; changes?: number } = {}) => {
      await db.query(
        `INSERT INTO "ProviderSeasonCamp"(batch,camp,"listingAccess",report,outcome,version,exceptions)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [batch, campId, extra.access ?? null, extra.report ?? null, outcome, extra.version ?? input.versions[campId] ?? '', JSON.stringify(extra.exceptions ?? [])],
      );
      await db.query('COMMIT');
      return { camp: campId, name: named.name, outcome: OUTCOME[outcome], changes: extra.changes ?? 0 };
    };
    const { rows: [stored] } = await db.query<{ outcome: keyof typeof OUTCOME; changes: number }>(
      `SELECT pc.outcome,(SELECT count(*)::int FROM "ProviderSeasonChange" ch WHERE ch.batch=pc.batch AND ch.camp=pc.camp) AS changes
      FROM "ProviderSeasonCamp" pc WHERE pc.batch=$1 AND pc.camp=$2`,
      [batch, campId],
    );
    if (stored) {
      await db.query('COMMIT');
      return { camp: campId, name: named.name, outcome: OUTCOME[stored.outcome], changes: stored.changes };
    }
    const [camp] = await loadSeason(db, member, input.season, { camps: [campId], lock: true });
    if (!camp) return await done('REJECTED');
    const version = campVersion(camp);
    if (version !== input.versions[campId]) return await done('STALE', { access: camp.access, version });
    const { rows, exceptions } = seasonRows(camp, new Set(input.sessions), new Set(input.exceptions), input.edit);
    const changes = rows.filter((r) => r.status === 'change');
    if (!changes.length) return await done('NOTHING', { access: camp.access, version });
    const source = sourcePage(input.sources?.[campId] ?? '', camp.website);
    if (!source) return await done('REJECTED', { access: camp.access, version });
    const description = seasonReportText({ season: input.season, rows, exceptions, note: input.note, source });
    const allNew = changes.every((r) => r.before === null);
    const report = await db.query<{ id: string }>(
      `INSERT INTO "CampReport"("campId",type,description,"listingAccess")
      SELECT $1,$2,$3,$4 WHERE NOT EXISTS (SELECT FROM "CampReport" WHERE "listingAccess"=$4 AND status='PENDING'
        AND NOT "recrawlRequest" AND "providerProposal" IS NULL)
      RETURNING id`,
      [campId, allNew ? 'MISSING_INFO' : 'WRONG_INFO', description, camp.access],
    );
    if (!report.rows[0]) return await done('PENDING', { access: camp.access, version });
    await db.query(
      `INSERT INTO "ProviderSeasonCamp"(batch,camp,"listingAccess",report,outcome,version,source,exceptions)
      VALUES ($1,$2,$3,$4,'SUBMITTED',$5,$6,$7)`,
      [batch, campId, camp.access, report.rows[0].id, version, source, JSON.stringify(exceptions)],
    );
    for (const change of changes) {
      await db.query(
        `INSERT INTO "ProviderSeasonChange"(batch,camp,session,field,before,after) VALUES ($1,$2,$3,$4,$5,$6)`,
        [batch, campId, change.session, change.field, JSON.stringify(change.before), JSON.stringify(change.after)],
      );
    }
    await db.query('COMMIT');
    return { camp: campId, name: named.name, outcome: 'submitted', changes: changes.length };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

/** "Confirm unchanged": a dated statement by the director, once a day per camp. Not staff verification. */
export async function attestUnchanged(member: Member, campId: string, season: number, version: string) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    const [camp] = await loadSeason(db, member, season, { camps: [campId], lock: true });
    if (!camp || campVersion(camp) !== version) {
      await db.query('ROLLBACK');
      return false;
    }
    await db.query(
      `INSERT INTO "ProviderAttestation"(camp,"listingAccess",member,season,version) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (camp,member,season,"attestedOn") DO UPDATE SET version=EXCLUDED.version`,
      [campId, camp.access, member.id, season, version],
    );
    await db.query('COMMIT');
    return true;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

// ── Staff review ───────────────────────────────────────────────────────────

type StoredChange = {
  id: string;
  session: string | null;
  field: SeasonField;
  before: unknown;
  after: unknown;
  status: string;
  label: string | null;
};

type ApplyContext = { campId: string; season: number; source: string; actor: string };

/**
 * Deadlines go to registration events (roadmap C, applyReviewedRegistrationDate)
 * and care fees to care sheets (roadmap E, applyReviewedCareFee), each only
 * while its own rollout switch is on. With a switch off its tables are not
 * written, and staff accept the change for entry by hand (ACCEPTED). A result
 * that is not public yet (a queued time, a draft sheet) is ACCEPTED too, so a
 * director never reads "applied" for something families can't see.
 */
type Applier = (client: PoolClient, ctx: ApplyContext, change: StoredChange) => Promise<'APPLIED' | 'ACCEPTED'>;
export const EXTERNAL_APPLIERS: Record<'deadline' | 'careFee', Applier> = {
  async deadline(client, ctx, change) {
    if (registrationEventsRollout().mode === 'off' || !change.session) return 'ACCEPTED';
    const after = change.after as NonNullable<SeasonEdit['deadline']>;
    const applied = await applyReviewedRegistrationDate(client, {
      campId: ctx.campId, sessionId: change.session, season: ctx.season,
      kind: after.kind === 'opening' ? 'OPENING' : 'CLOSING', localDate: after.date, localTime: toClock24(after.time),
      sourceUrl: ctx.source, reviewedBy: ctx.actor,
    });
    return applied.outcome === 'queued' ? 'ACCEPTED' : 'APPLIED';
  },
  async careFee(client, ctx, change) {
    if (careQuotesRollout().mode === 'off' || !change.session) return 'ACCEPTED';
    const after = change.after as NonNullable<SeasonEdit['careFee']>;
    const applied = await applyReviewedCareFee(client, {
      campId: ctx.campId, scheduleId: change.session, care: after.care, cents: after.cents, unit: after.unit,
      by: ctx.actor, sourceUrl: ctx.source,
    });
    return applied.status === 'PUBLISHED' ? 'APPLIED' : 'ACCEPTED';
  },
};
const HELPER_ERRORS = [EventInvalid, EventConflict, CareQuoteInvalid, CareQuoteConflict];

async function reviewCamp(db: Db, campId: string) {
  const { rows: [camp] } = await db.query<Omit<SeasonCamp, 'sessions' | 'status'>>(
    `SELECT c.id,c.name,c.city,c."communitySlug",c."websiteUrl" AS website,c."applicationUrl",c."campType",
      c."registrationStatus",c."registrationOpenDate"::text AS "registrationOpenDate",
      c."registrationCloseDate"::text AS "registrationCloseDate"
    FROM "Camp" c WHERE c.id=$1`,
    [campId],
  );
  if (!camp) return null;
  const { rows: sessions } = await db.query<SeasonSession>(
    `SELECT s.id,s.label,s."startDate"::text AS "startDate",s."endDate"::text AS "endDate",s."startTime",s."endTime",
      s."earlyDropOff",s."latePickup",h.guidance AS "hoursGuide",true AS priced
    FROM "CampSchedule" s LEFT JOIN "SessionHours" h ON h.session=s.id WHERE s."campId"=$1 AND s."archivedAt" IS NULL`,
    [campId],
  );
  return { ...camp, sessions, status: { pending: true, latest: null, confirmedOn: null } } satisfies SeasonCamp;
}

/** A season report for staff, with each change marked stale when the listing moved on since submission. */
export async function getSeasonReview(reportId: string, communities: string[] | null, db: Db = getPool()) {
  const { rows: [report] } = await db.query<{
    id: string; status: string; campId: string; campName: string; communitySlug: string; batch: string; season: number;
    exceptions: { id: string; label: string }[]; member: string | null; email: string | null; granted: boolean;
    decision: string | null; decisionNote: string | null; source: string | null; description: string;
  }>(
    `SELECT r.id,r.status,r."campId",c.name AS "campName",c."communitySlug",pc.batch,pc.exceptions,b.season,
      a.member,a.email,(a.id IS NOT NULL AND a.approved IS NOT NULL AND ${active} AND ${sameListing}) AS granted,
      pc.decision,pc."decisionNote",pc.source,r.description
    FROM "CampReport" r JOIN "Camp" c ON c.id=r."campId" JOIN "ProviderSeasonCamp" pc ON pc.report=r.id
    JOIN "ProviderSeasonBatch" b ON b.id=pc.batch LEFT JOIN "ListingAccess" a ON a.id=pc."listingAccess"
    WHERE r.id=$1 AND ($2::text[] IS NULL OR c."communitySlug"=ANY($2))`,
    [reportId, communities],
  );
  if (!report) return null;
  const camp = await reviewCamp(db, report.campId);
  const { rows: changes } = await db.query<StoredChange>(
    `SELECT ch.id::text,ch.session,ch.field,ch.before,ch.after,ch.status,s.label
    FROM "ProviderSeasonChange" ch LEFT JOIN "CampSchedule" s ON s.id=ch.session
    WHERE ch.batch=$1 AND ch.camp=$2 ORDER BY s."startDate" NULLS FIRST,s.label,ch.field`,
    [report.batch, report.campId],
  );
  const rows = changes.map((change) => {
    const session = change.session ? camp?.sessions.find((s) => s.id === change.session) ?? null : null;
    const gone = !camp || (change.session !== null && !session);
    const current = gone ? undefined : beforeValue(camp!, session, change.field, change.after);
    const stale = gone || (!sameValue(current, change.before) && !sameValue(current, change.after));
    return { ...change, label: change.label ?? (change.session ? 'Removed session' : 'All sessions'), current: current ?? null, stale };
  });
  const version = digest([report.id, report.status, rows.map((r) => [r.id, r.status, r.current, r.stale])]);
  const { member, email, ...rest } = report;
  return { ...rest, owner: { member, email }, rows, version };
}

export type SeasonDecision = { decision: 'apply' | 'reject' | 'clarify'; note: string; version: string };

/**
 * Staff decide a season report. Apply writes the hours, care times and
 * official link the provider sent — under the camp's claim lock, only if the
 * provider's grant still holds and no value moved since submission — and
 * withdraws verification of what changed, exactly like a manual edit. Reject
 * and clarify change nothing public; the note is shown to the director.
 */
export async function decideSeason(admin: AdminAccess, reportId: string, input: SeasonDecision) {
  const note = cleanNote(input.note);
  if (note === null || !['apply', 'reject', 'clarify'].includes(input.decision)) return { error: 'Check the decision and note.' } as const;
  if (input.decision === 'clarify' && !note) return { error: 'Say what the provider should clarify.' } as const;
  const scope = admin.isAdmin ? null : admin.communities;
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: [head] } = await client.query<{ campId: string }>(
      `SELECT "campId" FROM "CampReport" WHERE id=$1`, [reportId],
    );
    if (!head) {
      await client.query('ROLLBACK');
      return { error: 'This report no longer exists.' } as const;
    }
    await lockCampForClaimWrites(client, head.campId);
    const locked = await client.query(`SELECT FROM "CampReport" WHERE id=$1 AND status='PENDING' FOR UPDATE`, [reportId]);
    const review = locked.rowCount ? await getSeasonReview(reportId, scope, client) : null;
    if (!review) {
      await client.query('ROLLBACK');
      return { error: 'This report is no longer pending. Reload.' } as const;
    }
    if (review.owner.member === admin.userId || (review.owner.email ?? '').toLowerCase() === admin.email.toLowerCase()) {
      await client.query('ROLLBACK');
      return { error: 'Another reviewer must decide your own submission.' } as const;
    }
    if (review.version !== input.version) {
      await client.query('ROLLBACK');
      return { error: 'This report changed. Reload before deciding.' } as const;
    }
    const actor = admin.email;
    let applied = 0;
    if (input.decision === 'apply') {
      if (!review.owner.member || !review.granted) {
        await client.query('ROLLBACK');
        return { error: 'The provider no longer has access to this listing. Reject or ask for clarification.' } as const;
      }
      if (review.rows.some((r) => r.stale)) {
        await client.query('ROLLBACK');
        return { error: 'Some values changed since the provider sent them. Reject or ask for clarification.' } as const;
      }
      try {
        applied = await applyChanges(client, review.rows, {
          campId: review.campId, season: review.season, source: review.source ?? '', actor,
        });
      } catch (error) {
        // A helper refused a value (bad time, archived session, missing care window): change nothing.
        if (!HELPER_ERRORS.some((type) => error instanceof type)) throw error;
        await client.query('ROLLBACK');
        return { error: (error as Error).message } as const;
      }
    }
    const status = input.decision === 'apply' ? null : input.decision === 'reject' ? 'REJECTED' : 'CLARIFY';
    if (status) await client.query(`UPDATE "ProviderSeasonChange" SET status=$3 WHERE batch=$1 AND camp=$2`, [review.batch, review.campId, status]);
    await client.query(
      `UPDATE "ProviderSeasonCamp" SET decision=$3,"decisionNote"=$4,"decidedBy"=$5,"decidedAt"=now() WHERE batch=$1 AND camp=$2`,
      [review.batch, review.campId, input.decision === 'apply' ? 'APPLIED' : status, note || null, actor],
    );
    await client.query(
      `UPDATE "CampReport" SET status=$2,"adminNotes"=$3,"updatedAt"=now() WHERE id=$1`,
      [reportId, input.decision === 'apply' ? 'REVIEWED' : 'DISMISSED', [`Season ${input.decision}`, note].filter(Boolean).join(' · ')],
    );
    await client.query('COMMIT');
    return { ok: true, applied } as const;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const COLUMN: Partial<Record<SeasonField, (keyof SessionTimes)[]>> = {
  hours: ['startTime', 'endTime'],
  early: ['earlyDropOff'],
  pickup: ['latePickup'],
};

async function applyChanges(client: PoolClient, rows: StoredChange[], ctx: ApplyContext) {
  const { campId, actor } = ctx;
  const pending = rows.filter((row) => row.status === 'PENDING');
  const bySession = new Map<string, StoredChange[]>();
  for (const row of pending) {
    if (row.session && COLUMN[row.field]) bySession.set(row.session, [...(bySession.get(row.session) ?? []), row]);
  }
  let applied = 0;
  // Hours and care times first: a care fee attaches to the care window they define.
  // The season editor's withdrawal-only writer: it records no evidence and can only lower verification.
  await applyLockedSessionTimes(client, campId, [...bySession].map(([id, changes]) => {
    const values: SessionTimes = {};
    for (const change of changes) {
      if (change.field === 'hours') {
        const hours = change.after as { start: string; end: string };
        values.startTime = hours.start;
        values.endTime = hours.end;
      } else values[COLUMN[change.field]![0]] = String(change.after);
    }
    return { id, values };
  }), { actor, method: 'provider-season', notes: 'Provider season update applied by staff; not yet verified.' });
  for (const changes of bySession.values()) {
    await client.query(`UPDATE "ProviderSeasonChange" SET status='APPLIED' WHERE id=ANY($1::bigint[])`, [changes.map((c) => c.id)]);
    applied += changes.length;
  }
  for (const row of pending) {
    if (row.field === 'link') {
      await updateLockedCampFields(client, campId, [['applicationUrl', row.after]], actor);
      await client.query(`UPDATE "ProviderSeasonChange" SET status='APPLIED' WHERE id=$1`, [row.id]);
      applied++;
    } else if (row.field === 'deadline' || row.field === 'careFee') {
      const status = await EXTERNAL_APPLIERS[row.field](client, ctx, row);
      await client.query(`UPDATE "ProviderSeasonChange" SET status=$2 WHERE id=$1`, [row.id, status]);
      if (status === 'APPLIED') applied++;
    }
  }
  return applied;
}
