import type { PoolClient } from 'pg';
import { getPool } from "@/lib/db";
import { premiumSql } from '@/lib/billing-access';
import { previewActive, previewPhase, type PreviewPhase } from '@/lib/registration-preview';
import { freeSaveLimitFor } from './save-limits';

export type UserTier = "FREE" | "PREMIUM";

type Db = Pick<PoolClient, 'query'>;

/**
 * Effective tier for a signed-in account: its own Premium (lib/billing-access.ts)
 * or the registration preview (lib/registration-preview.ts). The preview needs
 * no "User" row and writes nothing, so it ends on its date by itself.
 */
export async function getUserTier(userId: string, db: Db = getPool(), now = new Date()): Promise<UserTier> {
  if (previewActive(now)) return "PREMIUM";
  const result = await db.query(
    `SELECT ${premiumSql('u')} AS premium FROM "User" u WHERE u.id = $1`,
    [userId]
  );
  return result.rows[0]?.premium ? "PREMIUM" : "FREE";
}

export { FREE_SAVE_LIMIT, REFERRAL_BONUS, MAX_FREE_SAVE_LIMIT, MAX_REWARDED_CONNECTIONS, freeSaveLimitFor, rewardProgress } from './save-limits';

/** Qualified referral connections for `alias`."id": distinct other accounts, either direction. */
export function connectionsSql(alias: string) {
  return `(SELECT count(DISTINCT CASE WHEN r."recipientId" = ${alias}.id THEN r."inviterId" ELSE r."recipientId" END)
    FROM "ParentReferral" r WHERE r."qualifiedAt" IS NOT NULL
      AND (r."recipientId" = ${alias}.id OR r."inviterId" = ${alias}.id))::int`;
}

export type SavePlan = {
  /** Effective Premium now: the account's own, or the registration preview. */
  isPremium: boolean;
  /** Premium from a subscription, season pass or complimentary grant, preview aside. */
  ownPremium: boolean;
  /** Premium only because of the registration preview. */
  preview: boolean;
  previewPhase: PreviewPhase;
  /** The referral-earned free limit, unchanged by the preview. */
  freeSaveLimit: number;
};

/** For a signed-in account (userId from auth); works before its first local row exists. */
export async function savePlan(userId: string, db: Db = getPool(), now = new Date()): Promise<SavePlan> {
  const result = await db.query(
    `SELECT ${premiumSql('u')} AS premium, ${connectionsSql('u')} AS connections
     FROM "User" u WHERE u.id = $1`, [userId]);
  const row = result.rows[0];
  const ownPremium = row?.premium === true;
  const phase = previewPhase(now);
  const preview = !ownPremium && phase === 'active';
  return {
    isPremium: ownPremium || preview,
    ownPremium,
    preview,
    previewPhase: phase,
    freeSaveLimit: freeSaveLimitFor(Number(row?.connections ?? 0)),
  };
}
