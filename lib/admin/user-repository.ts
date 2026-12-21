import { getPool } from '@/lib/db';
import { ENTITLED_STATUSES } from '@/lib/billing-access';

/** Where an account's Premium comes from; more than one can be true. */
export type PremiumAccess = { subscription: boolean; season: boolean; complimentary: boolean };

const ENTITLED_SQL = ENTITLED_STATUSES.map(status => `'${status}'`).join(',');
/** SQL: the account at `userRef` has a subscription granting Premium now. */
const paidSubscriptionSql = (userRef: string) => `EXISTS (SELECT 1 FROM "BillingSubscription" bs
  WHERE bs."userId" = ${userRef} AND bs."allowedPrice" AND bs.status IN (${ENTITLED_SQL}))`;

export type AdminUserProfile = {
  id: string;
  name?: string;
  tier: 'FREE' | 'PREMIUM' | null;
  premium: PremiumAccess;
  isAdmin: boolean;
  assignments: Array<{ communitySlug: string; role: 'ADMIN' | 'MODERATOR' }>;
  savedCount: number;
};

export async function getAdminUserProfiles(): Promise<AdminUserProfile[]> {
  const { rows } = await getPool().query<AdminUserProfile>(
    `SELECT u.id, u.tier, u."isAdmin", u.name,
      json_build_object(
        -- A billing-granted tier without a synced row is a subscriber from before billing sync.
        'subscription', ${paidSubscriptionSql('u.id')} OR (u.tier = 'PREMIUM' AND u."premiumFromBilling"),
        'season', EXISTS (SELECT 1 FROM "BillingSeasonPass" bsp
          WHERE bsp."userId" = u.id AND bsp.status = 'paid' AND bsp."endsAt" > now()),
        'complimentary', u.tier = 'PREMIUM' AND NOT u."premiumFromBilling"
      ) AS premium,
      COALESCE(
        json_agg(
          json_build_object('communitySlug', cma."communitySlug", 'role', cma.role)
        ) FILTER (WHERE cma.id IS NOT NULL),
        '[]'::json
      ) AS assignments,
      COALESCE((SELECT COUNT(*) FROM "SavedCamp" sc WHERE sc."userId" = u.id), 0)::int AS "savedCount"
     FROM "User" u
     LEFT JOIN "CommunityModeratorAssignment" cma ON cma."userId" = u.id
     GROUP BY u.id`
  );
  return rows;
}

/** The profile write also serializes concurrent assignment replacements for this user. */
export async function updateAdminUser(
  userId: string,
  patch: { email: string; tier?: 'FREE' | 'PREMIUM'; isAdmin?: boolean; communities?: string[] },
  actor: string,
): Promise<boolean> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO "User" (id, email, tier, "isAdmin")
       SELECT $1, COALESCE(NULLIF($2, ''), (SELECT email FROM "User" WHERE id = $1)),
              COALESCE($3::"UserTier", 'FREE'), COALESCE($4::boolean, false)
       WHERE $2 <> '' OR EXISTS (SELECT 1 FROM "User" WHERE id = $1)
       ON CONFLICT (id) DO UPDATE SET
         -- Staff grant or remove complimentary Premium only (docs/billing.md).
         -- A grant to a subscriber outlasts the subscription. Removing it, or
         -- "Free" on a payer, leaves the tier with the paid subscription.
         tier = CASE WHEN $3 = 'FREE' AND ("User"."premiumFromBilling" OR ${paidSubscriptionSql('"User".id')})
                     THEN "User".tier ELSE COALESCE($3::"UserTier", "User".tier) END,
         "premiumFromBilling" = CASE WHEN $3 = 'PREMIUM' THEN false
                     WHEN $3 = 'FREE' AND ${paidSubscriptionSql('"User".id')} THEN true
                     ELSE "User"."premiumFromBilling" END,
         "isAdmin" = COALESCE($4, "User"."isAdmin"), "updatedAt" = now()`,
      [userId, patch.email, patch.tier, patch.isAdmin],
    );
    if (result.rowCount && patch.communities !== undefined) {
      await client.query(
        `DELETE FROM "CommunityModeratorAssignment"
         WHERE "userId" = $1 AND role = 'MODERATOR' AND "communitySlug" <> ALL($2::text[])`,
        [userId, patch.communities],
      );
      await client.query(
        `INSERT INTO "CommunityModeratorAssignment" ("userId", "communitySlug", role, "createdBy")
         SELECT $1, slug, 'MODERATOR', $3 FROM unnest($2::text[]) AS slug
         ON CONFLICT ("userId", "communitySlug") DO NOTHING`,
        [userId, patch.communities, actor],
      );
    }
    await client.query('COMMIT');
    return result.rowCount === 1;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
