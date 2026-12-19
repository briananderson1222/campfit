/**
 * Crawls staff start from the website for camps whose pages need a browser.
 *
 * The website runs on Vercel, which has no browser. A crawl it starts for
 * such a camp is queued here ("BrowserCrawl", migration 059) and read by the
 * browser crawler on GitHub (scripts/browser-crawls.ts,
 * .github/workflows/browser-crawls.yml). The website asks GitHub to start
 * that workflow straight away when it has a token for it
 * (GITHUB_DISPATCH_TOKEN); otherwise the workflow's ten-minute check finds
 * the request. The button that asked follows the request until its crawl
 * run starts, then follows the run as for any other crawl.
 */
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';

/** What a crawl started from the website passes on to the browser crawler. */
export interface BrowserCrawlOptions {
  /** Read the page again even when it has not changed since the last read. */
  forceExtract?: boolean;
  /** The open review a recrawl may replace (crawl-pipeline.ts `replaceReview`). */
  replaceReview?: { id: string; reviewSessionId: string; expectedEventCount: number; appliedFields: string[] };
}

export interface BrowserCrawl {
  id: string;
  camps: string[];
  actor: string;
  options: BrowserCrawlOptions;
  requested: Date;
  started: Date | null;
  run: string | null;
  finished: Date | null;
  error: string | null;
}

/** A started request whose crawler stopped without settling it is tried again after this long. */
export const RESTART_AFTER_MINUTES = 45;

const WORKFLOW = 'browser-crawls.yml';
const REPOSITORY = 'briananderson1222/campfit';

/** The camps among these whose provider needs a browser to read its pages. */
export async function campsNeedingBrowser(campIds: readonly string[], db: Pick<PoolClient, 'query'> = getPool()): Promise<string[]> {
  if (!campIds.length) return [];
  const { rows } = await db.query<{ id: string }>(
    `SELECT c.id FROM "Camp" c JOIN "Provider" p ON p.id = c."providerId"
      WHERE c.id = ANY($1::text[]) AND p."requiresRender"`, [campIds]);
  const needed = new Set(rows.map((row) => row.id));
  return campIds.filter((id) => needed.has(id));
}

/**
 * Queue a browser read of these camps and ask GitHub to start it. A camp
 * already waiting alone for the same kind of read is not queued twice: its
 * request is returned. Returns the request and whether GitHub was asked.
 */
export async function queueBrowserCrawl(
  input: { campIds: string[]; actor: string; options?: BrowserCrawlOptions },
  db: Pick<PoolClient, 'query'> = getPool(),
): Promise<{ id: string; dispatched: boolean }> {
  const camps = [...new Set(input.campIds)];
  const options = input.options ?? {};
  const waiting = options.replaceReview ? undefined : (await db.query<{ id: string }>(
    `SELECT id FROM "BrowserCrawl" WHERE finished IS NULL AND camps = $1::text[] AND NOT options ? 'replaceReview'
      ORDER BY requested DESC LIMIT 1`, [camps])).rows[0];
  const id = waiting?.id ?? (await db.query<{ id: string }>(
    `INSERT INTO "BrowserCrawl" (camps, actor, options) VALUES ($1::text[], $2, $3::jsonb) RETURNING id`,
    [camps, input.actor, JSON.stringify(options)])).rows[0]!.id;
  return { id, dispatched: await startBrowserCrawler() };
}

/**
 * Ask GitHub to start the browser crawler now. Best effort: without a token,
 * or when GitHub does not answer, the request waits for the workflow's own
 * ten-minute check. Never throws.
 */
export async function startBrowserCrawler(fetcher: typeof fetch = fetch): Promise<boolean> {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) return false;
  try {
    const response = await fetcher(`https://api.github.com/repos/${REPOSITORY}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'campfit-browser-crawls',
      },
      body: JSON.stringify({ ref: 'main' }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) console.warn(`[browser-crawl] GitHub did not start the browser crawler: HTTP ${response.status}`);
    return response.ok;
  } catch (error) {
    console.warn(`[browser-crawl] GitHub did not start the browser crawler: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

/** One request, for the button following it. */
export async function getBrowserCrawl(id: string, db: Pick<PoolClient, 'query'> = getPool()): Promise<BrowserCrawl | undefined> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const { rows } = await db.query<BrowserCrawl>('SELECT * FROM "BrowserCrawl" WHERE id = $1', [id]);
  return rows[0];
}

/**
 * The browser crawler takes the oldest waiting requests. Two crawlers never
 * take the same one, and one a stopped crawler took is offered again later.
 */
export async function claimBrowserCrawls(limit: number, db: Pick<PoolClient, 'query'> = getPool()): Promise<BrowserCrawl[]> {
  const { rows } = await db.query<BrowserCrawl>(
    `UPDATE "BrowserCrawl" SET started = clock_timestamp(), run = NULL
      WHERE id IN (SELECT id FROM "BrowserCrawl" WHERE finished IS NULL
        AND (started IS NULL OR started < clock_timestamp() - make_interval(mins => $2))
        ORDER BY requested LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING *`, [limit, RESTART_AFTER_MINUTES]);
  return rows.sort((a, b) => a.requested.getTime() - b.requested.getTime());
}

/** The crawl run reading this request has started. */
export async function recordBrowserCrawlRun(id: string, run: string, db: Pick<PoolClient, 'query'> = getPool()): Promise<void> {
  await db.query('UPDATE "BrowserCrawl" SET run = $2 WHERE id = $1', [id, run]);
}

/** The request is done: its run finished, or it could not run and `error` says why. */
export async function finishBrowserCrawl(id: string, error: string | null = null, db: Pick<PoolClient, 'query'> = getPool()): Promise<void> {
  await db.query('UPDATE "BrowserCrawl" SET finished = clock_timestamp(), error = $2 WHERE id = $1', [id, error]);
}

/** How many requests are waiting, for the workflow's quick check. */
export const WAITING_SQL = `SELECT count(*) FROM "BrowserCrawl" WHERE finished IS NULL
  AND (started IS NULL OR started < clock_timestamp() - interval '${RESTART_AFTER_MINUTES} minutes')`;
