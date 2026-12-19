/**
 * recrawl-freshness.ts — the one place a crawl writes its own state onto a Camp.
 *
 * Three columns, none of them a verification:
 *  - `lastCrawlAttemptAt`: a crawl tried this camp, whatever happened. The
 *    scheduler orders by it, so a camp that keeps failing rotates to the back
 *    instead of being reselected forever.
 *  - `lastCrawledAt`: a crawl of this camp completed (it produced a proposal,
 *    found no changes, or found the page unchanged). Never set by a failure.
 *  - `lastExtractedContentDigest`: fingerprint of the page text a COMPLETE
 *    extraction read (content-fingerprint.ts); the next crawl skips the model
 *    call when it fetches the same text.
 *
 * Timestamp authority: a crawl proves what a page said, not that the camp's
 * claims are right. So this NEVER touches `Camp.lastVerifiedAt` or
 * `Camp.dataConfidence`. Those are owned solely by claim verification
 * (`refreshCampVerificationCache`; see docs/verification-authority.md).
 *
 * Each write is a parameterized single-camp `id = $n` UPDATE, so it cannot fan
 * out, and returns whether the row existed so a deleted camp is observable.
 */
import type { Pool } from 'pg';
import type { Camp, RegistrationStatus } from '../types';
import type { PageReach } from './page-reach';
import { CRAWLABLE_SQL, PENDING_SQL } from '../admin/crawl-queue';

export interface RecordRecrawlFreshnessInput {
  /** the exact camp whose page was found unchanged — the sole UPDATE target. */
  campId: string;
  /**
   * The instant to record on `lastCrawledAt`. Omit it (the crawl pipeline
   * does) to stamp the DATABASE clock, for the reason given on
   * {@link RecordCrawlAttemptInput.attemptedAt}. Pass a value only to pin the
   * time in a test.
   */
  checkedAt?: Date;
}

/**
 * Record crawl freshness (`lastCrawledAt`) for one camp. Writes NOTHING else.
 *
 * @returns `true` when exactly the target camp row was updated; `false` when no
 * row matched (missing/deleted camp), so the caller can surface the miss.
 */
export async function recordRecrawlFreshness(
  pool: Pool,
  input: RecordRecrawlFreshnessInput
): Promise<boolean> {
  const result = await pool.query(
    'UPDATE "Camp" SET "lastCrawledAt" = COALESCE($1::timestamptz, now()) WHERE id = $2',
    [input.checkedAt ?? null, input.campId]
  );
  return (result.rowCount ?? 0) > 0;
}

export interface RecordCrawlAttemptInput {
  campId: string;
  /**
   * When the attempt finished. Omit it (the crawl pipeline does) to stamp the
   * DATABASE clock, `now()`. The skip rule compares these columns with
   * `CampChangeLog."changedAt"` and proposal `"reviewedAt"`, which the
   * database stamps; an application clock a few milliseconds off the
   * database's would make "changed since the last crawl" wrong either way.
   * Pass a value only to pin the time in a test.
   */
  attemptedAt?: Date;
  /** the crawl completed for this camp (any outcome that is not an error). */
  completed: boolean;
  /** fingerprint to remember, only when a COMPLETE extraction read that text. Omit to keep the stored one. */
  extractedContentDigest?: string;
  /**
   * Forget the stored fingerprint. A focused read did not extract the whole
   * page, so the next routine read must not be skipped as unchanged.
   */
  clearExtractedDigest?: boolean;
  /** Whether the camp's main page loaded (page-reach.ts). Omit when the attempt says nothing about it. */
  page?: PageReach;
  /** The registration status the camp's pages stated for this season. */
  seenRegistration?: RegistrationStatus;
  /** The page was the same text as the last complete read, so what that read saw still stands. */
  pageUnchanged?: boolean;
}

/**
 * Record one camp's crawl attempt: always `lastCrawlAttemptAt`; `lastCrawledAt`
 * only when it completed; the content digest only when one is given.
 *
 * Also what the attempt found on the camp's page (migration 058): a page that
 * loaded clears any record of it being down; one that did not counts toward
 * it, starting over when the camp's address has changed since. The
 * registration status a read saw is recorded with its date, and a page found
 * unchanged renews that date.
 */
