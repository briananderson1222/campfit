import { getPool } from '@/lib/db';
import { resolvePgConfig } from '@/lib/db-config';
import { PUBLIC_CAMP_SQL, PUBLIC_NAME_SQL } from '@/lib/public-camp';
import type { GuideOpeningListing } from './january-registration';

/**
 * Fetch live registration opening fields for published camps referenced by a
 * guide. Uses a parameterised slug list and applies PUBLIC_CAMP_SQL so
 * archived, unpublished or unnamed records are excluded.
 */
export async function getGuideCampOpenings(
  slugs: readonly string[],
): Promise<GuideOpeningListing[]> {
  if (!slugs.length || !resolvePgConfig()) return [];
  const pool = getPool();
  const result = await pool.query<GuideOpeningListing>(
    `SELECT
       c."slug",
       ${PUBLIC_NAME_SQL} AS name,
       c."communitySlug",
       c."registrationOpenDate"::text AS "registrationOpenDate",
       c."registrationOpenTime",
       c."registrationStatus"
     FROM "Camp" c
     WHERE ${PUBLIC_CAMP_SQL}
       AND c."slug" = ANY($1::text[])
     ORDER BY c."registrationOpenDate" ASC NULLS LAST, c."slug" ASC`,
    [slugs],
  );
  return result.rows;
}
