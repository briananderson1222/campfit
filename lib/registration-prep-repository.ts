/**
 * Registration prep storage and reads (rules in lib/registration-prep.ts).
 * Nothing here runs while CAMPFIT_REGISTRATION_PREP is off: no read, no
 * write, so the switch can ship before migration 060 is applied.
 */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { evaluateAdminAccess, isConfiguredAdmin } from './admin/access';
import { getPool } from './db';
import { PUBLIC_CAMP_SQL } from './public-camp';
import {
  prepChecklist,
  prepState,
  stepsChanged,
  type PrepChecklist,
  type PrepInput,
  type PrepListing,
  type PrepRecord,
  type PrepState,
} from './registration-prep';
import { registrationSeasonChoices } from './registration-season';
import { ANONYMOUS, readRollout, rolloutPreview, rolloutShows, type Rollout, type RolloutViewer } from './rollout';
import { createClient } from './supabase/server';
import { denverDate, type Camp } from './types';

export const PREP_SWITCH = 'CAMPFIT_REGISTRATION_PREP';
export const registrationPrepRollout = (env: Record<string, string | undefined> = process.env): Rollout =>
  readRollout(PREP_SWITCH, env);

export class PrepConflict extends Error {}
export class PrepInvalid extends Error {}

const RECORD = `p.id, p.camp AS "campId", p.season, p.status, p.steps, p."sourceUrl", p.revision,
  p."revisedAt", p."reviewedOn"::text AS "reviewedOn", p."expiresOn"::text AS "expiresOn", p."reviewedBy",
  p."listingWebsite", p."listingCommunity", p.version`;
const LISTING = `c."websiteUrl", c."communitySlug", c."campType", c."campTypes", c."registrationSeason"`;

type Row = Omit<PrepRecord, 'revisedAt'> & PrepListing & { revisedAt: string | Date };

function record(row: Row): PrepRecord {
  return {
    id: row.id, campId: row.campId, season: row.season, status: row.status, steps: row.steps,
    sourceUrl: row.sourceUrl, revision: row.revision,
    revisedAt: row.revisedAt instanceof Date ? row.revisedAt.toISOString() : String(row.revisedAt),
    reviewedOn: row.reviewedOn, expiresOn: row.expiresOn, reviewedBy: row.reviewedBy,
    listingWebsite: row.listingWebsite, listingCommunity: row.listingCommunity, version: row.version,
  };
}

function listing(row: Row): PrepListing {
  return {
    websiteUrl: row.websiteUrl, communitySlug: row.communitySlug, campType: row.campType,
    campTypes: row.campTypes ?? [], registrationSeason: row.registrationSeason,
  };
}

/**
 * Who is looking, for the rollout: staff (an admin or any community
 * moderator) and the account ID. One auth read, made only when a decision
 * depends on it. `known` skips the read when the page already has the user.
 */
export async function prepViewer(known?: { id: string; email?: string | null } | null): Promise<RolloutViewer> {
  try {
    const user = known === undefined ? (await (await createClient()).auth.getUser()).data.user : known;
    if (!user?.id) return ANONYMOUS;
    const pool = getPool();
    const [admin, assignments] = await Promise.all([
      pool.query<{ isAdmin: boolean }>('SELECT "isAdmin" FROM "User" WHERE id=$1', [user.id]),
      pool.query<{ communitySlug: string; role: 'ADMIN' | 'MODERATOR' }>(
        'SELECT "communitySlug", role FROM "CommunityModeratorAssignment" WHERE "userId"=$1', [user.id]),
    ]);
    const access = evaluateAdminAccess({
      userId: user.id, email: user.email ?? '',
      isAdmin: isConfiguredAdmin(user.email ?? '') || admin.rows[0]?.isAdmin === true,
      assignments: assignments.rows, allowModerator: true,
    });
    return { staff: 'access' in access, userId: user.id };
  } catch {
    return { staff: false, userId: null };
  }
}

/**
 * The checklists to show on these public listings today, by camp ID. Empty
 * when the switch is off, and on any read failure: a camp page never breaks
 * for want of a checklist.
 */
