import { NO_REVIEW_WORK_SQL } from './crawl-queue';
import { CAMP_SCALAR_FIELDS } from './proposal-fields';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { lockCampClaims } from './unreviewed-change';

// Alias p is the pending proposal and c is its current camp. Only compare
// primitive values in known columns, exactly as stored. A related edit,
// repeated extraction, missing quote or elapsed time cannot resolve a field.
export const SAME_VALUE_SQL = `(
  f.key = ANY(ARRAY[${CAMP_SCALAR_FIELDS.map((k) => "'" + k + "'").join(',')}])
  AND jsonb_typeof(f.value->'new') IN ('string','boolean','number')
  AND to_jsonb(c)->f.key = f.value->'new'
)`;
export const UNSTARTED_REVIEW_SQL = `EXISTS (
  SELECT FROM "CampChangeProposal" proposal WHERE proposal.id=p.id AND ${NO_REVIEW_WORK_SQL}
  AND NOT EXISTS (SELECT FROM "SurveyReviewSession" s WHERE s."proposalId"=proposal.id)
)`;

// The same conditions select candidates and decide under lock. Never drop
// intake work on drafts, partially reviewed proposals, or an unknown field.
const redundant = `
  FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
  WHERE p.status='PENDING' AND ${PUBLIC_CAMP_SQL}
    AND p."crawlRunId" IS NOT NULL AND p."sourceUrl"=c."websiteUrl"
    AND ${UNSTARTED_REVIEW_SQL}
    AND NOT EXISTS (SELECT FROM "CampChangeProposal" other
      WHERE other."campId"=p."campId" AND other.id<>p.id AND other.status='PENDING')
    AND jsonb_typeof(p."proposedChanges")='object' AND p."proposedChanges"<>'{}'::jsonb
    AND NOT EXISTS (SELECT FROM jsonb_each(p."proposedChanges") f WHERE ${SAME_VALUE_SQL} IS NOT TRUE)`;

export async function resolveRedundantReviews(limit: number, dry: boolean) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) throw new Error('Invalid review limit');
  const pool = getPool();
  const { rows } = await pool.query<{ id: string; campId: string }>(
    `SELECT p.id,p."campId" ${redundant} ORDER BY p."createdAt",p.id LIMIT $1`,
    [limit],
  );
  let skipped = 0;
  if (!dry)
    for (const { id, campId } of rows) {
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        await lockCampClaims(db, campId);
        await db.query('SELECT id FROM "Camp" WHERE id=$1 FOR UPDATE', [campId]);
        await db.query('SELECT id FROM "CampChangeProposal" WHERE id=$1 AND "campId"=$2 FOR UPDATE', [
          id,
          campId,
        ]);
        // Refresh the statement snapshot after acquiring locks. A survey
        // session or feedback may have committed while the worker waited.
        const result = await db.query(
          `UPDATE "CampChangeProposal" SET status='SKIPPED',
        "reviewedAt"=clock_timestamp(), "reviewerNotes"='[Automatic check] All proposed values already matched the listing. No fields applied.'
        WHERE id=$1 AND id IN (SELECT p.id ${redundant} AND p.id=$1 AND p."campId"=$2)`,
          [id, campId],
        );
        await db.query('COMMIT');
        skipped += result.rowCount ?? 0;
      } catch (err) {
        await db.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        db.release();
      }
    }
  return { dry, eligible: rows.length, skipped };
}
