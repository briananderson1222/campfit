// Turns signed Stripe events into billing state (docs/billing.md).
//
// An event only says which customer, checkout or payment to look at. Access is
// then decided from the current objects read back from Stripe, for a customer
// already bound to an account in "User"."stripeCustomerId", under that
// account's billing lock. Duplicate, late or out-of-order events therefore
// converge on Stripe's present state, and nothing is granted from metadata.
import type Stripe from 'stripe';
import { billingConfig, type BillingConfig } from '@/lib/billing-config';
import { isEntitledStatus, pickCurrentSubscription } from '@/lib/billing-access';
import {
  activeSeasonPass, applySubscriptionAccess, endMissingSubscriptions, findCheckoutBySession, findSeasonPassByPaymentIntent,
  findUserByCustomer, getBillingUser, listSubscriptions, recordInvoice, setCheckoutStatus,
  setSeasonPassStatus, upsertSeasonPass, upsertSubscription, withBillingLock,
  type BillingUser, type CheckoutRow, type Db, type EventOutcome, type SeasonPassRow, type SubscriptionRow,
} from '@/lib/billing-repository';
import { getStripe } from '@/lib/stripe';

export type EventResult = { outcome: Exclude<EventOutcome, 'failed'>; reason: string | null; userId: string | null };

type Ref = string | { id: string } | null | undefined;
const refId = (ref: Ref): string | null => (typeof ref === 'string' ? ref : ref?.id ?? null);
const date = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);

/** A subscription as stored. More than one item, or a quantity other than one, is not a CampFit plan. */
export function toSubscriptionRow(sub: Stripe.Subscription, userId: string, config: BillingConfig): SubscriptionRow {
  const items = sub.items?.data ?? [];
  const only = items.length === 1 && (items[0].quantity ?? 1) === 1 ? items[0] : null;
  const priceId = only?.price?.id ?? null;
  const periodEnd = Math.max(0, ...items.map(item => item.current_period_end ?? 0));
  return {
    id: sub.id,
    userId,
    customerId: refId(sub.customer) ?? '',
    priceId,
    allowedPrice: priceId !== null && config.allowedSubscriptionPrices.has(priceId),
    status: sub.status,
    currentPeriodEnd: date(periodEnd),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end || sub.cancel_at),
    cancelAt: date(sub.cancel_at),
    endedAt: date(sub.ended_at),
    startedAt: date(sub.start_date ?? sub.created) ?? new Date(0),
  };
}

export type SyncResult = { current: SubscriptionRow | null; entitled: boolean; mismatched: number };

/**
 * Reads every subscription of the account's customer from Stripe and stores
 * it, then sets the account's current subscription and tier. Call only inside
 * withBillingLock, whose transaction makes these writes atomic.
 */
export async function syncSubscriptions(user: BillingUser, db: Db, stripe: Stripe = getStripe(), config = billingConfig()): Promise<SyncResult> {
  const customer = user.stripeCustomerId;
  if (!customer) return { current: null, entitled: false, mismatched: 0 };
  const subscriptions: Stripe.Subscription[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    const page = await stripe.subscriptions.list({ customer, status: 'all', limit: 100, starting_after: startingAfter });
    subscriptions.push(...page.data);
    if (!page.has_more || !page.data.length) break;
    startingAfter = page.data[page.data.length - 1].id;
  }
  let mismatched = 0;
  for (const sub of subscriptions) {
    const row = toSubscriptionRow(sub, user.id, config);
    if (row.customerId !== customer) continue;
    if (!row.allowedPrice && !row.endedAt) mismatched += 1;
    await upsertSubscription(row, isEntitledStatus(row.status), db);
  }
  await endMissingSubscriptions(user.id, subscriptions.filter(sub => refId(sub.customer) === customer).map(sub => sub.id), db);
  const current = pickCurrentSubscription(await listSubscriptions(user.id, db));
  const entitled = Boolean(current && isEntitledStatus(current.status));
  await applySubscriptionAccess(user.id, current?.id ?? null, entitled, db);
  return { current, entitled, mismatched };
}

const DISPUTE_CLEARED = new Set(['won', 'warning_closed', 'prevented']);

