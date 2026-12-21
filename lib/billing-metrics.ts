// Premium counts for staff (docs/billing.md#admin-counts). Aggregates only:
// no account, customer or Stripe ID leaves this function. Each count reads
// rows keyed by Stripe object ID, so repeated or retried events count once.
import { getPool } from '@/lib/db';

export type BillingMetrics = {
  /** Accounts with an active or trialing subscription at a CampFit price. */
  active: number;
  /** Accounts whose subscription is past_due or unpaid and who have no active one. */
  pastDue: number;
  /** Accounts with a paid, unexpired season pass. */
  season: number;
  /** Accounts that first gained paid Premium in the last 30 days: a subscription first seen active or trialing, or a season pass paid and not refunded or disputed. */
  activated30d: number;
  /** Subscription renewal invoices (billing_reason subscription_cycle) paid in the last 30 days. */
  renewed30d: number;
  /** Subscriptions that had been active and ended in the last 30 days. */
  canceled30d: number;
  /** Subscription invoices whose first failed payment was in the last 30 days. */
  failed30d: number;
  /**
   * Stripe events received in the last 30 days whose latest attempt threw, or
   * whose handler stopped mid-run and whose lease lapsed. One per event ID; a
   * successful retry clears it.
   */
  syncFailed30d: number;
  /** Stripe events received in the last 30 days set aside unapplied (unknown customer, checkout, price or mode). */
  syncQuarantined30d: number;
};

export const BILLING_METRICS_SQL = `
  WITH active AS (
    SELECT DISTINCT "userId" FROM "BillingSubscription"
    WHERE "allowedPrice" AND status IN ('active','trialing')
  )
  SELECT
    (SELECT count(*) FROM active)::int AS active,
    (SELECT count(DISTINCT "userId") FROM "BillingSubscription"
      WHERE "allowedPrice" AND status IN ('past_due','unpaid')
        AND "userId" NOT IN (SELECT "userId" FROM active))::int AS "pastDue",
    (SELECT count(DISTINCT "userId") FROM "BillingSeasonPass"
      WHERE status = 'paid' AND "endsAt" > now())::int AS season,
    (SELECT count(DISTINCT "userId") FROM (
      SELECT "userId" FROM "BillingSubscription" WHERE "allowedPrice" AND "activatedAt" >= now() - interval '30 days'
      UNION
      SELECT "userId" FROM "BillingSeasonPass" WHERE status = 'paid' AND "paidAt" >= now() - interval '30 days'
    ) a)::int AS "activated30d",
    (SELECT count(*) FROM "BillingInvoice"
      WHERE reason = 'subscription_cycle' AND "paidAt" >= now() - interval '30 days')::int AS "renewed30d",
    (SELECT count(*) FROM "BillingSubscription"
      WHERE "allowedPrice" AND "activatedAt" IS NOT NULL AND "endedAt" >= now() - interval '30 days')::int AS "canceled30d",
    (SELECT count(*) FROM "BillingInvoice" WHERE "failedAt" >= now() - interval '30 days')::int AS "failed30d",
    (SELECT count(*) FROM "BillingEvent" WHERE "receivedAt" >= now() - interval '30 days'
      AND (outcome = 'failed' OR (outcome = 'pending' AND "leaseUntil" < now())))::int AS "syncFailed30d",
    (SELECT count(*) FROM "BillingEvent" WHERE "receivedAt" >= now() - interval '30 days'
      AND outcome = 'quarantined')::int AS "syncQuarantined30d"
`;

export async function billingMetrics(): Promise<BillingMetrics> {
  const { rows } = await getPool().query<BillingMetrics>(BILLING_METRICS_SQL);
  return rows[0];
}
