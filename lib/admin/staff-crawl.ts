/**
 * Crawls staff start from the website.
 *
 * The website only writes the request ("StaffCrawl", migrations 059 and 077)
 * and answers. A worker reads the queue (scripts/staff-crawls.ts): it can take
 * as long as a crawl needs and can open a browser, which the website cannot.
 * The button that asked follows the request until its crawl run starts, then
 * follows the run.
 *
 * The worker watches the queue all the time. If it is away, the Staff crawls
 * workflow on GitHub takes what has waited too long. Two workers never take the
 * same request.
 */
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import type { CrawlOptions } from '@/lib/ingestion/crawl-pipeline';

type Db = Pick<PoolClient, 'query'>;

/** What the page that asked passes on to the crawl. */
export interface StaffCrawlOptions {
  /** Read the page again even when it has not changed since the last read. */
  forceExtract?: boolean;
  /** The open review a recrawl may replace (crawl-pipeline.ts `replaceReview`). */
  replaceReview?: { id: string; reviewSessionId: string; expectedEventCount: number; appliedFields: string[] };
  model?: string;
  dueOnly?: boolean;
  /** Look for new programs on the listing pages first, and where to look by provider. */
  discover?: boolean;
  discoveryRoots?: Record<string, string>;
  /** A retry of one camp from the failure queue, for the address staff saw there. */
  retry?: { url: string; extraction: boolean; dates: boolean };
  /** The pasted link whose first crawl this is (link-intake.ts). */
  intake?: string;
}

export interface StaffCrawl {
  id: string;
  camps: string[];
  actor: string;
  options: StaffCrawlOptions;
  requested: Date;
  started: Date | null;
  beat: Date | null;
  run: string | null;
  finished: Date | null;
  error: string | null;
}

/** A started request whose worker has been quiet this long is offered again. */
export const QUIET_MINUTES = 10;
/** The GitHub workflow takes only what the worker has left this long. */
export const BACKUP_MINUTES = 15;

/**
 * Queue a crawl. The same crawl already waiting is not queued twice: its
 * request is returned, so a second click follows the first.
 */
export async function queueStaffCrawl(
  input: { campIds: string[]; actor: string; options?: StaffCrawlOptions }, db: Db = getPool(),
): Promise<{ id: string; count: number }> {
  const camps = [...new Set(input.campIds)];
  const options = JSON.stringify(input.options ?? {});
  const waiting = (await db.query<{ id: string }>(
    `SELECT id FROM "StaffCrawl" WHERE finished IS NULL AND camps = $1::text[] AND options = $2::jsonb
      ORDER BY requested DESC LIMIT 1`, [camps, options])).rows[0];
  const id = waiting?.id ?? (await db.query<{ id: string }>(
    `INSERT INTO "StaffCrawl" (camps, actor, options) VALUES ($1::text[], $2, $3::jsonb) RETURNING id`,
    [camps, input.actor, options])).rows[0]!.id;
  return { id, count: camps.length };
}

/** One request, for the button following it. */
export async function getStaffCrawl(id: string, db: Db = getPool()): Promise<StaffCrawl | undefined> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const { rows } = await db.query<StaffCrawl>('SELECT * FROM "StaffCrawl" WHERE id = $1', [id]);
  return rows[0];
}

/** Take the oldest waiting request, or none. `waited` leaves newer ones to the worker. */
export async function claimStaffCrawl(waited = 0, db: Db = getPool()): Promise<StaffCrawl | undefined> {
  const { rows } = await db.query<StaffCrawl>(
    `UPDATE "StaffCrawl" SET started = clock_timestamp(), beat = clock_timestamp(), run = NULL
      WHERE id = (SELECT id FROM "StaffCrawl" WHERE finished IS NULL
        AND requested <= clock_timestamp() - make_interval(mins => $1)
        AND (started IS NULL OR COALESCE(beat, started) < clock_timestamp() - make_interval(mins => $2))
        ORDER BY requested LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING *`, [waited, QUIET_MINUTES]);
  return rows[0];
}

/** The worker is still on it. */
export async function beatStaffCrawl(id: string, db: Db = getPool()): Promise<void> {
  await db.query('UPDATE "StaffCrawl" SET beat = clock_timestamp() WHERE id = $1 AND finished IS NULL', [id]);
}

/** The crawl run reading this request has started. */
export async function recordStaffCrawlRun(id: string, run: string, db: Db = getPool()): Promise<void> {
  await db.query('UPDATE "StaffCrawl" SET run = $2 WHERE id = $1', [id, run]);
}

/** The request is done: its run finished, or it could not run and `error` says why. */
export async function finishStaffCrawl(id: string, error: string | null = null, db: Db = getPool()): Promise<void> {
  await db.query('UPDATE "StaffCrawl" SET finished = clock_timestamp(), error = $2 WHERE id = $1', [id, error]);
}

/** The crawl a request asks for. */
export function staffCrawlOptions(request: Pick<StaffCrawl, 'camps' | 'actor' | 'options'>): CrawlOptions {
  const { forceExtract, replaceReview, model, dueOnly, discover, discoveryRoots, retry } = request.options;
  const [camp] = request.camps;
  return {
    triggeredBy: request.actor, trigger: 'MANUAL', campIds: request.camps,
    forceExtract, replaceReview, model, dueOnly, discover, providerDiscoveryRoots: discoveryRoots,
    ...(retry ? {
      retryUrls: new Map([[camp, retry.url]]),
      retryExtraction: retry.extraction,
      dateChecks: retry.dates ? { ids: new Set([camp]), captures: new Map() } : undefined,
    } : {}),
  };
}

/** How many requests the worker has left too long, for the workflow's quick check. */
export const OVERDUE_SQL = `SELECT count(*) FROM "StaffCrawl" WHERE finished IS NULL
  AND requested <= clock_timestamp() - interval '${BACKUP_MINUTES} minutes'
  AND (started IS NULL OR COALESCE(beat, started) < clock_timestamp() - interval '${QUIET_MINUTES} minutes')`;
