import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';

// The record of links staff handed over (migration 045). One row per link per
// request. A link the website could not finish waits as `queued` for the
// browser crawler (scripts/intake-links.ts), which settles the same row.

export type IntakeStatus = 'added' | 'listed' | 'queued' | 'failed';

/** What the intake found, in the same shape the link route answers with. */
export type IntakeOutcome = {
  pageKind?: 'camp' | 'listing';
  providerName?: string;
  providerCreated?: boolean;
  createdCamps?: { id: string; name: string; url: string }[];
  skippedCamps?: { name: string; campId?: string; listedAs?: string }[];
  incomplete?: boolean;
};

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

export type IntakeCampState = 'review' | 'read' | 'failed' | 'waiting';

export type IntakeRow = {
  id: string;
  url: string;
  area: string;
  status: IntakeStatus;
  detail: string | null;
  provider: string | null;
  providerName: string | null;
  run: string | null;
  browser: boolean;
  submitted: string;
  outcome: IntakeOutcome;
  /** How the first crawl of each drafted camp went. */
  camps: { id: string; name: string; state: IntakeCampState; proposal: string | null; archived: boolean }[];
};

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

export type IntakeScore = { links: number; added: number; listed: number; queued: number; failed: number; camps: number; review: number; read: number; campFailed: number; waiting: number };

/** One line of arithmetic over the rows, for the report and the page. */
export function scoreIntake(rows: Pick<IntakeRow, 'status' | 'camps'>[]): IntakeScore {
  const score: IntakeScore = { links: rows.length, added: 0, listed: 0, queued: 0, failed: 0, camps: 0, review: 0, read: 0, campFailed: 0, waiting: 0 };
  for (const row of rows) {
    score[row.status] += 1;
    for (const camp of row.camps) {
      if (camp.archived) continue;
      score.camps += 1;
      if (camp.state === 'failed') score.campFailed += 1;
      else score[camp.state] += 1;
    }
  }
  return score;
}
