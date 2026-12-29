import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';
import { CRAWLABLE_SQL, MISSING_FIELDS_SQL, PENDING_SQL, WEBSITE_SQL } from './crawl-queue';
import { getPool } from '@/lib/db';
import type { CrawlRun, CrawlCampLogEntry, CrawlStatus } from './types';

export type CrawlPreviewCamp = import('./crawl-priority').CrawlCandidate;

export async function getCampCrawlTarget(campId: string) {
  const { rows } = await getPool().query<{ id: string; websiteUrl: string | null; requiresRender: boolean }>(
    `SELECT c.id, CASE WHEN ${WEBSITE_SQL} THEN c."websiteUrl" END AS "websiteUrl",
            COALESCE(p."requiresRender", false) AS "requiresRender"
     FROM "Camp" c LEFT JOIN "Provider" p ON p.id = c."providerId"
     WHERE c.id = $1 AND ${ACTIVE_CAMP_SQL}`,
    [campId]
  );
  return rows[0];
}

/** A crawl query hit a column that only exists after a migration this database has not had. */
export class CrawlSchemaOutdatedError extends Error {
  constructor(cause: unknown) {
    super(
      'The database is missing crawl-state columns (migration 022_camp_crawl_attempt_and_content_digest). '
      + 'Run `npm run db:migrate` against this database, then crawl again.',
      { cause },
    );
    this.name = 'CrawlSchemaOutdatedError';
  }

  /** Set once a FAILED run was written for this error, so it is not recorded twice. */
  recorded = false;
}

/** Postgres `undefined_column`. Rethrown as {@link CrawlSchemaOutdatedError} so the operator is told what to do. */
export function asCrawlSchemaError(err: unknown): unknown {
  return (err as { code?: unknown } | null)?.code === '42703' ? new CrawlSchemaOutdatedError(err) : err;
}

/**
 * Leave a FAILED run on record for a crawl that could not even start, so the
 * failure shows in the crawl monitor instead of only in a server log.
 * Best-effort: never throws.
 */