/** A season pass's state from its payment as Stripe has it now. Partial refunds keep access. */
async function seasonPaymentStatus(stripe: Stripe, paymentIntentId: string): Promise<SeasonPassRow['status']> {
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] });
  const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  if (!charge) return intent.status === 'succeeded' ? 'paid' : 'refunded';
  if (charge.refunded) return 'refunded';
  if (charge.disputed) {
    const disputes = await stripe.disputes.list({ charge: charge.id, limit: 10 });
    if (disputes.data.some(d => !DISPUTE_CLEARED.has(d.status))) return 'disputed';
  }
  return 'paid';
}

const quarantine = (reason: string, userId: string | null = null): EventResult => ({ outcome: 'quarantined', reason, userId });
const ignore = (reason: string, userId: string | null = null): EventResult => ({ outcome: 'ignored', reason, userId });
const applied = (userId: string, reason: string | null = null): EventResult => ({ outcome: 'applied', reason, userId });

/** Re-reads the account inside its lock and checks it still owns the customer. */
async function lockedUser(userId: string, customerId: string, db: Db): Promise<BillingUser | null> {
  const user = await getBillingUser(userId, db);
  return user?.stripeCustomerId === customerId ? user : null;
}

async function onSubscriptionOrInvoice(event: Stripe.Event, stripe: Stripe, config: BillingConfig): Promise<EventResult> {
  const object = event.data.object as Stripe.Subscription | Stripe.Invoice;
  const customerId = refId(object.customer);
  if (!customerId) return ignore('no-customer');
  const bound = await findUserByCustomer(customerId);
  if (!bound) return quarantine('unknown-customer');
  return withBillingLock(bound.id, async db => {
    const user = await lockedUser(bound.id, customerId, db);
    if (!user) return quarantine('customer-changed', bound.id);
    const sync = await syncSubscriptions(user, db, stripe, config);
    if (object.object === 'subscription') {
      const row = toSubscriptionRow(object, user.id, config);
      return row.allowedPrice ? applied(user.id) : quarantine('price-not-allowed', user.id);
    }
    const subscriptionId = refId(object.parent?.subscription_details?.subscription);
    const ours = subscriptionId && (await listSubscriptions(user.id, db)).some(s => s.id === subscriptionId && s.allowedPrice);
    if (!ours || !object.id) return ignore('not-a-premium-invoice', user.id);
    if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
      await recordInvoice({
        id: object.id, userId: user.id, subscriptionId: subscriptionId!,
        reason: object.billing_reason ?? null, outcome: event.type === 'invoice.paid' ? 'paid' : 'failed',
      }, db);
    }
    return applied(user.id, sync.mismatched ? 'other-prices-present' : null);
  });
}

async function onCheckout(event: Stripe.Event, stripe: Stripe, config: BillingConfig): Promise<EventResult> {
  const session = event.data.object as Stripe.Checkout.Session;
  const checkout = await findCheckoutBySession(session.id);
  if (!checkout) return quarantine('unknown-checkout');
  const owner = await getBillingUser(checkout.userId);
  if (!owner || refId(session.customer) !== checkout.customerId || owner.stripeCustomerId !== checkout.customerId) {
    return quarantine('customer-mismatch', checkout.userId);
  }
  return withBillingLock(owner.id, async db => {
    const user = await lockedUser(owner.id, checkout.customerId, db);
    if (!user) return quarantine('customer-changed', owner.id);
    if (event.type === 'checkout.session.expired') {
      await setCheckoutStatus(checkout.id, 'expired', db);
      return applied(user.id);
    }
    if (checkout.plan === 'monthly') {
      const sync = await syncSubscriptions(user, db, stripe, config);
      await setCheckoutStatus(checkout.id, event.type === 'checkout.session.async_payment_failed' ? 'failed' : 'complete', db);
      return applied(user.id, sync.entitled ? null : 'not-yet-entitled');
    }
    return applySeasonCheckout(checkout, user, db, stripe);
  });
}

/**
 * Grants a season pass for a CampFit checkout, only if Stripe reports the
 * session complete and paid, for the bound customer and the price and end date
 * fixed when the session was created. Call inside withBillingLock.
 */
