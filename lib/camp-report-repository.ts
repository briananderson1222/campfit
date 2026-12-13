import type { ReportType } from '@/lib/camp-report';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';

export async function createCampReport(
  campId: string,
  userId: string,
  userEmail: string | undefined,
  type: ReportType,
  description: string,
): Promise<boolean> {
  // Check visibility at submission, even if the listing was open before a staff edit.
  const { rowCount } = await getPool().query(
    `INSERT INTO "CampReport" ("campId", "userId", "userEmail", type, description)
     SELECT c.id, $2, $3, $4, $5 FROM "Camp" c WHERE c.id = $1 AND ${PUBLIC_CAMP_SQL}`,
    [campId, userId, userEmail, type, description]
  );
  return rowCount === 1;
}
