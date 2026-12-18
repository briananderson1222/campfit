import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';

type Db = Pick<PoolClient, 'query'>;

export type RecordWaiting = {
  /** Open staff flags on this record. Their notes stay in the flags panel. */
  flags: number;
  /** Pending corrections sent about this camp, oldest first. Always empty for a provider. */
  corrections: { id: string; type: string; createdAt: string; provider: boolean }[];
};

/**
 * What is waiting on a person for one record besides proposed changes. The
 * record page has already checked that the viewer may open this record, so
 * this reads by id alone. One round trip.
 */
export async function recordWaiting(
  entityType: 'CAMP' | 'PROVIDER',
  entityId: string,
  db: Db = getPool(),
): Promise<RecordWaiting> {
  const { rows } = await db.query<RecordWaiting>(
    `SELECT
       (SELECT count(*)::int FROM "ReviewFlag" f
         WHERE f."entityType"=($1::text)::"AdminEntityType" AND f."entityId"=$2 AND f.status='OPEN') AS flags,
       CASE WHEN $1::text='CAMP' THEN coalesce((SELECT json_agg(json_build_object(
           'id', r.id, 'type', r.type::text, 'createdAt', r."createdAt", 'provider', r."listingAccess" IS NOT NULL)
           ORDER BY r."createdAt", r.id)
         FROM "CampReport" r WHERE r."campId"=$2 AND r.status='PENDING'), '[]'::json)
       ELSE '[]'::json END AS corrections`,
    [entityType, entityId],
  );
  return rows[0] ?? { flags: 0, corrections: [] };
}