export async function registrationPrepFor(
  campIds: string[],
  viewer: RolloutViewer | (() => Promise<RolloutViewer>) = ANONYMOUS,
  opts: { rollout?: Rollout; today?: string } = {},
): Promise<Record<string, PrepChecklist>> {
  const rollout = opts.rollout ?? registrationPrepRollout();
  const ids = [...new Set(campIds)].filter(Boolean);
  if (rollout.mode === 'off' || !ids.length) return {};
  const today = opts.today ?? denverDate();
  try {
    const { rows } = await getPool().query<Row>(
      `SELECT ${RECORD}, ${LISTING} FROM "RegistrationPrep" p JOIN "Camp" c ON c.id=p.camp
       WHERE p.camp = ANY($1::text[]) AND p.status='PUBLISHED' AND ${PUBLIC_CAMP_SQL}`,
      [ids],
    );
    const live = rows.filter((row) => prepState(row, listing(row), today) === 'live');
    if (!live.length) return {};
    // Ask who is looking only when the answer changes what is shown.
    let who = typeof viewer === 'function' ? null : viewer;
    const out: Record<string, PrepChecklist> = {};
    for (const row of live) {
      const scope = { id: row.campId, communitySlug: row.communitySlug };
      if (!who && rolloutShows(rollout, ANONYMOUS, scope)) {
        out[row.campId] = prepChecklist(record(row), listing(row), today)!;
        continue;
      }
      who ??= await (viewer as () => Promise<RolloutViewer>)();
      if (!rolloutShows(rollout, who, scope)) continue;
      out[row.campId] = prepChecklist(record(row), listing(row), today, rolloutPreview(rollout, who, scope))!;
    }
    return out;
  } catch (err) {
    console.error('[registration-prep] read failed', err instanceof Error ? err.message : err);
    return {};
  }
}

export type PrepLogEntry = { action: string; revision: number; changedBy: string; changedAt: string };
export type StaffPrep = PrepRecord & { state: PrepState; log: PrepLogEntry[] };

/** Every checklist on one camp, newest season first, with why each is or is not shown. */
export async function getStaffPrep(campId: string, today = denverDate()): Promise<StaffPrep[]> {
  const pool = getPool();
  const { rows } = await pool.query<Row>(
    `SELECT ${RECORD}, ${LISTING} FROM "RegistrationPrep" p JOIN "Camp" c ON c.id=p.camp
     WHERE p.camp=$1 ORDER BY p.season DESC`,
    [campId],
  );
  if (!rows.length) return [];
  const { rows: log } = await pool.query<PrepLogEntry & { prep: string; changedAt: Date }>(
    `SELECT prep, action, revision, "changedBy", "changedAt" FROM (
       SELECT l.*, row_number() OVER (PARTITION BY prep ORDER BY "changedAt" DESC, id DESC) AS n
       FROM "RegistrationPrepLog" l WHERE prep = ANY($1::text[])) recent
     WHERE n <= 5 ORDER BY "changedAt" DESC, id DESC`,
    [rows.map((row) => row.id)],
  );
  return rows.map((row) => ({
    ...record(row),
    state: prepState(row, listing(row), today),
    log: log.filter((entry) => entry.prep === row.id).map(({ action, revision, changedBy, changedAt }) => ({
      action, revision, changedBy, changedAt: new Date(changedAt).toISOString(),
    })),
  }));
}

/** The seasons staff may write for this camp: last, current and next. Null for an unknown camp. */
export async function prepSeasons(campId: string): Promise<number[] | null> {
  const program = (await getPool().query<Pick<Camp, 'campType' | 'campTypes'>>(
    'SELECT "campType", "campTypes" FROM "Camp" WHERE id=$1', [campId])).rows[0];
  return program ? registrationSeasonChoices({ campType: program.campType, campTypes: program.campTypes ?? [] }).map((c) => c.season) : null;
}

type Action = 'DRAFT' | 'PUBLISH' | 'RECHECK' | 'WITHDRAW';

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

async function liveCamp(client: PoolClient, campId: string) {
  const camp = (await client.query<{ websiteUrl: string | null; communitySlug: string }>(
    `SELECT "websiteUrl", "communitySlug" FROM "Camp" WHERE id=$1 AND "archivedAt" IS NULL FOR SHARE`, [campId],
  )).rows[0];
  if (!camp) throw new PrepConflict('Restore the camp before changing its registration prep.');
  return camp;
}

async function locked(client: PoolClient, campId: string, id: unknown, version: unknown) {
  if (typeof id !== 'string' || !Number.isInteger(version)) throw new PrepInvalid('Choose a checklist to change.');
  const row = (await client.query<Row>(
    `SELECT ${RECORD}, ${LISTING} FROM "RegistrationPrep" p JOIN "Camp" c ON c.id=p.camp
     WHERE p.id=$1 AND p.camp=$2 FOR UPDATE OF p`, [id, campId],
  )).rows[0];
  if (!row || row.version !== version) throw new PrepConflict('This checklist changed since you opened it. Reload and try again.');
  return record(row);
}

async function log(client: PoolClient, saved: PrepRecord, action: Action, by: string) {
  const { id, season, status, steps, sourceUrl, revision, reviewedOn, expiresOn, listingWebsite, listingCommunity } = saved;
  await client.query(
    `INSERT INTO "RegistrationPrepLog"(prep, action, revision, snapshot, "changedBy") VALUES ($1,$2,$3,$4,$5)`,
    [id, action, revision, JSON.stringify({ season, status, steps, sourceUrl, reviewedOn, expiresOn, listingWebsite, listingCommunity }), by],
  );
}