export async function recordCrawlAttempt(pool: Pool, input: RecordCrawlAttemptInput): Promise<boolean> {
  const result = await pool.query(
    `UPDATE "Camp"
        SET "lastCrawlAttemptAt" = COALESCE($1::timestamptz, now()),
            "lastCrawledAt" = CASE WHEN $2::boolean THEN COALESCE($1::timestamptz, now()) ELSE "lastCrawledAt" END,
            "lastExtractedContentDigest" = CASE WHEN $5::boolean THEN NULL ELSE COALESCE($3, "lastExtractedContentDigest") END,
            "pageReachedAt" = CASE WHEN $6 = 'reached' THEN COALESCE($1::timestamptz, now()) ELSE "pageReachedAt" END,
            "pageDownChecks" = CASE WHEN $6 = 'reached' THEN 0
              WHEN $6 IN ('missing', 'down') THEN
                (CASE WHEN "pageDownUrl" IS DISTINCT FROM "websiteUrl" THEN 0 ELSE "pageDownChecks" END)
                + CASE WHEN $6 = 'missing' THEN 2 ELSE 1 END
              ELSE "pageDownChecks" END,
            "pageDownSince" = CASE WHEN $6 = 'reached' THEN NULL
              WHEN $6 IN ('missing', 'down') THEN
                CASE WHEN "pageDownUrl" IS DISTINCT FROM "websiteUrl" OR "pageDownSince" IS NULL
                  THEN COALESCE($1::timestamptz, now()) ELSE "pageDownSince" END
              ELSE "pageDownSince" END,
            "pageDownUrl" = CASE WHEN $6 = 'reached' THEN NULL WHEN $6 IN ('missing', 'down') THEN "websiteUrl" ELSE "pageDownUrl" END,
            "registrationSeen" = COALESCE($7::"RegistrationStatus", "registrationSeen"),
            "registrationSeenAt" = CASE WHEN $7::text IS NOT NULL OR ($8::boolean AND "registrationSeen" IS NOT NULL)
              THEN COALESCE($1::timestamptz, now()) ELSE "registrationSeenAt" END
      WHERE id = $4`,
    [input.attemptedAt ?? null, input.completed, input.extractedContentDigest ?? null, input.campId, input.clearExtractedDigest === true,
      input.page ?? null, input.seenRegistration ?? null, input.pageUnchanged === true]
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Commit a limited check only against the exact listing and date set selected
 * before fetching the provider. A new review, edit or archived session means
 * the comparison is obsolete. Never let a date check skip a later full read.
 */
export async function recordProgramDateMatch(
  pool: Pick<Pool, 'query'>,
  camp: Pick<Camp, 'id' | 'communitySlug' | 'slug' | 'name' | 'city' | 'websiteUrl' | 'schedules'>,
): Promise<boolean> {
  // Preserve the ordering of the selection query, including same-day trips.
  const sessions = camp.schedules.map(s => [s.id, s.label, s.startDate, s.endDate, s.startTime, s.endTime, s.earlyDropOff, s.latePickup]);
  const result = await pool.query(
    `UPDATE "Camp" c
        SET "lastCrawlAttemptAt" = now(), "lastCrawledAt" = now(), "lastExtractedContentDigest" = NULL
      WHERE c.id = $1 AND c."communitySlug" = $2 AND c.slug = $3 AND c.name = $4
        AND c.city = $5 AND c."websiteUrl" = $6 AND ${CRAWLABLE_SQL} AND NOT ${PENDING_SQL}
        AND NOT EXISTS (SELECT FROM "Provider" p WHERE p.id = c."providerId" AND p."requiresRender")
        AND $7::jsonb = (
          SELECT jsonb_agg(jsonb_build_array(s.id, s.label, s."startDate"::text, s."endDate"::text, s."startTime", s."endTime", s."earlyDropOff", s."latePickup")
            ORDER BY s."startDate" ASC NULLS LAST, s.label ASC, s.id ASC)
          FROM "CampSchedule" s WHERE s."campId" = c.id AND s."archivedAt" IS NULL
        )`,
    [camp.id, camp.communitySlug, camp.slug, camp.name, camp.city, camp.websiteUrl, JSON.stringify(sessions)],
  );
  return result.rowCount === 1;
}
