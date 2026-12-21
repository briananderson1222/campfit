// Billing state in Postgres (prisma/migrations/067_billing.sql). Only the
// billing modules call this; the rest of the app reads premiumSql().
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import type { BillingPlan } from '@/lib/billing-config';

export type Db = Pick<PoolClient, 'query'>;

export type BillingUser = {
  id: string;
  tier: 'FREE' | 'PREMIUM';
  premiumFromBilling: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
};

export type SubscriptionRow = {
  id: string;
  userId: string;
  customerId: string;
  priceId: string | null;
  allowedPrice: boolean;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  cancelAt: Date | null;
  endedAt: Date | null;
  startedAt: Date;
};

export type CheckoutRow = {
  id: string;
  userId: string;
  plan: BillingPlan;
  priceId: string;
  customerId: string;
  seasonEndsAt: Date | null;
  sessionId: string | null;
  url: string | null;
  status: 'open' | 'complete' | 'expired' | 'failed';
  expiresAt: Date | null;
};

export type SeasonPassRow = {
  id: string;
  userId: string;
  status: 'paid' | 'refunded' | 'disputed';
  endsAt: Date;
  paymentIntentId: string | null;
};

/**
 * Run `fn` in one transaction holding this account's billing lock, so
 * Checkout creation and webhook syncs for one account never interleave. The
 * lock is held while `fn` reads Stripe; that is what keeps an older read from
 * overwriting a newer one. It is a transaction-scoped lock, which is safe
 * behind Supabase's transaction pooler (port 6543) and ends with the
 * transaction. `fn` must not open its own transaction. Every write Stripe sees
 * inside `fn` must use an idempotency key that a retry after rollback repeats.
 */
