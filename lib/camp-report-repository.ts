import { createHash, randomUUID } from 'node:crypto';
import type { ReportType } from '@/lib/camp-report';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';

export async function createCampReport(
  campId: string,
  userId: string,
  userEmail: string | undefined,
  type: ReportType,
  description: string,
  submissionId?: string,
): Promise<boolean> {
  // Only an exact retry from this account can reuse a report, including after staff close it.
  const id = submissionId
    ? createHash('sha256').update(JSON.stringify([userId, campId, submissionId, type, description])).digest('hex')
    : randomUUID();
  // Return visibility even on a concurrent duplicate. Never update an existing decision.
  const { rowCount } = await getPool().query(
    `WITH visible AS (
       SELECT c.id FROM "Camp" c WHERE c.id = $1 AND ${PUBLIC_CAMP_SQL}
     ), submitted AS (
       INSERT INTO "CampReport" ("campId", "userId", "userEmail", type, description, id)
       SELECT id, $2, $3, $4, $5, $6 FROM visible
       ON CONFLICT (id) DO NOTHING
     )
     SELECT id FROM visible`,
    [campId, userId, userEmail, type, description, id]
  );
  return rowCount === 1;
}
