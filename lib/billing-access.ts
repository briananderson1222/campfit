// Who has Premium, in one place (docs/billing.md).
//
// Effective Premium = "User".tier = 'PREMIUM' (an entitled subscription or a
// complimentary staff grant; the billing sync keeps tier current) OR an
// unexpired, paid season pass. Season passes never change tier, so they end on
// their date with no job to run.

/** Subscription statuses that grant Premium. past_due keeps access while Stripe retries payment. */
export const ENTITLED_STATUSES = ['active', 'trialing', 'past_due'] as const;
/** Statuses the member fixes in the billing portal rather than buying again. */
export const RECOVERABLE_STATUSES = ['past_due', 'unpaid', 'incomplete', 'paused'] as const;

export type SubscriptionStatus =
  | 'active' | 'canceled' | 'incomplete' | 'incomplete_expired'
  | 'past_due' | 'paused' | 'trialing' | 'unpaid';

export function isEntitledStatus(status: string): boolean {
  return (ENTITLED_STATUSES as readonly string[]).includes(status);
}

export function isRecoverableStatus(status: string): boolean {
  return (RECOVERABLE_STATUSES as readonly string[]).includes(status);
}

const ALIAS = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

/**
 * SQL boolean: whether the "User" row under `alias` has Premium now, from a
 * subscription, a complimentary grant or an unexpired paid season pass.
 * `alias` must be a plain identifier (it is interpolated, never user input).
 */
export function premiumSql(alias: string): string {
  if (!ALIAS.test(alias)) throw new Error(`Invalid SQL alias for premiumSql: ${alias}`);
  return `(${alias}.tier = 'PREMIUM' OR EXISTS (
    SELECT 1 FROM "BillingSeasonPass" bsp
    WHERE bsp."userId" = ${alias}.id AND bsp.status = 'paid' AND bsp."endsAt" > now()
  ))`;
}

export type StoredSubscription = {
  id: string;
  status: string;
  allowedPrice: boolean;
  startedAt: Date;
  endedAt: Date | null;
};

/**
 * The subscription that represents the account: the newest entitled one,
 * else the newest one the member can still recover, else none. An ended or
 * replaced subscription never outranks a live one, whatever order events arrive in.
 */
export function pickCurrentSubscription<T extends StoredSubscription>(subscriptions: T[]): T | null {
  const allowed = subscriptions.filter(s => s.allowedPrice);
  const newest = (list: T[]) => list.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null;
  return newest(allowed.filter(s => isEntitledStatus(s.status)))
    ?? newest(allowed.filter(s => isRecoverableStatus(s.status)))
    ?? null;
}
