// Starting Checkout and the billing portal (docs/billing.md).
import { createHash } from 'node:crypto';
import type Stripe from 'stripe';
import { billingConfig, planPriceId, type BillingPlan } from '@/lib/billing-config';
import { isRecoverableStatus } from '@/lib/billing-access';
import { getOffer } from '@/lib/billing';
import {
  activeSeasonPass, bindCustomer, countCheckouts, getBillingUser, insertOpenCheckout, listLiveCheckouts,
  setCheckoutStatus, withBillingLock, type BillingUser, type CheckoutRow, type Db,
} from '@/lib/billing-repository';
import { applySeasonCheckout, syncSubscriptions } from '@/lib/billing-sync';
import { upsertSaveUser } from '@/lib/save-repository';
import { getStripe } from '@/lib/stripe';

export type BillingResponse = { status: number; body: { url?: string; error?: string; manage?: boolean } };

const UNAVAILABLE: BillingResponse = { status: 503, body: { error: 'Upgrades are currently unavailable.' } };
const ALREADY: BillingResponse = { status: 409, body: { error: 'You already have Premium. Refresh to manage it.' } };
const FINISHING: BillingResponse = { status: 409, body: { error: 'Your payment is being confirmed. Refresh in a moment.' } };
const REUSE_MARGIN_MS = 5 * 60_000;

const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 40);

/** Expires an open session in Stripe and returns it as Stripe now has it. */
async function expireSession(stripe: Stripe, sessionId: string): Promise<Stripe.Checkout.Session> {
  try {
    return await stripe.checkout.sessions.expire(sessionId);
  } catch {
    // Expiring fails once a session completed or expired meanwhile.
    return stripe.checkout.sessions.retrieve(sessionId);
  }
}

/**
 * A session the family completed in another tab. Season passes are confirmed
 * now instead of waiting for the webhook. Returns 'failed' when its payment
 * failed or it never produced a subscription, so a new attempt can start.
 */
async function settleCompleted(
  row: CheckoutRow, session: Stripe.Checkout.Session, user: BillingUser, db: Db, stripe: Stripe,
): Promise<'premium' | 'pending' | 'failed'> {
  if (row.plan === 'season') {
    const result = await applySeasonCheckout(row, user, db, stripe);
    return result.outcome === 'applied' ? 'premium' : result.reason === 'payment-failed' ? 'failed' : 'pending';
  }
  // Subscriptions were just read from Stripe: an entitled or recoverable one
  // already stopped this checkout, so whatever this session made has ended.
  const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
  await setCheckoutStatus(row.id, subscriptionId ? 'complete' : 'failed', db);
  return 'failed';
}

/**
 * Opens Checkout for a plan, at most once at a time per account. Under the
 * account's billing lock it re-reads subscriptions from Stripe, refuses anyone
 * who already has Premium or should fix a payment instead, reuses the account's
 * open session for the same plan, price and season end, and expires any other
 * open session (either plan) before creating one, so two tabs cannot both be paid.
 */
