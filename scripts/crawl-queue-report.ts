import { getPool } from '@/lib/db';
import { getQueueSummary, WEBSITE_SQL, PENDING_SQL } from '@/lib/admin/crawl-queue';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';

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
      FROM "Camp" c WHERE ${PUBLIC_CAMP_SQL}`);
    console.log('Directory', JSON.stringify(directory));
    if (schema.crawl) console.log('Queue', JSON.stringify(await getQueueSummary(undefined, client)));
    const { rows: [reviews] } = await client.query(`
      SELECT count(*)::int AS proposals,
        count(*) FILTER (WHERE cp."createdAt" < now() - interval '30 days')::int AS older_than_month,
        count(*) FILTER (WHERE cp."snapshotRef" IS NULL)::int AS missing_snapshot_ref,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'schedules')::int AS with_dates,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'pricing')::int AS with_prices
      FROM "CampChangeProposal" cp JOIN "Camp" c ON c.id = cp."campId"
      WHERE cp.status = 'PENDING' AND ${PUBLIC_CAMP_SQL}`);
    console.log('Queue reviews', JSON.stringify(reviews));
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
