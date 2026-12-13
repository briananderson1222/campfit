import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL, NAMED_CAMP_SQL } from '@/lib/public-camp';
import type { PoolClient } from 'pg';

// Basic URL hygiene only. Traverse remains responsible for public egress.
export const WEBSITE_SQL = `COALESCE(c."websiteUrl" ~* '^https?://[[:alnum:]-]+([.][[:alnum:]-]+)+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$', false)`;
export const CRAWLABLE_SQL = `${ACTIVE_CAMP_SQL} AND ${WEBSITE_SQL}`;
export const PENDING_SQL = `EXISTS (SELECT 1 FROM "CampChangeProposal" proposal
  WHERE proposal."campId" = c.id AND proposal.status = 'PENDING')`;
export const NO_REVIEW_WORK_SQL = `proposal.status = 'PENDING'
  AND proposal."reviewedAt" IS NULL AND proposal."reviewedBy" IS NULL
  AND COALESCE(proposal."reviewerNotes", '') = '' AND cardinality(proposal."appliedFields") = 0
  AND NOT EXISTS (SELECT 1 FROM "SurveyReviewEvent" e WHERE e."proposalId" = proposal.id)`;
export const UNTOUCHED_REVIEW_SQL = `${NO_REVIEW_WORK_SQL}
  AND proposal."createdAt" < now() - interval '30 days'
  AND NOT EXISTS (SELECT 1 FROM "SurveyReviewSession" s WHERE s."proposalId" = proposal.id)`;
export const STALE_REVIEW_SQL = `EXISTS (SELECT 1 FROM "CampChangeProposal" proposal
  WHERE proposal."campId" = c.id AND ${UNTOUCHED_REVIEW_SQL})
  AND COALESCE(c."lastCrawlAttemptAt", '-infinity') < now() - interval '24 hours'`;
export const DUE_SQL = `${NAMED_CAMP_SQL} AND (COALESCE(c."lastCrawlAttemptAt", c."lastCrawledAt", '-infinity') <= now() - interval '24 hours'
  OR EXISTS (SELECT 1 FROM "CampChangeLog" fix WHERE fix."campId" = c.id
    AND fix."fieldName" = 'websiteUrl' AND fix."changedAt" > COALESCE(c."lastCrawlAttemptAt", c."lastCrawledAt")))
  AND NOT ${PENDING_SQL}`;

// The same gaps drive staff counts, manual previews and scheduled ranking.
// A free camp has a price row. Archived or finished dates cannot be booked.
export const MISSING_FIELDS_SQL = `array_remove(ARRAY[
  CASE WHEN NULLIF(trim(c.description), '') IS NULL THEN 'description' END,
  CASE WHEN NULLIF(trim(c.neighborhood), '') IS NULL THEN 'neighborhood' END,
  CASE WHEN c."registrationStatus" = 'UNKNOWN' THEN 'registration' END,
  CASE WHEN NOT EXISTS (SELECT 1 FROM "CampSchedule" s WHERE s."campId" = c.id
    AND s."archivedAt" IS NULL AND COALESCE(s."endDate",s."startDate") >= CURRENT_DATE) THEN 'upcoming dates' END,
  CASE WHEN NOT EXISTS (SELECT 1 FROM "CampPricing" price WHERE price."campId" = c.id)
    THEN 'price' END
], NULL)`;

// All three consumers use the same outstanding schedule test with proposal alias p.
export const UPCOMING_CHANGE_SQL = `NOT 'schedules' = ANY(COALESCE(p."appliedFields", '{}'))
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p."proposedChanges"#>'{schedules,new}') = 'array'
      THEN p."proposedChanges"#>'{schedules,new}' ELSE '[]'::jsonb END) session
      WHERE substring(COALESCE(session->>'endDate', session->>'startDate'), 1, 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND substring(COALESCE(session->>'endDate', session->>'startDate'), 1, 10) >= to_char(current_date, 'YYYY-MM-DD'))`;

export interface QueueSummary {
  active: number;
  needsName: number;
  needsUrl: number;
  pending: number;
  ready: number;
  neverCompleted: number;
  failed: number;
  recent: number;
  upcoming: number;
  upcomingReviews: number;
}

export async function getQueueSummary(communities?: string[], db: Pick<PoolClient, 'query'> = getPool()) {
  const { rows } = await db.query<QueueSummary>(`
    SELECT count(*)::int AS active,
      count(*) FILTER (WHERE NOT ${NAMED_CAMP_SQL})::int AS "needsName",
      count(*) FILTER (WHERE NOT ${WEBSITE_SQL})::int AS "needsUrl",
      count(*) FILTER (WHERE ${PENDING_SQL})::int AS pending,
      count(*) FILTER (WHERE ${WEBSITE_SQL} AND ${DUE_SQL})::int AS ready,
      count(*) FILTER (WHERE c."lastCrawledAt" IS NULL)::int AS "neverCompleted",
      count(*) FILTER (WHERE c."lastCrawlAttemptAt" > COALESCE(c."lastCrawledAt", '-infinity'))::int AS failed,
      count(*) FILTER (WHERE c."lastCrawledAt" >= now() - interval '30 days')::int AS recent,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "CampChangeProposal" p
        WHERE p."campId" = c.id AND p.status = 'PENDING' AND ${UPCOMING_CHANGE_SQL}))::int AS "upcomingReviews",
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "CampSchedule" s WHERE s."campId" = c.id
        AND s."archivedAt" IS NULL AND COALESCE(s."endDate", s."startDate") >= CURRENT_DATE))::int AS upcoming
    FROM "Camp" c WHERE ${ACTIVE_CAMP_SQL}
      AND ($1::text[] IS NULL OR c."communitySlug" = ANY($1::text[]))`, [communities ?? null]);
  return rows[0];
}
