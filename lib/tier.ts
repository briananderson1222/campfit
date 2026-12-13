import { getPool } from "@/lib/db";

export type UserTier = "FREE" | "PREMIUM";

export async function getUserTier(userId: string): Promise<UserTier> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT tier FROM "User" WHERE id = $1`,
    [userId]
  );
  return (result.rows[0]?.tier as UserTier) ?? "FREE";
}

export const FREE_SAVE_LIMIT = 5;
export const REFERRAL_SAVE_LIMIT = 10;

export async function savePlan(userId: string, db: Pick<import('pg').PoolClient, 'query'> = getPool()) {
  const result = await db.query(
    `SELECT tier, EXISTS (
       SELECT 1 FROM "ParentReferral" r WHERE r."qualifiedAt" IS NOT NULL
         AND (r."recipientId" = u.id OR r."inviterId" = u.id)
     ) AS rewarded FROM "User" u WHERE u.id = $1`, [userId]);
  const row = result.rows[0];
  return {
    isPremium: row?.tier === 'PREMIUM',
    freeSaveLimit: row?.rewarded ? REFERRAL_SAVE_LIMIT : FREE_SAVE_LIMIT,
  };
}
