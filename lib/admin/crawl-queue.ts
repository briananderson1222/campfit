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
  AND NOT EXISTS (SELECT FROM "CampReport" feedback WHERE feedback."providerProposal"=proposal.id AND feedback.status='PENDING')
  AND COALESCE(cardinality(proposal."feedbackTags"), 0) = 0
  AND COALESCE(proposal."reviewerNotes", '') = '' AND cardinality(proposal."appliedFields") = 0
  AND NOT EXISTS (SELECT 1 FROM "SurveyReviewEvent" e WHERE e."proposalId" = proposal.id)`;
export const UNTOUCHED_REVIEW_SQL = `${NO_REVIEW_WORK_SQL}
  AND proposal."createdAt" < now() - interval '30 days'
  AND NOT EXISTS (SELECT 1 FROM "SurveyReviewSession" s WHERE s."proposalId" = proposal.id)`;
export const STALE_REVIEW_SQL = `EXISTS (SELECT 1 FROM "CampChangeProposal" proposal
  WHERE proposal."campId" = c.id AND proposal."sourceUrl" = c."websiteUrl" AND ${UNTOUCHED_REVIEW_SQL})
  AND COALESCE(c."lastCrawlAttemptAt", '-infinity') < now() - interval '24 hours'`;
// First refresh after registration opens. Unstated times use noon for queue
// scheduling only. A pre-opening attempt cannot suppress the entire launch day.
const clock = `upper(trim(c."registrationOpenTime"))`;
export const OPENING_INSTANT_SQL = `((c."registrationOpenDate" + CASE
    WHEN ${clock} = 'MIDNIGHT' THEN time '00:00'
    WHEN ${clock} ~ '^(0?[1-9]|1[0-2])(:[0-5][0-9])?[[:space:]]*[AP][.]?[[:space:]]?M[.]?$'
      THEN make_time(
        substring(${clock} from '^[0-9]+')::int % 12 + CASE WHEN position('P' in ${clock}) > 0 THEN 12 ELSE 0 END,
        COALESCE(substring(${clock} from ':([0-9]+)')::int, 0), 0)
    WHEN ${clock} ~ '^(0[0-9]|1[3-9]|2[0-3]):[0-5][0-9]$' THEN ${clock}::time
    ELSE time '12:00' END) AT TIME ZONE 'America/Denver')`;
export const OPENING_DUE_SQL = `(c."directoryStatus"='PUBLISHED' AND c."registrationOpenDate" IS NOT NULL
  AND c."registrationStatus" IN ('COMING_SOON','UNKNOWN','OPEN')
  AND ${OPENING_INSTANT_SQL} BETWEEN now()-interval '36 hours' AND now()
  AND greatest(c."lastCrawlAttemptAt",c."lastCrawledAt",'-infinity') < ${OPENING_INSTANT_SQL}
  AND greatest(c."lastCrawlAttemptAt",c."lastCrawledAt",'-infinity') < now()-interval '2 hours')`;
// The saved status and dates describe a season that is over. See migration 043.
// A coming opening or closing date is still in force whatever its tag says.
// Keep in step with registrationEnded in lib/public-availability.ts.
const today = `(now() AT TIME ZONE 'America/Denver')::date`;
export const REGISTRATION_ENDED_SQL = `(c."registrationSeason" < registration_season(${today}, c."campTypes", c."campType"::text)
  AND coalesce(c."registrationOpenDate" >= ${today}, false) IS FALSE
  AND coalesce(c."registrationCloseDate" >= ${today}, false) IS FALSE)`;
export const SOURCE_CHANGED_SQL = `EXISTS (SELECT 1 FROM "CampChangeLog" fix WHERE fix."campId" = c.id
    AND fix."fieldName" IN ('websiteUrl','programHeading','morePages') AND fix."changedAt" > COALESCE(c."lastCrawlAttemptAt", c."lastCrawledAt"))`;
// Statuses a camp's own page can state. Keep in step with
// CONFIRMABLE_REGISTRATION in lib/admin/registration-confirm.ts.
const CONFIRMABLE_REGISTRATION_SQL = `('OPEN','FULL','WAITLIST','CLOSED','COMING_SOON')`;
// A crawl read a new registration status, and it waits in a review nobody has
// started. An open review normally stops scheduled reads, but registration
// can close or fill any day, so the page is read once more, a day later. If
// that read shows the same status, it is applied
// (lib/admin/registration-confirm.ts). Only once: an attempt more than an
// hour after the review was made means the second read already happened.
export const REGISTRATION_TO_CONFIRM_SQL = `EXISTS (SELECT 1 FROM "CampChangeProposal" proposal
  WHERE proposal."campId" = c.id AND ${NO_REVIEW_WORK_SQL}
    AND proposal."crawlRunId" IS NOT NULL AND proposal."sourceUrl" = c."websiteUrl"
    AND proposal."proposedChanges"->'registrationStatus'->>'new' IN ${CONFIRMABLE_REGISTRATION_SQL}
    AND proposal."proposedChanges"->'registrationStatus'->>'new' IS DISTINCT FROM c."registrationStatus"::text
    AND COALESCE(c."lastCrawlAttemptAt", '-infinity') < proposal."createdAt" + interval '1 hour')`;
export const DUE_SQL = `${NAMED_CAMP_SQL} AND (COALESCE(c."lastCrawlAttemptAt", c."lastCrawledAt", '-infinity') <= now() - interval '24 hours'
  OR ${OPENING_DUE_SQL}
  OR ${SOURCE_CHANGED_SQL})
  AND (NOT ${PENDING_SQL} OR ${REGISTRATION_TO_CONFIRM_SQL})`;

// The same gaps drive staff counts, manual previews and scheduled ranking.
// A free camp has a price row. Archived or finished dates cannot be booked.
export const MISSING_FIELDS_SQL = `array_remove(ARRAY[
  CASE WHEN NULLIF(trim(c.description), '') IS NULL THEN 'description' END,
  CASE WHEN NULLIF(trim(c.neighborhood), '') IS NULL THEN 'neighborhood' END,
  CASE WHEN c."registrationStatus" = 'UNKNOWN' OR coalesce(${REGISTRATION_ENDED_SQL}, false) THEN 'registration' END,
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

// Older runs wrote protected reviews to errorLog. New runs keep them in
// campLog without moving lastCrawledAt. Rank both together so an earlier
// failure cannot prompt a retry after a newer crawl protected a review.
export const RECENT_CRAWL_ISSUES_SQL = `
  SELECT DISTINCT ON (camp_id) *,
    count(*) FILTER (WHERE NOT preserved) OVER (PARTITION BY camp_id) AS failure_count
  FROM (
    SELECT r.id AS run_id, r."startedAt", e->>'campId' AS camp_id, e->>'url' AS url,
      COALESCE(e->>'error','') AS error, COALESCE(e->>'error','') ILIKE 'review-preserved:%' AS preserved
    FROM "CrawlRun" r CROSS JOIN LATERAL jsonb_array_elements(r."errorLog") e
    WHERE r."startedAt" >= now() - interval '45 days'
    UNION ALL
    SELECT r.id, r."startedAt", e->>'campId', e->>'url', 'review-preserved:', true
    FROM "CrawlRun" r CROSS JOIN LATERAL jsonb_array_elements(r."campLog") e
    WHERE r."startedAt" >= now() - interval '45 days'
      AND r."campLog" @> '[{"status":"review_preserved"}]' AND e->>'status' = 'review_preserved'
  ) issues
  ORDER BY camp_id, "startedAt" DESC, preserved, run_id DESC`;

export const OPEN_CRAWL_ISSUE_SQL = `issue.camp_id = c.id
  AND issue."startedAt" > COALESCE(c."lastCrawledAt", '-infinity')`;

// An extraction error alone cannot distinguish a prior season from a
// missing program. Read only the controlled heading year on this exact run.
export const PRIOR_HEADING_SQL = `(SELECT substring(entry->>'calendarWarning' from '^The page heading is for (20[0-9]{2})[.] ')
  FROM "CrawlRun" run CROSS JOIN LATERAL jsonb_array_elements(run."campLog") entry
  WHERE run.id=issue.run_id AND entry->>'campId'=c.id AND entry->>'status'='error'
    AND entry->>'url'=issue.url AND issue.url=c."websiteUrl" AND entry->>'error'=issue.error
  LIMIT 1)`;

export interface QueueSummary {
  active: number;
  needsName: number;
  needsUrl: number;
  pending: number;
  ready: number;
  neverCompleted: number;
  failed: number;
  preserved: number;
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
      count(*) FILTER (WHERE NOT issue.preserved)::int AS failed,
      count(*) FILTER (WHERE issue.preserved)::int AS preserved,
      count(*) FILTER (WHERE c."lastCrawledAt" >= now() - interval '30 days')::int AS recent,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "CampChangeProposal" p
        WHERE p."campId" = c.id AND p.status = 'PENDING' AND ${UPCOMING_CHANGE_SQL}))::int AS "upcomingReviews",
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "CampSchedule" s WHERE s."campId" = c.id
        AND s."archivedAt" IS NULL AND COALESCE(s."endDate", s."startDate") >= CURRENT_DATE))::int AS upcoming
    FROM "Camp" c LEFT JOIN (${RECENT_CRAWL_ISSUES_SQL}) issue ON ${OPEN_CRAWL_ISSUE_SQL}
    WHERE ${ACTIVE_CAMP_SQL}
      AND ($1::text[] IS NULL OR c."communitySlug" = ANY($1::text[]))`, [communities ?? null]);
  return rows[0];
}
