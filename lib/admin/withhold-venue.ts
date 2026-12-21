import type { Pool } from 'pg';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { streetAddress, WITHHELD_VENUE } from '@/lib/venue';
import type { AdminAccess } from './access';
import { updateLockedCampFields } from './camp-repository';
import type { FixResult } from './catalog-fixes';
import { LOCATION_FIELDS } from './catalog-venues';
import { lockCampForClaimWrites } from './unreviewed-change';

/**
 * Record that a provider tells only enrolled families where the camp meets.
 * A hand edit by `actor` through the audited writer. It never replaces a
 * street address, and it stops for a changed listing, a pending location
 * review or a provider who manages the listing.
 */
export async function withholdVenue(
  actor: Pick<AdminAccess, 'email' | 'isAdmin' | 'communities'>,
  campId: string,
  shown: string,
  db: Pick<Pool, 'connect'> = getPool(),
): Promise<FixResult> {
  if (!campId || campId.length > 200 || !shown || shown.length > 64) return { status: 'invalid' };
  const client = await db.connect();
  const stop = async (status: FixResult['status']) => {
    await client.query('ROLLBACK');
    return { status };
  };
  try {
    await client.query('BEGIN');
    await lockCampForClaimWrites(client, campId);
    const { rows: [camp] } = await client.query<{ area: string; address: string | null; updated: string; held: boolean }>(
      `SELECT c."communitySlug" area, c.address, c."updatedAt"::text updated,
         EXISTS (SELECT FROM "ListingAccess" a WHERE a.camp=c.id AND a.closed IS NULL) OR
         EXISTS (SELECT FROM "CampChangeProposal" p WHERE p."campId"=c.id AND p.status='PENDING'
           AND jsonb_typeof(p."proposedChanges")='object' AND p."proposedChanges" ?| $2) held
       FROM "Camp" c WHERE c.id=$1 AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL} FOR UPDATE OF c`,
      [campId, LOCATION_FIELDS],
    );
    if (!camp) return await stop('missing');
    if (!actor.isAdmin && !actor.communities.includes(camp.area)) return await stop('forbidden');
    if (camp.updated !== shown || streetAddress(camp.address)) return await stop('stale');
    if (camp.held) return await stop('held');
    await updateLockedCampFields(client, campId, [['address', WITHHELD_VENUE]], actor.email);
    await client.query('COMMIT');
    return { status: 'applied' };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if ((error as { code?: string })?.code === '55P03') return { status: 'stale' };
    throw error;
  } finally {
    client.release();
  }
}
