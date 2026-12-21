/**
 * Admin growth funnels (docs/growth-analytics.md). Two kinds of figures, never
 * mixed up:
 * - verified: read from CampFit's own records (ParentInvite, ParentReferral,
 *   billing). Distinct accounts or subscriptions; a browser cannot add to them.
 * - browser: daily totals of allowlisted steps ("GrowthActivity"). Attempts,
 *   not people. Missing for DNT, GPC, declined analytics and blocked requests;
 *   a browser repeating a step within 30 minutes counts once per server.
 * Only counts leave this module: no account, email, code or Stripe identifier.
 */
import { getPool } from '@/lib/db';
import { billingMetrics } from '@/lib/billing-metrics';
import { growthTotals } from '@/lib/growth-store';
import { MAX_REWARDED_CONNECTIONS, REFERRAL_BONUS } from '@/lib/save-limits';

export const GROWTH_WINDOW_DAYS = 30;

export type ReferralOutcomes = {
  links: number;
  signups: number;
  /** null until migration 068 dates new referrals; older rows count only in all-time totals. */
  signups30d: number | null;
  qualified: number;
  qualified30d: number;
  pending: number;
  inviters: number;
  inviters30d: number;
  repeatInviters: number;
  repeatInviters30d: number;
  rewardedAccounts: number;
  cappedAccounts: number;
  bonusSaves: number;
};

export async function referralOutcomes(): Promise<ReferralOutcomes> {
  const db = getPool();
  const { rows: [row] } = await db.query(`
    WITH q AS (SELECT "inviterId", "recipientId", "qualifiedAt" FROM "ParentReferral" WHERE "qualifiedAt" IS NOT NULL),
    conn AS (
      SELECT id, count(DISTINCT other) AS n FROM (
        SELECT "inviterId" AS id, "recipientId" AS other FROM q
        UNION ALL SELECT "recipientId", "inviterId" FROM q) x GROUP BY id),
    inv AS (SELECT "inviterId", count(*) AS n FROM q GROUP BY "inviterId")
    SELECT
      (SELECT count(*) FROM "ParentInvite")::int AS links,
      (SELECT count(*) FROM "ParentReferral")::int AS signups,
      (SELECT count(*) FROM q)::int AS qualified,
      (SELECT count(*) FROM q WHERE "qualifiedAt" >= now() - make_interval(days => $1))::int AS "qualified30d",
      (SELECT count(*) FROM "ParentReferral" WHERE "qualifiedAt" IS NULL)::int AS pending,
      (SELECT count(*) FROM inv)::int AS inviters,
      (SELECT count(DISTINCT "inviterId") FROM q WHERE "qualifiedAt" >= now() - make_interval(days => $1))::int AS "inviters30d",
      (SELECT count(*) FROM inv WHERE n >= 2)::int AS "repeatInviters",
      (SELECT count(DISTINCT a."inviterId") FROM q a WHERE a."qualifiedAt" >= now() - make_interval(days => $1)
         AND EXISTS (SELECT FROM q b WHERE b."inviterId" = a."inviterId" AND b."qualifiedAt" < a."qualifiedAt"))::int AS "repeatInviters30d",
      (SELECT count(*) FROM conn)::int AS "rewardedAccounts",
      (SELECT count(*) FROM conn WHERE n >= $2)::int AS "cappedAccounts",
      (SELECT coalesce(sum(least(n, $2)), 0) FROM conn)::int * $3 AS "bonusSaves"
  `, [GROWTH_WINDOW_DAYS, MAX_REWARDED_CONNECTIONS, REFERRAL_BONUS]);
  let signups30d: number | null = null;
  try {
    const { rows: [recent] } = await db.query(
      `SELECT count(*)::int AS n FROM "ParentReferral" WHERE "createdAt" >= now() - make_interval(days => $1)`, [GROWTH_WINDOW_DAYS]);
    signups30d = recent.n;
  } catch (error) {
    if ((error as { code?: string }).code !== '42703') throw error;
  }
  return { ...row, signups30d } as ReferralOutcomes;
}

export type BillingOutcomes = Awaited<ReturnType<typeof billingMetrics>>;

/** Everything the admin growth section shows. A source that fails reads as unavailable, not zero. */
export async function growthMetrics() {
  const [referrals, signals, billing] = await Promise.all([
    referralOutcomes(),
    growthTotals(GROWTH_WINDOW_DAYS),
    billingMetrics().catch(() => null),
  ]);
  return { referrals, signals, billing, days: GROWTH_WINDOW_DAYS };
}

export type GrowthMetrics = Awaited<ReturnType<typeof growthMetrics>>;