export async function withBillingLock<T>(userId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('campfit-billing:' || $1::text, 0))`, [userId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const USER_COLUMNS = `id, tier, "premiumFromBilling", "stripeCustomerId", "stripeSubscriptionId"`;

export async function getBillingUser(userId: string, db: Db = getPool()): Promise<BillingUser | null> {
  const { rows } = await db.query<BillingUser>(`SELECT ${USER_COLUMNS} FROM "User" WHERE id = $1`, [userId]);
  return rows[0] ?? null;
}

export async function findUserByCustomer(customerId: string, db: Db = getPool()): Promise<BillingUser | null> {
  const { rows } = await db.query<BillingUser>(
    `SELECT ${USER_COLUMNS} FROM "User" WHERE "stripeCustomerId" = $1`, [customerId]);
  return rows[0] ?? null;
}

/** Binds a customer once. Returns false if the account already has a different one. */
export async function bindCustomer(userId: string, customerId: string, db: Db): Promise<boolean> {
  const { rows } = await db.query<{ stripeCustomerId: string }>(
    `UPDATE "User" SET "stripeCustomerId" = COALESCE("stripeCustomerId", $2)
     WHERE id = $1 RETURNING "stripeCustomerId"`, [userId, customerId]);
  return rows[0]?.stripeCustomerId === customerId;
}

export async function upsertSubscription(row: SubscriptionRow, entitled: boolean, db: Db): Promise<void> {
  await db.query(
    `INSERT INTO "BillingSubscription" (id, "userId", "customerId", "priceId", "allowedPrice", status,
       "currentPeriodEnd", "cancelAtPeriodEnd", "cancelAt", "endedAt", "startedAt", "activatedAt", "syncedAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $12 THEN now() END, now())
     ON CONFLICT (id) DO UPDATE SET
       "userId" = EXCLUDED."userId", "customerId" = EXCLUDED."customerId", "priceId" = EXCLUDED."priceId",
       "allowedPrice" = EXCLUDED."allowedPrice", status = EXCLUDED.status,
       "currentPeriodEnd" = EXCLUDED."currentPeriodEnd", "cancelAtPeriodEnd" = EXCLUDED."cancelAtPeriodEnd",
       "cancelAt" = EXCLUDED."cancelAt", "endedAt" = EXCLUDED."endedAt", "startedAt" = EXCLUDED."startedAt",
       "activatedAt" = COALESCE("BillingSubscription"."activatedAt", EXCLUDED."activatedAt"),
       "syncedAt" = now()`,
    [row.id, row.userId, row.customerId, row.priceId, row.allowedPrice, row.status, row.currentPeriodEnd,
      row.cancelAtPeriodEnd, row.cancelAt, row.endedAt, row.startedAt, entitled && row.allowedPrice]);
}

/**
 * Stored subscriptions Stripe no longer lists for the account's customer (a
 * deleted customer, or one replaced) can no longer grant access: end them.
 */
export async function endMissingSubscriptions(userId: string, seenIds: string[], db: Db): Promise<void> {
  await db.query(
    `UPDATE "BillingSubscription" SET status = 'canceled', "endedAt" = COALESCE("endedAt", now()), "syncedAt" = now()
     WHERE "userId" = $1 AND id <> ALL($2::text[]) AND status NOT IN ('canceled','incomplete_expired')`,
    [userId, seenIds]);
}

export async function listSubscriptions(userId: string, db: Db = getPool()): Promise<SubscriptionRow[]> {
  const { rows } = await db.query<SubscriptionRow>(
    `SELECT id, "userId", "customerId", "priceId", "allowedPrice", status, "currentPeriodEnd",
       "cancelAtPeriodEnd", "cancelAt", "endedAt", "startedAt"
     FROM "BillingSubscription" WHERE "userId" = $1`, [userId]);
  return rows;
}

/**
 * Points the account at its current subscription and sets tier. Tier becomes
 * PREMIUM while a subscription is entitled. When none is, tier returns to FREE
 * only if billing granted it, so complimentary access is kept.
 */
export async function applySubscriptionAccess(userId: string, currentId: string | null, entitled: boolean, db: Db): Promise<void> {
  await db.query(
    `UPDATE "User" SET
       "stripeSubscriptionId" = $2,
       tier = CASE WHEN $3 THEN 'PREMIUM'::"UserTier" WHEN "premiumFromBilling" THEN 'FREE'::"UserTier" ELSE tier END,
       "premiumFromBilling" = CASE WHEN $3 THEN ("premiumFromBilling" OR tier = 'FREE') ELSE false END
     WHERE id = $1`, [userId, currentId, entitled]);
}

const CHECKOUT_COLUMNS = `id, "userId", plan, "priceId", "customerId", "seasonEndsAt", "sessionId", url, status, "expiresAt"`;

/** An open session for this account and plan that still has at least five minutes left. */
export async function findReusableCheckout(userId: string, plan: BillingPlan, priceId: string, db: Db): Promise<CheckoutRow | null> {
  const { rows } = await db.query<CheckoutRow>(
    `SELECT ${CHECKOUT_COLUMNS} FROM "BillingCheckout"
     WHERE "userId" = $1 AND plan = $2 AND "priceId" = $3 AND status = 'open'
       AND url IS NOT NULL AND "expiresAt" > now() + interval '5 minutes'
     ORDER BY "createdAt" DESC LIMIT 1`, [userId, plan, priceId]);
  return rows[0] ?? null;
}

/** Attempts that may still have a live Stripe session. */
export async function listLiveCheckouts(userId: string, db: Db): Promise<CheckoutRow[]> {
  const { rows } = await db.query<CheckoutRow>(
    `SELECT ${CHECKOUT_COLUMNS} FROM "BillingCheckout"
     WHERE "userId" = $1 AND status = 'open' ORDER BY "createdAt"`, [userId]);
  return rows;
}

/** Committed attempts so far; names the next attempt so a retry after rollback reuses its Stripe key. */
export async function countCheckouts(userId: string, db: Db): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "BillingCheckout" WHERE "userId" = $1`, [userId]);
  return rows[0]?.n ?? 0;
}

export async function insertOpenCheckout(row: Omit<CheckoutRow, 'status'>, db: Db): Promise<void> {
  await db.query(
    `INSERT INTO "BillingCheckout" (id, "userId", plan, "priceId", "customerId", "seasonEndsAt", "sessionId", url, "expiresAt", status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'open')`,
    [row.id, row.userId, row.plan, row.priceId, row.customerId, row.seasonEndsAt, row.sessionId, row.url, row.expiresAt]);
}

export async function findCheckoutBySession(sessionId: string, db: Db = getPool()): Promise<CheckoutRow | null> {
  const { rows } = await db.query<CheckoutRow>(
    `SELECT ${CHECKOUT_COLUMNS} FROM "BillingCheckout" WHERE "sessionId" = $1`, [sessionId]);
  return rows[0] ?? null;
}

export async function setCheckoutStatus(id: string, status: 'complete' | 'expired' | 'failed', db: Db): Promise<void> {
  await db.query(
    `UPDATE "BillingCheckout" SET status = $2,
       "completedAt" = CASE WHEN $2 = 'complete' THEN COALESCE("completedAt", now()) ELSE "completedAt" END
     WHERE id = $1 AND (status = 'open' OR (status = 'complete' AND $2 = 'failed'))`, [id, status]);
}