export async function applySeasonCheckout(checkout: CheckoutRow, user: BillingUser, db: Db, stripe: Stripe): Promise<EventResult> {
  const fresh = await stripe.checkout.sessions.retrieve(checkout.sessionId!, { expand: ['line_items'] });
  const lines = fresh.line_items?.data ?? [];
  if (refId(fresh.customer) !== checkout.customerId || fresh.mode !== 'payment' || !checkout.seasonEndsAt
    || lines.length !== 1 || lines[0].price?.id !== checkout.priceId || (lines[0].quantity ?? 1) !== 1) {
    return quarantine('season-session-mismatch', user.id);
  }
  const paymentIntentId = refId(fresh.payment_intent);
  if (fresh.status === 'expired') {
    await setCheckoutStatus(checkout.id, 'expired', db);
    return ignore('checkout-expired', user.id);
  }
  if (fresh.status !== 'complete') return ignore('checkout-open', user.id);
  if (fresh.payment_status !== 'paid') {
    // A delayed payment method: wait while it processes; once it fails, close
    // the attempt so the family can start a new one.
    const intent = paymentIntentId ? await stripe.paymentIntents.retrieve(paymentIntentId) : null;
    if (intent?.status === 'processing') return ignore('awaiting-payment', user.id);
    await setCheckoutStatus(checkout.id, 'failed', db);
    return ignore('payment-failed', user.id);
  }
  const overlapping = (await getBillingUser(user.id, db))?.tier === 'PREMIUM' || Boolean(await activeSeasonPass(user.id, db));
  await upsertSeasonPass({
    id: fresh.id, userId: user.id, checkoutId: checkout.id, customerId: checkout.customerId,
    priceId: checkout.priceId, paymentIntentId, amount: fresh.amount_total ?? 0,
    currency: (fresh.currency ?? '').toLowerCase(), endsAt: checkout.seasonEndsAt,
  }, db);
  await setCheckoutStatus(checkout.id, 'complete', db);
  // A refund or dispute may have arrived before this event; read it now.
  if (paymentIntentId) await setSeasonPassStatus(fresh.id, await seasonPaymentStatus(stripe, paymentIntentId), db);
  return applied(user.id, overlapping ? 'season-pass-overlaps-premium' : null);
}

async function onPaymentChange(event: Stripe.Event, stripe: Stripe): Promise<EventResult> {
  const object = event.data.object as Stripe.Charge | Stripe.Dispute;
  const paymentIntentId = refId(object.payment_intent);
  if (!paymentIntentId) return ignore('no-payment');
  const pass = await findSeasonPassByPaymentIntent(paymentIntentId);
  if (!pass) return ignore('not-a-season-pass');
  return withBillingLock(pass.userId, async db => {
    await setSeasonPassStatus(pass.id, await seasonPaymentStatus(stripe, paymentIntentId), db);
    return applied(pass.userId);
  });
}

export const HANDLED_EVENTS = [
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed',
  'invoice.paid', 'invoice.payment_failed', 'invoice.payment_action_required',
  'checkout.session.completed', 'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed', 'checkout.session.expired',
  'charge.refunded', 'charge.dispute.created', 'charge.dispute.closed',
] as const;

/** Applies one verified event. Throws on a transient failure so Stripe retries. */
export async function handleStripeEvent(event: Stripe.Event, stripe: Stripe = getStripe(), config = billingConfig()): Promise<EventResult> {
  if (config.livemode !== null && event.livemode !== config.livemode) return quarantine('mode-mismatch');
  if (event.type.startsWith('customer.subscription.') || event.type.startsWith('invoice.')) {
    if (!(HANDLED_EVENTS as readonly string[]).includes(event.type)) return ignore('unhandled-type');
    return onSubscriptionOrInvoice(event, stripe, config);
  }
  if (event.type.startsWith('checkout.session.')) {
    if (!(HANDLED_EVENTS as readonly string[]).includes(event.type)) return ignore('unhandled-type');
    return onCheckout(event, stripe, config);
  }
  if (event.type === 'charge.refunded' || event.type === 'charge.dispute.created' || event.type === 'charge.dispute.closed') {
    return onPaymentChange(event, stripe);
  }
  return ignore('unhandled-type');
}
