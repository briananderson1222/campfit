import { classifyError } from '@/lib/admin/crawl-error-kind';
import { createHash } from 'node:crypto';
import { getPool } from '@/lib/db';
import { getQueueSummary, WEBSITE_SQL, PENDING_SQL } from '@/lib/admin/crawl-queue';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';

// This runs in a public Actions job. Only emit aggregate counts and fixed
// configuration values, never raw errors, site content or account details.
async function report() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [schema] } = await client.query(`
      SELECT count(*) FILTER (WHERE table_name = 'Camp' AND column_name IN ('lastCrawlAttemptAt','lastExtractedContentDigest')) = 2 AS crawl,
        bool_or(table_name = 'SurveyReviewSession' AND column_name = 'binding') AS survey
      FROM information_schema.columns WHERE table_schema = 'public'`);
    console.log('Schema readiness', JSON.stringify(schema));
    const { rows: [directory] } = await client.query(`
      SELECT count(*)::int AS active, count(*) FILTER (WHERE ${WEBSITE_SQL})::int AS websites,
        count(DISTINCT c."websiteUrl")::int AS distinct_urls,
        count(*) FILTER (WHERE ${PENDING_SQL})::int AS pending,
        count(*) FILTER (WHERE c."lastCrawledAt" IS NULL)::int AS never_completed,
        max(c."lastCrawledAt") AS last_completion,
        count(*) FILTER (WHERE c."registrationStatus" = 'UNKNOWN')::int AS unknown_registration,
        count(*) FILTER (WHERE c."dataConfidence" = 'PLACEHOLDER')::int AS placeholders
      FROM "Camp" c WHERE ${ACTIVE_CAMP_SQL}`);
    console.log('Directory', JSON.stringify(directory));
    if (schema.crawl) console.log('Queue', JSON.stringify(await getQueueSummary(undefined, client)));
    const { rows: [reviews] } = await client.query(`
      SELECT count(*)::int AS proposals,
        count(*) FILTER (WHERE cp."createdAt" < now() - interval '30 days')::int AS older_than_month,
        count(*) FILTER (WHERE cp."snapshotRef" IS NULL)::int AS missing_snapshot_ref,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'schedules')::int AS with_dates,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'pricing')::int AS with_prices
      FROM "CampChangeProposal" cp JOIN "Camp" c ON c.id = cp."campId"
      WHERE cp.status = 'PENDING' AND ${ACTIVE_CAMP_SQL}`);
    console.log('Queue reviews', JSON.stringify(reviews));
    const { rows: problems } = await client.query<{ slug: string; issue: string | null }>(`
      WITH errors AS (
        SELECT DISTINCT ON (e->>'campId') e->>'campId' AS id, e->>'error' AS issue, r."startedAt"
        FROM "CrawlRun" r CROSS JOIN LATERAL jsonb_array_elements(r."errorLog") e
        WHERE r."startedAt" >= now() - interval '45 days'
        ORDER BY e->>'campId', r."startedAt" DESC
      )
      SELECT c.slug, errors.issue FROM "Camp" c LEFT JOIN errors ON c.id = errors.id
      WHERE ${ACTIVE_CAMP_SQL} AND (NOT ${WEBSITE_SQL} OR errors."startedAt" > COALESCE(c."lastCrawledAt", '-infinity'))`);
    // Match public directory slugs offline without logging input text or URLs.
    const groups = new Map<string, string[]>();
    for (const row of problems) {
      const kind = row.issue ? classifyError(row.issue) : 'INVALID_URL';
      const hashes = groups.get(kind) ?? [];
      hashes.push(createHash('sha256').update(row.slug).digest('hex').slice(0, 10));
      groups.set(kind, hashes);
    }
    for (const [kind, hashes] of groups) console.log('Queue issue', kind, hashes.length, hashes.join(','));
    const { rows: [sources] } = await client.query(`
      WITH sites AS (
        SELECT count(*) AS n, count(*) FILTER (WHERE ${PENDING_SQL}) AS previews
        FROM "Camp" c WHERE ${ACTIVE_CAMP_SQL} AND ${WEBSITE_SQL} GROUP BY split_part(c."websiteUrl", '#', 1)
      )
      SELECT count(*) AS sites, count(*) FILTER (WHERE n > 1) AS shared,
        sum(n) FILTER (WHERE n > 1) AS listings_on_shared_pages,
        sum(previews) FILTER (WHERE n > 1) AS pending_on_shared_pages FROM sites`);
    console.log('Queue sites', JSON.stringify(sources));
    const { rows: [changes] } = await client.query(`
      SELECT count(*)::int AS proposed,
        count(*) FILTER (WHERE cp."snapshotRef" IS NOT NULL AND cp."snapshotBodyHash" IS NOT NULL)::int AS snapshots,
        count(*) FILTER (WHERE cp."rawExtraction" ? 'incomplete')::int AS incomplete,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'schedules')::int AS dates,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'pricing')::int AS prices,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'registrationStatus')::int AS registration
      FROM "CampChangeProposal" cp WHERE cp."createdAt" >= now() - interval '24 hours'`);
    console.log('Queue last day', JSON.stringify(changes));
    const { rows: [schedule] } = await client.query(`
      SELECT enabled, priority IN ('stale','never_crawled') AS valid, priority = 'never_crawled' AS never_only,
        "batchSize" FROM "CrawlSchedule" WHERE id = 'default'`);
    console.log('Daily schedule', JSON.stringify(schedule));
    const { rows } = await client.query(`
      SELECT "startedAt", "completedAt", "processedCamps", "errorCount", "newProposals",
        status = 'FAILED' AS failed, status = 'RUNNING' AS running, trigger = 'SCHEDULED' AS scheduled
      FROM "CrawlRun" ORDER BY "startedAt" DESC LIMIT 5`);
    console.log('Recent runs', JSON.stringify(rows));
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

report().catch(error => {
  console.error('Queue report failed', error.code ?? 'unknown');
  process.exitCode = 1;
}).finally(() => getPool().end());