export async function upsertSeasonPass(pass: {
  id: string; userId: string; checkoutId: string; customerId: string; priceId: string;
  paymentIntentId: string | null; amount: number; currency: string; endsAt: Date;
}, db: Db): Promise<void> {
  await db.query(
    `INSERT INTO "BillingSeasonPass" (id, "userId", "checkoutId", "customerId", "priceId", "paymentIntentId",
       amount, currency, status, "endsAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'paid',$9)
     ON CONFLICT (id) DO UPDATE SET "paymentIntentId" = COALESCE("BillingSeasonPass"."paymentIntentId", EXCLUDED."paymentIntentId"),
       "syncedAt" = now()`,
    [pass.id, pass.userId, pass.checkoutId, pass.customerId, pass.priceId, pass.paymentIntentId,
      pass.amount, pass.currency, pass.endsAt]);
}

export async function findSeasonPassByPaymentIntent(paymentIntentId: string, db: Db = getPool()): Promise<SeasonPassRow | null> {
  const { rows } = await db.query<SeasonPassRow>(
    `SELECT id, "userId", status, "endsAt", "paymentIntentId" FROM "BillingSeasonPass" WHERE "paymentIntentId" = $1`,
    [paymentIntentId]);
  return rows[0] ?? null;
}

export async function setSeasonPassStatus(id: string, status: SeasonPassRow['status'], db: Db): Promise<void> {
  await db.query(
    `UPDATE "BillingSeasonPass" SET status = $2, "syncedAt" = now(),
       "revokedAt" = CASE WHEN $2 = 'paid' THEN NULL ELSE COALESCE("revokedAt", now()) END
     WHERE id = $1`, [id, status]);
}

export async function activeSeasonPass(userId: string, db: Db = getPool()): Promise<SeasonPassRow | null> {
  const { rows } = await db.query<SeasonPassRow>(
    `SELECT id, "userId", status, "endsAt", "paymentIntentId" FROM "BillingSeasonPass"
     WHERE "userId" = $1 AND status = 'paid' AND "endsAt" > now()
     ORDER BY "endsAt" DESC LIMIT 1`, [userId]);
  return rows[0] ?? null;
}

export async function recordInvoice(invoice: {
  id: string; userId: string; subscriptionId: string; reason: string | null; outcome: 'paid' | 'failed';
}, db: Db): Promise<void> {
  const column = invoice.outcome === 'paid' ? '"paidAt"' : '"failedAt"';
  await db.query(
    `INSERT INTO "BillingInvoice" (id, "userId", "subscriptionId", reason, ${column})
     VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (id) DO UPDATE SET ${column} = COALESCE("BillingInvoice".${column}, now()),
       reason = COALESCE("BillingInvoice".reason, EXCLUDED.reason)`,
    [invoice.id, invoice.userId, invoice.subscriptionId, invoice.reason]);
}

export type EventOutcome = 'applied' | 'ignored' | 'quarantined' | 'failed';

/** How long one delivery may hold an event before another may take it over. */
const EVENT_LEASE = `interval '2 minutes'`;

/**
 * Takes the event for processing. 'claimed': this delivery processes it.
 * 'duplicate': already processed. 'busy': another delivery holds it now; the
 * caller answers with a retryable status so Stripe delivers it again later.
 */
export async function claimEvent(id: string, type: string, db: Db = getPool()): Promise<'claimed' | 'duplicate' | 'busy'> {
  const claimed = await db.query(
    `INSERT INTO "BillingEvent" (id, type, "leaseUntil") VALUES ($1, $2, now() + ${EVENT_LEASE})
     ON CONFLICT (id) DO UPDATE SET attempts = "BillingEvent".attempts + 1, "leaseUntil" = now() + ${EVENT_LEASE}
     WHERE "BillingEvent"."processedAt" IS NULL
       AND ("BillingEvent"."leaseUntil" IS NULL OR "BillingEvent"."leaseUntil" < now())
     RETURNING id`, [id, type]);
  if (claimed.rowCount) return 'claimed';
  const { rows } = await db.query<{ processedAt: Date | null }>(`SELECT "processedAt" FROM "BillingEvent" WHERE id = $1`, [id]);
  return rows[0]?.processedAt ? 'duplicate' : 'busy';
}

export async function finishEvent(id: string, outcome: EventOutcome, reason: string | null, userId: string | null, db: Db = getPool()): Promise<void> {
  await db.query(
    `UPDATE "BillingEvent" SET outcome = $2, reason = left($3, 200),
       "userId" = COALESCE($4, "userId"),
       "processedAt" = CASE WHEN $2 = 'failed' THEN NULL ELSE now() END,
       "leaseUntil" = NULL
     WHERE id = $1`, [id, outcome, reason, userId]);
}
