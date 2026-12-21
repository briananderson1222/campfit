// What a family can see about Premium: the offers on sale and their own
// membership (docs/billing.md). Served by GET /api/stripe/status.
import type Stripe from 'stripe';
import { billingConfig, planPriceId, type BillingPlan } from '@/lib/billing-config';
import { isEntitledStatus, isRecoverableStatus, pickCurrentSubscription } from '@/lib/billing-access';
import { activeSeasonPass, getBillingUser, listSubscriptions } from '@/lib/billing-repository';
import { getStripe } from '@/lib/stripe';
import { PREVIEW_END, previewPhase, type PreviewPhase } from '@/lib/registration-preview';

export type BillingOffer = {
  plan: BillingPlan;
  /** Minor units, e.g. cents. */
  amount: number;
  currency: string;
  interval: 'month' | 'season';
  /** Season pass only: when its access ends. */
  endsAt?: string;
};

export type BillingStatus = {
  premium: boolean;
  /** 'preview': Premium only through the registration preview (lib/registration-preview.ts). */
  source: 'free' | 'subscription' | 'season' | 'complimentary' | 'preview';
  /**
   * A Stripe subscription status while one is current ('active', 'trialing',
   * 'past_due', 'unpaid', 'incomplete', 'paused'); 'active' for a season pass or
   * complimentary access; 'canceled' after a subscription ended; otherwise 'none'.
   */
  status: string;
  canManage: boolean;
  canCheckout: boolean;
  endsAt: string | null;
  cancelAtPeriodEnd: boolean;
  offers: BillingOffer[];
  /** Private dev on Stripe test mode: show a test-only notice and accept no real cards. */
  testMode: boolean;
  /** The registration preview for everyone, visitors included: before, during or not running. */
  previewPhase: PreviewPhase;
};

const PRICE_TTL_MS = 10 * 60_000;
const FAILURE_TTL_MS = 60_000;
const priceCache = new Map<string, { at: number; price: Stripe.Price | null }>();

/** For tests. */
export function clearBillingPriceCache() {
  priceCache.clear();
}

async function readPrice(id: string): Promise<Stripe.Price | null> {
  const cached = priceCache.get(id);
  if (cached && Date.now() - cached.at < (cached.price ? PRICE_TTL_MS : FAILURE_TTL_MS)) return cached.price;
  let price: Stripe.Price | null = null;
  try {
    price = await getStripe().prices.retrieve(id);
  } catch {
    price = null;
  }
  priceCache.set(id, { at: Date.now(), price });
  return price;
}

/** The plan's offer as Stripe prices it now, or null if the price is missing or not the expected kind. */
export async function getOffer(plan: BillingPlan, now = new Date()): Promise<BillingOffer | null> {
  const config = billingConfig();
  const id = planPriceId(plan, config, now);
  if (!id) return null;
  const price = await readPrice(id);
  if (!price?.active || price.unit_amount == null || price.id !== id) return null;
  // Test mode never shows a live price, even if Stripe returned one.
  if (config.testMode && price.livemode !== false) return null;
  if (plan === 'monthly') {
    const recurring = price.recurring;
    if (price.type !== 'recurring' || recurring?.interval !== 'month' || recurring.interval_count !== 1
      || recurring.usage_type !== 'licensed') return null;
    return { plan, amount: price.unit_amount, currency: price.currency, interval: 'month' };
  }
  if (price.type !== 'one_time' || !config.season) return null;
  return { plan, amount: price.unit_amount, currency: price.currency, interval: 'season', endsAt: config.season.endsAt.toISOString() };
}

export async function getOffers(now = new Date()): Promise<BillingOffer[]> {
  const offers = await Promise.all((['monthly', 'season'] as const).map(plan => getOffer(plan, now)));
  return offers.filter((offer): offer is BillingOffer => offer !== null);
}

const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);

/** The signed-in family's membership, or a closed one for a visitor (userId null). */
export async function getBillingStatus(userId: string | null, now = new Date()): Promise<BillingStatus> {
  const offers = await getOffers(now);
  const phase = previewPhase(now);
  const free: BillingStatus = {
    premium: false, source: 'free', status: 'none', canManage: false,
    canCheckout: false, endsAt: null, cancelAtPeriodEnd: false, offers, testMode: billingConfig().testMode,
    previewPhase: phase,
  };
  if (!userId) return free;
  // Preview-only Premium: the account's own billing stays as it is underneath,
  // and nothing is sold on top of a free preview.
  const preview = (base: BillingStatus): BillingStatus =>
    ({ ...base, premium: true, source: 'preview', endsAt: PREVIEW_END, cancelAtPeriodEnd: false, canCheckout: false });
  const user = await getBillingUser(userId);
  if (!user) {
    const none = { ...free, canCheckout: offers.length > 0 };
    return phase === 'active' ? preview(none) : none;
  }

  const [subscriptions, season] = await Promise.all([listSubscriptions(userId), activeSeasonPass(userId)]);
  const current = pickCurrentSubscription(subscriptions);
  const canManage = Boolean(billingConfig().secretKey && user.stripeCustomerId
    && (subscriptions.length > 0 || user.stripeSubscriptionId));

  if (current && isEntitledStatus(current.status)) {
    return {
      ...free, premium: true, source: 'subscription', status: current.status, canManage,
      endsAt: iso(current.cancelAt ?? current.currentPeriodEnd), cancelAtPeriodEnd: current.cancelAtPeriodEnd,
    };
  }
  if (season) return { ...free, premium: true, source: 'season', status: 'active', canManage, endsAt: iso(season.endsAt) };
  if (user.tier === 'PREMIUM') {
    // premiumFromBilling without a synced row: a subscriber from before
    // billing sync, until their next Stripe event.
    return user.premiumFromBilling
      ? { ...free, premium: true, source: 'subscription', status: 'active', canManage }
      : { ...free, premium: true, source: 'complimentary', status: 'active', canManage };
  }
  const recoverable = Boolean(current && isRecoverableStatus(current.status));
  const ended = subscriptions.some(s => s.allowedPrice && s.status === 'canceled');
  // status and canManage still describe the account's own subscription, so a
  // member with a payment to fix can reach the portal during the preview.
  const own: BillingStatus = {
    ...free,
    status: current?.status ?? (ended ? 'canceled' : 'none'),
    canManage,
    canCheckout: !recoverable && offers.length > 0,
  };
  return phase === 'active' ? preview(own) : own;
}
