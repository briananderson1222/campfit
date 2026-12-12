/** Shared ranking for the admin preview, scheduled jobs and directory refresh. */
import { CRAWLABLE_SQL, DUE_SQL, PENDING_SQL, STALE_REVIEW_SQL } from './crawl-queue';
import { getPool } from '@/lib/db';
import { asCrawlSchemaError } from './crawl-repository';

/** Base-priority vocabulary this resolver's SQL branches on. Does NOT
 * include `'specific'`/`'ids'`/`'campId'`-style lookups — those stay
 * route-local in `preview/route.ts` since they need free-text/explicit-id
 * input the cron path never has. */
export type CrawlCandidatePriority = 'stale' | 'missing' | 'coming_soon' | 'never_crawled' | 'all';

export interface CrawlCandidate {
  id: string;
  name: string;
  communitySlug: string;
  websiteUrl: string;
  dataConfidence: string;
  registrationStatus: string;
  lastVerifiedAt: string | null;
  /** When a crawl of this camp last completed. Null = never crawled. */
  lastCrawledAt: string | null;
  lastCrawlAttemptAt: string | null;
  pendingReview: boolean;
  missingFieldCount: number;
  priorityScore: number;
}

export interface ResolveCrawlCandidatesOptions {
  priority: CrawlCandidatePriority;
  limit: number;
  /** Keep recent attempts and open reviews out of automatic batches. */
  dueOnly?: boolean;
  staleReviewsOnly?: boolean;
  /** Optional allowlist. An empty list selects no camps. */
  campSlugs?: string[];
  /**
   * `string` — a single explicit community filter (the route's `community`
   * query param). `string[]` — a moderator's scoped-communities restriction
   * (`auth.access.communities`); an empty array preserves the pre-refactor
   * behavior of `= ANY(ARRAY[]::text[])` matching zero rows, not "no
   * filter". `null`/`undefined` — no community filter (admin, unscoped).
   */
  communitySlug?: string | string[] | null;
}

export async function resolveCrawlCandidates(
  opts: ResolveCrawlCandidatesOptions
): Promise<CrawlCandidate[]> {
  const pool = getPool();

  let whereClause = CRAWLABLE_SQL;
  if (opts.dueOnly) whereClause += ` AND ${DUE_SQL}`;
  if (opts.staleReviewsOnly) whereClause += ` AND ${STALE_REVIEW_SQL}`;
  const params: unknown[] = [];

  if (typeof opts.communitySlug === 'string') {
    params.push(opts.communitySlug);
    whereClause += ` AND "communitySlug" = $${params.length}`;
  } else if (Array.isArray(opts.communitySlug)) {
    params.push(opts.communitySlug);
    whereClause += ` AND "communitySlug" = ANY($${params.length}::text[])`;
  }

  if (opts.campSlugs !== undefined) {
    params.push(opts.campSlugs);
    whereClause += ` AND c.slug = ANY($${params.length}::text[])`;
  }

  // Priority-specific filters (same three branches as the pre-extraction
  // route; 'stale' and 'all' both fall through with no extra WHERE clause,
  // differing only via priorityScore ordering — same as before extraction).
  if (opts.priority === 'never_crawled') {
    whereClause += ` AND "lastCrawledAt" IS NULL`;
  } else if (opts.priority === 'coming_soon') {
    whereClause += ` AND "registrationStatus" = 'COMING_SOON'`;
  } else if (opts.priority === 'missing') {
    whereClause += ` AND (description = '' OR description IS NULL OR neighborhood = '' OR neighborhood IS NULL OR "registrationStatus" = 'UNKNOWN')`;
  }

  const result = await pool.query<CrawlCandidate>(
    `
    SELECT
      id, name, "communitySlug", "websiteUrl", "dataConfidence", "registrationStatus",
      "lastVerifiedAt", "lastCrawledAt", "lastCrawlAttemptAt",
      ${PENDING_SQL} AS "pendingReview",
      (CASE WHEN description = '' OR description IS NULL THEN 1 ELSE 0 END +
       CASE WHEN neighborhood = '' OR neighborhood IS NULL THEN 1 ELSE 0 END +
       CASE WHEN "registrationStatus" = 'UNKNOWN' THEN 1 ELSE 0 END) AS "missingFieldCount",
      (
        -- Staleness score: days since a crawl last tried this camp (max 180
        -- pts; never tried = 180). Keyed on the crawl attempt, not on
        -- "lastVerifiedAt": a crawl does not verify a camp, so a score keyed
        -- on verification never dropped after a crawl and the same camps were
        -- reselected on every run.
        LEAST(180, COALESCE(
          EXTRACT(DAY FROM (NOW() - "lastCrawlAttemptAt"))::int,
          180
        )) +
        -- Missing fields (30 pts each, max 90)
        (CASE WHEN description = '' OR description IS NULL THEN 1 ELSE 0 END +
         CASE WHEN neighborhood = '' OR neighborhood IS NULL THEN 1 ELSE 0 END +
         CASE WHEN "registrationStatus" = 'UNKNOWN' THEN 1 ELSE 0 END) * 30 +
        -- Confidence bonus
        CASE "dataConfidence"
          WHEN 'PLACEHOLDER' THEN 50
          WHEN 'STALE' THEN 25
          ELSE 0
        END +
        -- Coming soon bonus (time-sensitive)
        CASE WHEN "registrationStatus" = 'COMING_SOON' THEN 40 ELSE 0 END
      ) AS "priorityScore"
    FROM "Camp" c
    WHERE ${whereClause}
    ORDER BY ${opts.dueOnly ? `date_trunc('day', COALESCE("lastCrawlAttemptAt", "lastCrawledAt")) ASC NULLS FIRST,` : ''}
      "priorityScore" DESC, "lastCrawlAttemptAt" ASC NULLS FIRST, id ASC
    LIMIT $${params.length + 1}
  `,
    [...params, opts.limit]
  ).catch((err: unknown) => { throw asCrawlSchemaError(err); });

  return result.rows;
}
