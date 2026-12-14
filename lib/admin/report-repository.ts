import { getPool } from '@/lib/db';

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
