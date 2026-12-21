/**
 * Parent feedback storage (migration 073, rules in lib/parent-feedback.ts).
 * Only aggregates leave the database for other accounts: the summary query
 * returns counts, never rows.
 */
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { civilToday } from './registration-events';
import { communityTimeZone } from './communities';
import { CAMPFIT_TIME_ZONE } from './date-format';
import { PUBLIC_CAMP_SQL } from './public-camp';
import { upsertSaveUser } from './save-repository';
import {
  FEEDBACK_MIN_ACCOUNTS, FEEDBACK_TAGS, feedbackYears, orderTags,
  type FeedbackAnswer, type FeedbackInput, type FeedbackResponse, type FeedbackState,
  type FeedbackSummary, type FeedbackTag,
} from './parent-feedback';

type Db = Pick<PoolClient, 'query'>;
export type FeedbackCamp = { id: string; communitySlug: string | null };

const missingTable = (error: unknown) => (error as { code?: string }).code === '42P01';
const VISIBLE_SQL = `c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL}`;

/** A public, active, unmerged listing by its own slug. */
export async function findFeedbackCamp(slug: string, db: Db = getPool()): Promise<FeedbackCamp | null> {
  const { rows } = await db.query<FeedbackCamp>(
    `SELECT c.id, c."communitySlug" FROM "Camp" c WHERE c.slug = $1 AND ${VISIBLE_SQL} LIMIT 1`, [slug]);
  return rows[0] ?? null;
}

export const campFeedbackYears = (camp: FeedbackCamp, now: Date = new Date()) =>
  feedbackYears(communityTimeZone(camp.communitySlug) ?? CAMPFIT_TIME_ZONE, now);

async function mine(db: Db, userId: string, campId: string): Promise<FeedbackResponse[]> {
  const { rows } = await db.query<{ year: number; answer: FeedbackAnswer; tags: FeedbackTag[] }>(
    `SELECT year::int, answer, tags FROM "ParentFeedback"
     WHERE "userId" = $1 AND "campId" = $2 ORDER BY year DESC`,
    [userId, campId]);
  return rows.map((r) => ({ year: r.year, answer: r.answer, tags: orderTags(r.tags) }));
}

/** Each account's newest attended year counts once. Null below the threshold. */
async function summary(db: Db, campId: string, years: number[]): Promise<FeedbackSummary | null> {
  const { rows: [r] } = await db.query<Record<string, number>>(
    `WITH latest AS (
       SELECT DISTINCT ON ("userId") answer, tags FROM "ParentFeedback"
       WHERE "campId" = $1 AND year = ANY($2::int[])
       ORDER BY "userId", year DESC, "updatedAt" DESC
     )
     SELECT count(*)::int AS count, count(*) FILTER (WHERE answer = 'yes')::int AS yes,
       ${FEEDBACK_TAGS.map((t) => `count(*) FILTER (WHERE '${t}' = ANY(tags))::int AS "${t}"`).join(', ')}
     FROM latest`,
    [campId, years]);
  if (!r || r.count < FEEDBACK_MIN_ACCOUNTS) return null;
  return {
    count: r.count,
    yesPercent: Math.round((100 * r.yes) / r.count),
    tags: FEEDBACK_TAGS.filter((t) => r[t] >= FEEDBACK_MIN_ACCOUNTS),
  };
}

/** Public summary plus, when signed in, this account's own answers. */
export async function feedbackState(
  camp: FeedbackCamp, userId: string | null, now: Date = new Date(), db: Db = getPool(),
): Promise<FeedbackState> {
  const years = campFeedbackYears(camp, now);
  try {
    return {
      signedIn: !!userId,
      years,
      mine: userId ? await mine(db, userId, camp.id) : [],
      summary: await summary(db, camp.id, years),
    };
  } catch (error) {
    if (missingTable(error)) return { signedIn: !!userId, years, mine: [], summary: null };
    throw error;
  }
}

export type WriteResult = 'saved' | 'gone' | 'unavailable';

/** Create or replace this account's answer for one year. Rechecks the listing in the write. */
export async function saveFeedback(
  user: { id: string; email: string }, campId: string, input: FeedbackInput,
): Promise<WriteResult> {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    await upsertSaveUser({ ...user, name: '' }, db);
    const { rowCount } = await db.query(
      `INSERT INTO "ParentFeedback" AS f ("userId", "campId", year, answer, tags)
       SELECT $1, c.id, $3, $4, $5 FROM "Camp" c WHERE c.id = $2 AND ${VISIBLE_SQL}
       ON CONFLICT ("userId", "campId", year) DO UPDATE SET
         answer = EXCLUDED.answer, tags = EXCLUDED.tags, "attestedAt" = now(), "updatedAt" = now()`,
      [user.id, campId, input.year, input.answer, input.tags]);
    await db.query(rowCount === 1 ? 'COMMIT' : 'ROLLBACK');
    return rowCount === 1 ? 'saved' : 'gone';
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    if (missingTable(error)) return 'unavailable';
    throw error;
  } finally {
    db.release();
  }
}

/** Remove this account's answer for one year. Deleting nothing is not an error. */
export async function deleteFeedback(userId: string, campId: string, year: number): Promise<Exclude<WriteResult, 'gone'>> {
  try {
    await getPool().query(
      `DELETE FROM "ParentFeedback" WHERE "userId" = $1 AND "campId" = $2 AND year = $3`, [userId, campId, year]);
    return 'saved';
  } catch (error) {
    if (missingTable(error)) return 'unavailable';
    throw error;
  }
}


/** Read selected sessions directly because public schedules omit completed weeks.
 * A selection is a reason to ask, never proof of attendance. */
export async function feedbackInvites(userId: string, now = new Date(), db: Db = getPool()): Promise<string[]> {
  try {
    const { rows } = await db.query<FeedbackCamp & { ended: string }>(
      `SELECT DISTINCT c.id, c."communitySlug", s."endDate"::text AS ended
       FROM "SavedCamp" sc JOIN "Camp" c ON c.id = sc."campId"
       JOIN "SavedSession" ss ON ss.save = sc.id
       JOIN "CampSchedule" s ON s.id = ss.session AND s."campId" = c.id
       WHERE sc."userId" = $1 AND ${VISIBLE_SQL} AND s."archivedAt" IS NULL
         AND s."endDate" >= s."startDate"
         AND NOT EXISTS (SELECT 1 FROM "ParentFeedback" f WHERE f."userId" = sc."userId"
           AND f."campId" = c.id AND f.year = EXTRACT(YEAR FROM s."endDate"))`, [userId]);
    const invites = new Set<string>();
    for (const row of rows) {
      const today = civilToday(communityTimeZone(row.communitySlug) ?? CAMPFIT_TIME_ZONE, now);
      if (row.ended < today && Number(row.ended.slice(0, 4)) >= Number(today.slice(0, 4)) - 1) invites.add(row.id);
    }
    return [...invites];
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}
