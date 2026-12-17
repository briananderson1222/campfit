import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import type { IntakeOutcome, IntakeRow, IntakeStatus } from './link-intake-report';

export { scoreIntake } from './link-intake-report';
export type { IntakeCampState, IntakeOutcome, IntakeRow, IntakeScore, IntakeStatus } from './link-intake-report';

// The record of links staff handed over (migration 045). One row per link per
// request. A link the website could not finish waits as `queued` for the
// browser crawler (scripts/intake-links.ts), which settles the same row.

export type IntakeRecord = {
  url: string;
  area: string;
  actor: string;
  status: IntakeStatus;
  detail?: string | null;
  provider?: string | null;
  run?: string | null;
  outcome?: IntakeOutcome;
  browser?: boolean;
};

type Queryable = Pick<PoolClient, 'query'>;

/** Records a link. A link already waiting for the browser is not queued twice. */
export async function recordIntake(record: IntakeRecord, executor: Queryable = getPool()): Promise<string | null> {
  const { rows } = await executor.query<{ id: string }>(
    `INSERT INTO "LinkIntake" (url, area, actor, status, detail, provider, run, outcome, browser, finished)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, CASE WHEN $4 = 'queued' THEN NULL ELSE clock_timestamp() END)
     ON CONFLICT (area, url) WHERE status = 'queued' DO NOTHING
     RETURNING id`,
    [record.url, record.area, record.actor, record.status, record.detail ?? null, record.provider ?? null,
      record.run ?? null, JSON.stringify(record.outcome ?? {}), record.browser === true],
  );
  return rows[0]?.id ?? null;
}

export async function setIntakeRun(id: string, run: string, executor: Queryable = getPool()) {
  await executor.query(`UPDATE "LinkIntake" SET run = $2 WHERE id = $1`, [id, run]);
}

/** The oldest links waiting for a browser. */
export async function waitingLinks(limit: number, executor: Queryable = getPool()) {
  const { rows } = await executor.query<{ id: string; url: string; area: string; actor: string }>(
    `SELECT id, url, area, actor FROM "LinkIntake" WHERE status = 'queued' ORDER BY submitted LIMIT $1`,
    [limit],
  );
  return rows;
}

/** The browser crawler's answer for a waiting link. */
export async function settleIntake(
  id: string,
  result: Pick<IntakeRecord, 'status' | 'detail' | 'provider' | 'run' | 'outcome'>,
  executor: Queryable = getPool(),
) {
  await executor.query(
    `UPDATE "LinkIntake" SET status = $2, detail = $3, provider = $4, run = $5, outcome = $6::jsonb,
            browser = true, finished = clock_timestamp()
      WHERE id = $1 AND status = 'queued'`,
    [id, result.status, result.detail ?? null, result.provider ?? null, result.run ?? null, JSON.stringify(result.outcome ?? {})],
  );
}

/**
 * Recent links with how each drafted camp fared: details waiting for review,
 * read with nothing to review, tried and failed, or not tried yet.
 */
export async function recentIntake(areas: string[] | undefined, limit = 40, executor: Queryable = getPool()): Promise<IntakeRow[]> {
  const { rows } = await executor.query<IntakeRow>(
    `SELECT i.id, i.url, i.area, i.status, i.detail, i.provider, p.name AS "providerName", i.run, i.browser,
            i.submitted, i.outcome,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'id', c.id, 'name', c.name, 'archived', c."archivedAt" IS NOT NULL,
                'proposal', review.id,
                'state', CASE WHEN review.id IS NOT NULL THEN 'review'
                              WHEN c."lastCrawledAt" IS NOT NULL THEN 'read'
                              WHEN c."lastCrawlAttemptAt" IS NOT NULL THEN 'failed'
                              ELSE 'waiting' END) ORDER BY c.name)
                FROM jsonb_array_elements(COALESCE(i.outcome->'createdCamps', '[]'::jsonb)) made
                JOIN "Camp" c ON c.id = made->>'id'
                LEFT JOIN LATERAL (
                  SELECT r.id FROM "CampChangeProposal" r
                   WHERE r."campId" = c.id AND r.status = 'PENDING' ORDER BY r."createdAt" DESC LIMIT 1
                ) review ON true
            ), '[]'::jsonb) AS camps
       FROM "LinkIntake" i
       LEFT JOIN "Provider" p ON p.id = i.provider
      WHERE ($1::text[] IS NULL OR i.area = ANY($1::text[]))
      ORDER BY i.submitted DESC
      LIMIT $2`,
    [areas ?? null, limit],
  );
  return rows;
}