export async function startCheckout(
  account: { id: string; email: string; name: string },
  plan: BillingPlan,
  now = new Date(),
): Promise<BillingResponse> {
  const config = billingConfig();
  const priceId = planPriceId(plan, config, now);
  if (!priceId || !(await getOffer(plan, now))) return UNAVAILABLE;
  // An account can upgrade before its first save creates the local user row.
  await upsertSaveUser(account);
  const stripe = getStripe();

  return withBillingLock(account.id, async db => {
    let user = await getBillingUser(account.id, db);
    if (!user) throw new Error('Account row missing');
    if (user.stripeCustomerId) {
      const sync = await syncSubscriptions(user, db, stripe, config);
      if (sync.entitled) return ALREADY;
      if (sync.current && isRecoverableStatus(sync.current.status)) {
        return { status: 409, body: { error: 'Update your payment method to keep Premium.', manage: true } };
      }
      user = (await getBillingUser(account.id, db))!;
    }
    if (user.tier === 'PREMIUM' || await activeSeasonPass(account.id, db)) return ALREADY;

    const seasonEndsAt = plan === 'season' ? config.season!.endsAt : null;
    let reusable: CheckoutRow | null = null;
    for (const row of (await listLiveCheckouts(account.id, db)).reverse()) {
      let session: Stripe.Checkout.Session = await stripe.checkout.sessions.retrieve(row.sessionId!);
      const fits = !reusable && session.status === 'open' && row.plan === plan && row.priceId === priceId
        && row.customerId === user.stripeCustomerId && row.url
        && row.seasonEndsAt?.getTime() === seasonEndsAt?.getTime()
        && session.expires_at * 1000 - now.getTime() > REUSE_MARGIN_MS;
      if (fits) { reusable = row; continue; }
      if (session.status === 'open') session = await expireSession(stripe, row.sessionId!);
      if (session.status === 'expired') { await setCheckoutStatus(row.id, 'expired', db); continue; }
      const settled = await settleCompleted(row, session, user, db, stripe);
      if (settled === 'premium') return ALREADY;
      if (settled === 'pending') return FINISHING;
    }
    if (reusable) return { status: 200, body: { url: reusable.url! } };

    let customerId = user.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create(
        { email: account.email, metadata: { userId: account.id } },
        { idempotencyKey: 'campfit-customer-' + account.id },
      );
      if (!(await bindCustomer(account.id, customer.id, db))) throw new Error('Account already has another customer');
      customerId = customer.id;
    }

    // Stripe closes a session after 24 hours by default. A season ending sooner
    // closes its session exactly at the season end (a fixed value, so a retry
    // repeats the same request); sales stop 35 minutes before it.
    const expiresAt = seasonEndsAt && seasonEndsAt.getTime() - now.getTime() < 24 * 3_600_000
      ? Math.floor(seasonEndsAt.getTime() / 1000)
      : undefined;
    // Named by committed attempts and the request's inputs, so a retry after a
    // rollback repeats the same Stripe request and gets the same session.
    const attempt = digest([account.id, await countCheckouts(account.id, db), plan, priceId,
      seasonEndsAt?.toISOString() ?? '', expiresAt ?? ''].join(':'));
    const id = `chk_${attempt}`;
    const common = {
      customer: customerId,
      client_reference_id: account.id,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${config.origin}/dashboard?upgraded=true`,
      cancel_url: `${config.origin}/dashboard?checkout=cancelled`,
      metadata: { plan, checkout: id },
    };
    const params: Stripe.Checkout.SessionCreateParams = plan === 'monthly'
      ? { ...common, mode: 'subscription', allow_promotion_codes: true, subscription_data: { metadata: { userId: account.id } } }
      : { ...common, mode: 'payment', expires_at: expiresAt };
    const session = await stripe.checkout.sessions.create(params, { idempotencyKey: `campfit-checkout-${attempt}` });
    if (!session.url) throw new Error('Checkout session has no URL');
    await insertOpenCheckout({
      id, userId: account.id, plan, priceId, customerId,
      seasonEndsAt,
      sessionId: session.id, url: session.url, expiresAt: new Date(session.expires_at * 1000),
    }, db);
    return { status: 200, body: { url: session.url } };
  });
}

/** The Stripe billing portal for an account with a Stripe customer. */
export async function openPortal(userId: string): Promise<BillingResponse> {
  const config = billingConfig();
  if (!config.secretKey) return { status: 503, body: { error: 'Billing is currently unavailable.' } };
  const user = await getBillingUser(userId);
  if (!user?.stripeCustomerId) return { status: 404, body: { error: 'No billing account found' } };
  const session = await getStripe().billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    return_url: `${config.origin}/dashboard`,
  });
  return { status: 200, body: { url: session.url } };
}