const RETURNING = `RETURNING id, camp AS "campId", season, status, steps, "sourceUrl", revision, "revisedAt",
  "reviewedOn"::text AS "reviewedOn", "expiresOn"::text AS "expiresOn", "reviewedBy", "listingWebsite", "listingCommunity", version`;

/**
 * Save staff's checklist, as a draft or published. Publishing records that
 * staff checked every step against the provider's page on the review date.
 * A published checklist cannot go back to a draft: publish the change or
 * withdraw it.
 */
export async function savePrep(
  campId: string,
  input: PrepInput,
  opts: { publish: boolean; checked?: boolean; id?: unknown; version?: unknown; by: string },
): Promise<PrepRecord> {
  if (opts.publish && opts.checked !== true) throw new PrepInvalid('Confirm you checked each step on the provider’s page.');
  return inTransaction(async (client) => {
    const camp = await liveCamp(client, campId);
    const status = opts.publish ? 'PUBLISHED' : 'DRAFT';
    let saved: PrepRecord;
    if (opts.id === undefined) {
      const inserted = await client.query<Row>(
        `INSERT INTO "RegistrationPrep"(id, camp, season, status, steps, "sourceUrl", "reviewedOn", "expiresOn",
           "reviewedBy", "listingWebsite", "listingCommunity")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (camp, season) DO NOTHING ${RETURNING}`,
        [randomUUID(), campId, input.season, status, JSON.stringify(input.steps), input.sourceUrl, input.reviewedOn,
          input.expiresOn, opts.by, camp.websiteUrl, camp.communitySlug],
      );
      if (!inserted.rows[0]) throw new PrepConflict('This season already has a checklist. Edit that one instead.');
      saved = record(inserted.rows[0]);
    } else {
      const old = await locked(client, campId, opts.id, opts.version);
      if (old.season !== input.season) throw new PrepInvalid('A checklist keeps its season. Start a new one for another season.');
      if (old.status === 'PUBLISHED' && !opts.publish) throw new PrepInvalid('Publish the change, or withdraw the checklist.');
      // Families never saw a draft, so its edits stay one revision.
      const revise = old.status !== 'DRAFT' && stepsChanged(old.steps, input.steps);
      const updated = await client.query<Row>(
        `UPDATE "RegistrationPrep" SET status=$2, steps=$3, "sourceUrl"=$4, "reviewedOn"=$5, "expiresOn"=$6,
           "reviewedBy"=$7, "listingWebsite"=$8, "listingCommunity"=$9, revision=revision+$10::int,
           "revisedAt"=CASE WHEN $10::int > 0 THEN now() ELSE "revisedAt" END,
           version=version+1, "updatedAt"=now()
         WHERE id=$1 ${RETURNING}`,
        [old.id, status, JSON.stringify(input.steps), input.sourceUrl, input.reviewedOn, input.expiresOn, opts.by,
          camp.websiteUrl, camp.communitySlug, revise ? 1 : 0],
      );
      saved = record(updated.rows[0]);
    }
    await log(client, saved, opts.publish ? 'PUBLISH' : 'DRAFT', opts.by);
    return saved;
  });
}

/** Staff checked the published steps again and nothing changed: same revision, so families keep their marks. */
export async function recheckPrep(
  campId: string,
  dates: { reviewedOn: string; expiresOn: string },
  opts: { id: unknown; version: unknown; checked?: boolean; by: string },
): Promise<PrepRecord> {
  if (opts.checked !== true) throw new PrepInvalid('Confirm you checked each step on the provider’s page.');
  return inTransaction(async (client) => {
    const camp = await liveCamp(client, campId);
    const old = await locked(client, campId, opts.id, opts.version);
    if (old.status !== 'PUBLISHED') throw new PrepInvalid('Only a published checklist can be rechecked.');
    const updated = await client.query<Row>(
      `UPDATE "RegistrationPrep" SET "reviewedOn"=$2, "expiresOn"=$3, "reviewedBy"=$4, "listingWebsite"=$5,
         "listingCommunity"=$6, version=version+1, "updatedAt"=now() WHERE id=$1 ${RETURNING}`,
      [old.id, dates.reviewedOn, dates.expiresOn, opts.by, camp.websiteUrl, camp.communitySlug],
    );
    const saved = record(updated.rows[0]);
    await log(client, saved, 'RECHECK', opts.by);
    return saved;
  });
}

export async function withdrawPrep(campId: string, opts: { id: unknown; version: unknown; by: string }): Promise<PrepRecord> {
  return inTransaction(async (client) => {
    const old = await locked(client, campId, opts.id, opts.version);
    if (old.status !== 'PUBLISHED') throw new PrepInvalid('This checklist is not published.');
    const updated = await client.query<Row>(
      `UPDATE "RegistrationPrep" SET status='WITHDRAWN', version=version+1, "updatedAt"=now() WHERE id=$1 ${RETURNING}`,
      [old.id],
    );
    const saved = record(updated.rows[0]);
    await log(client, saved, 'WITHDRAW', opts.by);
    return saved;
  });
}