export async function recordUnstartedCrawlFailure(opts: {
  triggeredBy: string;
  trigger: 'MANUAL' | 'SCHEDULED';
  campIds?: string[];
  error: string;
}): Promise<void> {
  try {
    const run = await createCrawlRun({ triggeredBy: opts.triggeredBy, trigger: opts.trigger, campIds: opts.campIds, totalCamps: 0 });
    await completeCrawlRun(run.id, 'FAILED', [{ campId: 'run', url: '', error: opts.error }]);
  } catch (err) {
    console.error(`[crawl] could not record the failed start: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function getCampNamesByIds(ids: string[]): Promise<{ id: string; name: string }[]> {
  const camps = await getPool().query<{ id: string; name: string }>(
    `SELECT id, name FROM "Camp" WHERE id = ANY($1)`, [ids]
  );
  return camps.rows;
}

export async function getCrawlPreviewCampsByIds(
  idList: string[],
  scopedCommunities: string[] | null,
): Promise<CrawlPreviewCamp[]> {
  const communityFilter = scopedCommunities ? ` AND "communitySlug" = ANY($2::text[])` : '';
  const result = await getPool().query<CrawlPreviewCamp>(`
      SELECT
        id, name, "communitySlug", "websiteUrl", "dataConfidence", "registrationStatus",
        "lastVerifiedAt", "lastCrawledAt", "lastCrawlAttemptAt", ${PENDING_SQL} AS "pendingReview",
        ${MISSING_FIELDS_SQL} AS "missingFields", cardinality(${MISSING_FIELDS_SQL}) AS "missingFieldCount",
        0 AS "priorityScore"
      FROM "Camp" c
      WHERE id = ANY($1) AND ${CRAWLABLE_SQL}${communityFilter}
    `, scopedCommunities ? [idList, scopedCommunities] : [idList]);
  return result.rows;
}

export async function getCrawlPreviewCampById(
  campId: string,
  scopedCommunities: string[] | null,
): Promise<CrawlPreviewCamp[]> {
  const communityFilter = scopedCommunities ? ` AND "communitySlug" = ANY($2::text[])` : '';
  const result = await getPool().query<CrawlPreviewCamp>(`
      SELECT
        id, name, "communitySlug", "websiteUrl", "dataConfidence", "registrationStatus",
        "lastVerifiedAt", "lastCrawledAt", "lastCrawlAttemptAt", ${PENDING_SQL} AS "pendingReview",
        ${MISSING_FIELDS_SQL} AS "missingFields", cardinality(${MISSING_FIELDS_SQL}) AS "missingFieldCount",
        0 AS "priorityScore"
      FROM "Camp" c
      WHERE id = $1 AND ${CRAWLABLE_SQL}
      ${communityFilter}
    `, scopedCommunities ? [campId, scopedCommunities] : [campId]);
  return result.rows;
}

export async function searchCrawlPreviewCamps(
  query: string,
  searchLimit: number,
  scopedCommunities: string[] | null,
): Promise<CrawlPreviewCamp[]> {
  const communityFilter = scopedCommunities ? ` AND "communitySlug" = ANY($3::text[])` : '';
  const result = await getPool().query<CrawlPreviewCamp>(`
      SELECT
        id, name, "communitySlug", "websiteUrl", "dataConfidence", "registrationStatus",
        "lastVerifiedAt", "lastCrawledAt", "lastCrawlAttemptAt", ${PENDING_SQL} AS "pendingReview",
        ${MISSING_FIELDS_SQL} AS "missingFields", cardinality(${MISSING_FIELDS_SQL}) AS "missingFieldCount",
        0 AS "priorityScore"
      FROM "Camp" c
      WHERE ${CRAWLABLE_SQL}
        AND name ILIKE $1
        ${communityFilter}
      ORDER BY name ASC
      LIMIT $2
    `, scopedCommunities ? [`%${query}%`, searchLimit, scopedCommunities] : [`%${query}%`, searchLimit]);
  return result.rows;
}

export async function countCrawlableCampsForCommunities(scopedCommunities: string[] | null): Promise<number> {
  const countResult = await getPool().query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM "Camp" c WHERE ${CRAWLABLE_SQL}` +
    (scopedCommunities ? ` AND "communitySlug" = ANY($1::text[])` : ''),
    scopedCommunities ? [scopedCommunities] : [],
  );
  return countResult.rows[0].total;
}

export async function createCrawlRun(opts: {
  triggeredBy: string;
  trigger: 'MANUAL' | 'SCHEDULED';
  campIds?: string[];
  totalCamps: number;
}): Promise<CrawlRun> {
  const pool = getPool();
  const result = await pool.query(
    `INSERT INTO "CrawlRun" ("triggeredBy", trigger, "campIds", "totalCamps")
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [opts.triggeredBy, opts.trigger, opts.campIds ?? null, opts.totalCamps]
  );
  return result.rows[0];
}

export async function updateCrawlRunProgress(
  id: string,
  updates: Partial<Pick<CrawlRun, 'processedCamps' | 'errorCount' | 'newProposals' | 'totalCamps'>>
): Promise<void> {
  const pool = getPool();
  const sets: string[] = [];
  const vals: unknown[] = [];
  let i = 1;
  if (updates.totalCamps !== undefined) { sets.push(`"totalCamps" = $${i++}`); vals.push(updates.totalCamps); }
  if (updates.processedCamps !== undefined) { sets.push(`"processedCamps" = $${i++}`); vals.push(updates.processedCamps); }
  if (updates.errorCount !== undefined) { sets.push(`"errorCount" = $${i++}`); vals.push(updates.errorCount); }
  if (updates.newProposals !== undefined) { sets.push(`"newProposals" = $${i++}`); vals.push(updates.newProposals); }
  if (sets.length === 0) return;
  vals.push(id);
  await pool.query(`UPDATE "CrawlRun" SET ${sets.join(', ')} WHERE id = $${i}`, vals);
}

// Progress writes are best effort. Reconcile the tracker totals against the
// persisted activity in the final UPDATE, even when an append lost its reply.
// Never retry an uncertain append or synthesize the missing activity.
export async function completeCrawlRun(
  id: string,
  status: CrawlStatus,
  errorLog: CrawlRun['errorLog'],
  totals?: Pick<CrawlRun, 'processedCamps' | 'newProposals' | 'totalCamps'>,
) {
  const mismatch = '$4::int IS NOT NULL AND jsonb_array_length("campLog") IS DISTINCT FROM $4::int';
  const issue = { campId: 'run', url: '', error: 'Stored activity count differs from processed items. Review this run before relying on it.' };
  const result = await getPool().query<Pick<CrawlRun, 'status' | 'completedAt' | 'errorCount' | 'errorLog'>>(
    `UPDATE "CrawlRun" SET
       status = CASE WHEN ${mismatch} THEN 'FAILED' ELSE $1 END,
       "completedAt" = now(),
       "processedCamps" = coalesce($4, "processedCamps"),
       "newProposals" = coalesce($5, "newProposals"),
       "totalCamps" = coalesce($6, "totalCamps"),
       "errorCount" = jsonb_array_length($2::jsonb) + CASE WHEN ${mismatch} THEN 1 ELSE 0 END,
       "errorLog" = CASE WHEN ${mismatch} THEN $2::jsonb || $7::jsonb ELSE $2::jsonb END
     WHERE id = $3 RETURNING status, "completedAt", "errorCount", "errorLog"`,
    [status, JSON.stringify(errorLog), id, totals?.processedCamps, totals?.newProposals,
      totals?.totalCamps, JSON.stringify([issue])]
  );
  if (!result.rows.length) throw new Error('Cannot finalize a missing crawl run');
  return result.rows[0];
}

/**
 * How long a RUNNING run may go without recording progress before it is
 * treated as dead. A run's process can be killed without a chance to write its
 * final status (a serverless function hitting its time limit, a crash, a
 * deploy), which would otherwise leave the row RUNNING forever. Well above the
 * slowest observed single-camp extraction, so a live run is not reaped.
 */
export const STALE_CRAWL_RUN_MS = 30 * 60 * 1000;

/**
 * Mark RUNNING runs with no progress for `staleAfterMs` as FAILED. Progress is
 * the newest camp-log entry, or the start time when nothing was logged. Called
 * when a new run starts, so no scheduler or background job is needed.
 *
 * A late completion wins: a run that was only slow and later finishes
 * overwrites FAILED with the status it actually reached, because that status
 * is the true one. The note stays in its error log.
 */
export async function failStaleCrawlRuns(staleAfterMs: number = STALE_CRAWL_RUN_MS): Promise<string[]> {
  const pool = getPool();
  const note = [{
    campId: 'run',
    url: '',
    error: `Run recorded no progress for over ${Math.round(staleAfterMs / 60000)} minute(s) and never finished; its process likely crashed or was stopped. Marked FAILED when a later run started.`,
  }];
  const result = await pool.query<{ id: string }>(
    `UPDATE "CrawlRun" r
        SET status = 'FAILED', "completedAt" = now(), "errorLog" = COALESCE(r."errorLog", '[]'::jsonb) || $2::jsonb
      WHERE r.status = 'RUNNING'
        AND COALESCE(
              (SELECT max((entry->>'processedAt')::timestamptz) FROM jsonb_array_elements(r."campLog") AS entry),
              r."startedAt"
            ) < now() - ($1::double precision * interval '1 millisecond')
      RETURNING r.id`,
    [staleAfterMs, JSON.stringify(note)]
  );
  return result.rows.map((row) => row.id);
}

export async function getCrawlRun(id: string): Promise<CrawlRun | null> {
  const pool = getPool();
  const result = await pool.query(`SELECT * FROM "CrawlRun" WHERE id = $1`, [id]);
  return result.rows[0] ?? null;
}

/** Do not run fallback collection or report success on missing activity. */
export async function getRecordedCrawlRun(id: string): Promise<CrawlRun> {
  const run = await getCrawlRun(id);
  if (!run || run.campLog.length !== run.processedCamps) throw new Error('Incomplete run activity');
  return run;
}

/** Apply the community filter before the limit, including every target of a run. */
export async function getRecentCrawlRuns(limit: number, communities?: string[], highlightId?: string): Promise<CrawlRun[]> {
  const scope = communities ? `WHERE cardinality(r."campIds") > 0 AND NOT EXISTS (
    SELECT 1 FROM unnest(r."campIds") AS target(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM "Camp" c WHERE c.id = target.id AND c."communitySlug" = ANY($3::text[])
    )
  )` : '';
  const result = await getPool().query<CrawlRun>(
    `SELECT r.* FROM "CrawlRun" r ${scope}
     ORDER BY (r.id = $2) DESC, r."startedAt" DESC LIMIT $1`,
    communities ? [limit, highlightId ?? null, communities] : [limit, highlightId ?? null],
  );
  return result.rows;
}

export async function appendCrawlError(
  id: string,
  entry: { campId: string; error: string; url: string }
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE "CrawlRun" SET "errorLog" = "errorLog" || $1::jsonb WHERE id = $2`,
    [JSON.stringify([entry]), id]
  );
}

export async function appendCrawlLog(
  id: string,
  entry: CrawlCampLogEntry
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE "CrawlRun" SET "campLog" = "campLog" || $1::jsonb WHERE id = $2`,
    [JSON.stringify([entry]), id]
  );
}
