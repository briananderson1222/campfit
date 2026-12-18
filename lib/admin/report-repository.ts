import { getPool } from '@/lib/db';
import { pickupReport } from './provider-attention';
import type { CampReport } from './review-repository';

export async function updateCampReportReview(
  reportId: string,
  status: 'REVIEWED' | 'DISMISSED',
  adminNotes: string | null,
  reviewer?: string,
): Promise<number | null> {
  const { rowCount } = await getPool().query(
    `UPDATE "CampReport" SET status = $1, "adminNotes" = $2, "updatedAt" = now() WHERE id = $3 AND status = 'PENDING'
       AND NOT EXISTS (SELECT FROM "ListingAccess" a WHERE a.id="CampReport"."listingAccess" AND a.member=$4)`,
    [status, adminNotes, reportId, reviewer??null]
  );
  return rowCount;
}

// Undefined scope means a site admin. An empty list matches nothing.
const scoped = `r.status='PENDING' AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))`;

/** Open corrections in scope, for the Corrections tab. Ignores list filters. */
export async function getPendingReportCount(communitySlugs?: string[]): Promise<number> {
  const { rows } = await getPool().query<{ total: number }>(
    `SELECT count(*)::int AS total FROM "CampReport" r JOIN "Camp" c ON c.id=r."campId" WHERE ${scoped}`,
    [communitySlugs ?? null],
  );
  return rows[0].total;
}

/**
 * One open correction for a direct link. Null when it is unknown, already
 * closed or outside the caller's communities, so the caller shows the list.
 * Same row shape as getPendingReports.
 */
export async function getPendingReport(id: string, communitySlugs?: string[]): Promise<CampReport | null> {
  const { rows } = await getPool().query<CampReport>(
    `SELECT r.*, ${pickupReport} AS pickup, c.name AS "campName", c.slug AS "campSlug", c."communitySlug"
     FROM "CampReport" r JOIN "Camp" c ON c.id=r."campId"
     WHERE ${scoped} AND r.id::text=$2`,
    [communitySlugs ?? null, id],
  );
  return rows[0] ?? null;
}
