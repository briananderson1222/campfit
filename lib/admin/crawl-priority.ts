/** Shared ranking for the admin preview, scheduled jobs and directory refresh. */
import { CRAWLABLE_SQL, DUE_SQL, OPENING_DUE_SQL, MISSING_FIELDS_SQL, PENDING_SQL, STALE_REVIEW_SQL } from './crawl-queue';
import { getPool } from '@/lib/db';
import { asCrawlSchemaError } from './crawl-repository';

/** Base-priority vocabulary this resolver's SQL branches on. Does NOT
 * include `'specific'`/`'ids'`/`'campId'`-style lookups — those stay
 * route-local in `preview/route.ts` since they need free-text/explicit-id
 * input the cron path never has. */
export type CrawlCandidatePriority = 'stale' | 'missing' | 'coming_soon' | 'never_crawled' | 'all';

export interface CrawlCandidate {
  slug: string;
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
  missingFields: string[];
  openingDue?: boolean;
  openingSoon?: string | null;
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

  if (opts.priority === 'never_crawled') {
    whereClause += ` AND "lastCrawledAt" IS NULL`;
  } else if (opts.priority === 'coming_soon') {
    whereClause += ` AND "registrationStatus" = 'COMING_SOON'`;
  }

  const result = await pool.query<CrawlCandidate>(
    `
    WITH candidates AS (
      SELECT c.id, c.slug, c.name, c."communitySlug", c."websiteUrl", c."dataConfidence", c."registrationStatus",
        c."lastVerifiedAt", c."lastCrawledAt", c."lastCrawlAttemptAt",
        ${OPENING_DUE_SQL} AS "openingDue",
        ${PENDING_SQL} AS "pendingReview", ${MISSING_FIELDS_SQL} AS "missingFields",
        CASE WHEN c."directoryStatus" = 'PUBLISHED' AND c."registrationStatus" IN ('COMING_SOON','UNKNOWN')
          AND c."registrationOpenDate" BETWEEN (now() AT TIME ZONE 'America/Denver')::date - 1
                                         AND (now() AT TIME ZONE 'America/Denver')::date + 2
          THEN c."registrationOpenDate"::date::text END AS "openingSoon"
      FROM "Camp" c
      WHERE ${whereClause}
    )
    SELECT candidates.*, cardinality("missingFields") AS "missingFieldCount",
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
        cardinality("missingFields") * 30 +
        -- Confidence bonus
        CASE "dataConfidence"
          WHEN 'PLACEHOLDER' THEN 50
          WHEN 'STALE' THEN 25
          ELSE 0
        END +
        -- Coming soon bonus (time-sensitive)
        CASE WHEN "registrationStatus" = 'COMING_SOON' THEN 40 ELSE 0 END
      ) AS "priorityScore"
    FROM candidates
    ${opts.priority === 'missing' ? 'WHERE cardinality("missingFields") > 0' : ''}
    ORDER BY ${opts.dueOnly ? `"openingDue" DESC NULLS LAST, "openingSoon" ASC NULLS LAST,
      date_trunc('day', COALESCE("lastCrawlAttemptAt", "lastCrawledAt")) ASC NULLS FIRST,` : ''}
      "priorityScore" DESC, "lastCrawlAttemptAt" ASC NULLS FIRST, id ASC
    LIMIT $${params.length + 1}
  `,
    [...params, opts.limit]
  ).catch((err: unknown) => { throw asCrawlSchemaError(err); });

  return result.rows;
}
