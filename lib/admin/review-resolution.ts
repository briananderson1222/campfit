import { PAST_REGISTRATION_SQL } from './review-conflicts';
import { NO_REVIEW_WORK_SQL } from './crawl-queue';
import { CAMP_SCALAR_FIELDS } from './proposal-fields';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { lockCampClaims } from './unreviewed-change';
import {
  RETIREMENT_MIN_AGE_MS,
  retirementConditionsSql,
  retirementEvidenceSql,
  retirementNote,
  retirementVerdict,
  type RetirementEvidenceRow,
} from './proposal-retirement';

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

// Share the same next step between staff and the aggregate worker report.
// This classification never grants permission to apply or skip a proposal.
export const OLDER_FOLLOW_UP_SQL = `CASE
          WHEN NOT (${UNSTARTED_REVIEW_SQL}) THEN 'resumeReview'
          WHEN NOT (${PUBLIC_CAMP_SQL}) THEN 'intake'
          WHEN p."sourceUrl" IS DISTINCT FROM c."websiteUrl" THEN
            CASE WHEN EXISTS (SELECT FROM "CampChangeLog" edit
              WHERE edit."campId"=c.id AND edit."changedAt">p."createdAt" AND edit."fieldName"='websiteUrl'
              AND edit."oldValue"=to_jsonb(p."sourceUrl")::text AND edit."newValue"=to_jsonb(c."websiteUrl")::text)
            THEN 'sourceReplaced' ELSE 'sourceChanged' END
          WHEN p."crawlRunId" IS NULL THEN 'notCrawled'
          WHEN ${PAST_REGISTRATION_SQL} THEN 'pastRegistration'
          ELSE 'sameSource' END`;
export const olderInstructions = {
  resumeReview: 'Resume the saved review',
  intake: 'Check the listing before publication',
  notCrawled: 'Compare the suggestion with the provider',
  sourceReplaced: 'Check the replacement page',
  sourceChanged: 'Compare the original and current links',
  pastRegistration: 'Check the registration season and review the other fields separately',
  sameSource: 'Check the provider or recrawl for fresh evidence',
};

// The same conditions select candidates and decide under lock. Never drop
// intake work on drafts, partially reviewed proposals, or an unknown field.
const candidate = `
  FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
  WHERE p.status='PENDING' AND ${PUBLIC_CAMP_SQL}
    AND p."crawlRunId" IS NOT NULL AND p."sourceUrl"=c."websiteUrl"
    AND ${UNSTARTED_REVIEW_SQL}
    AND NOT EXISTS (SELECT FROM "CampChangeProposal" other
      WHERE other."campId"=p."campId" AND other.id<>p.id AND other.status='PENDING')
    AND jsonb_typeof(p."proposedChanges")='object' AND p."proposedChanges"<>'{}'::jsonb`;
const redundant = `${candidate}
    AND NOT EXISTS (SELECT FROM jsonb_each(p."proposedChanges") f WHERE ${SAME_VALUE_SQL} IS NOT TRUE)`;
// Same candidates, but at least one field was decided later by staff and the
// rest already match (proposal-retirement.ts). $1 is the minimum age.
const retirable = `${candidate}${retirementConditionsSql(SAME_VALUE_SQL, '$1')}`;
const evidence = retirementEvidenceSql(SAME_VALUE_SQL, UNSTARTED_REVIEW_SQL);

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
  // Retirement shares the batch. Exact matches go first.
  const retirement = await retireObsoleteReviews(limit - rows.length, dry);
  return { dry, eligible: rows.length, skipped, ...retirement };
}

type EvidenceRow = RetirementEvidenceRow & { id: string; campId: string };

/** Close proposals whose every field already matches or was decided later by
 * staff. Both the SQL conditions and `proposalRetirement` must agree, before
 * and again under the camp's locks. Nothing is applied. */
async function retireObsoleteReviews(limit: number, dry: boolean) {
  if (limit < 1) return { retirable: 0, retired: 0 };
  const pool = getPool();
  const { rows } = await pool.query<EvidenceRow>(
    `SELECT ${evidence} ${retirable} ORDER BY p."createdAt",p.id LIMIT $2`,
    [RETIREMENT_MIN_AGE_MS, limit],
  );
  const eligible = rows.filter((row) => retirementVerdict(row).eligible);
  let retired = 0;
  if (!dry)
    for (const { id, campId } of eligible) {
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        // The lock order in unreviewed-change.ts, as createProposal takes it.
        await lockCampClaims(db, campId);
        await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`camp-proposal:${campId}`]);
        await db.query('SELECT id FROM "Camp" WHERE id=$1 FOR UPDATE', [campId]);
        await db.query('SELECT id FROM "CampChangeProposal" WHERE id=$1 AND "campId"=$2 FOR UPDATE', [
          id,
          campId,
        ]);
        // Read the evidence again in a statement that starts after the locks.
        const fresh = await db.query<EvidenceRow>(
          `SELECT ${evidence} ${retirable} AND p.id=$2 AND p."campId"=$3`,
          [RETIREMENT_MIN_AGE_MS, id, campId],
        );
        const verdict = fresh.rows[0] && retirementVerdict(fresh.rows[0]);
        const result = verdict?.eligible
          ? await db.query(
              `UPDATE "CampChangeProposal" SET status='SKIPPED', "reviewedAt"=clock_timestamp(), "reviewerNotes"=$4
              WHERE id=$2 AND status='PENDING' AND id IN (SELECT p.id ${retirable} AND p.id=$2 AND p."campId"=$3)`,
              [RETIREMENT_MIN_AGE_MS, id, campId, retirementNote(verdict)],
            )
          : null;
        await db.query('COMMIT');
        retired += result?.rowCount ?? 0;
      } catch (err) {
        await db.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        db.release();
      }
    }
  return { retirable: eligible.length, retired };
}
