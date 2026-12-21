// Billing configuration (docs/billing.md). Every value is read per call so a
// missing or malformed setting closes the matching feature instead of failing
// at build time.

export type BillingPlan = 'monthly' | 'season';

export type BillingConfig = {
  secretKey: string | null;
  webhookSecret: string | null;
  /** The monthly price new Checkout sessions use. */
  monthlyPriceId: string | null;
  /** Recurring prices that grant Premium: the monthly price plus any grandfathered ones. */
  allowedSubscriptionPrices: ReadonlySet<string>;
  /** The optional season-pass experiment: a one-time price and an explicit access end. */
  season: { priceId: string; endsAt: Date } | null;
  origin: string;
  /** true for live keys, false for test keys, null when the key does not say. */
  livemode: boolean | null;
  /** Private dev with a test key and an allowed origin: Stripe test mode only. */
  testMode: boolean;
};

/** The only origins private dev may send Checkout and portal returns to. */
const DEV_ORIGIN = 'https://dev.camp.fit';

const PRICE_ID = /^price_[A-Za-z0-9]+$/;
// An explicit instant: a date, a time and a zone. A bare date is ambiguous.
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

function value(name: string): string | null {
  return process.env[name]?.trim() || null;
}

function priceId(raw: string | null): string | null {
  return raw && PRICE_ID.test(raw) ? raw : null;
}

export function parseSeasonEnd(raw: string | null): Date | null {
  if (!raw || !INSTANT.test(raw)) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Private dev, read at runtime on the server (never a build-inlined value). */
export function isPrivateDev(): boolean {
  return value('CAMPFIT_PRIVATE_DEV') === '1' || value('NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV') === '1';
}

/** CAMPFIT_DEV_BILLING_ORIGIN when it is exactly one of the allowed origins, else null. */
export function devBillingOrigin(raw: string | null): string | null {
  if (raw === DEV_ORIGIN) return raw;
  const host = value('CAMPFIT_DEV_TAIL_HOST');
  return host && /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net:3217$/.test(host) && raw === 'https://' + host ? raw : null;
}

export function billingConfig(): BillingConfig {
  // Private dev fails closed: without a test key and an allowed origin, every
  // billing feature reads as unconfigured (no Checkout, portal or webhook).
  const dev = isPrivateDev();
  const devOrigin = dev ? devBillingOrigin(value('CAMPFIT_DEV_BILLING_ORIGIN')) : null;
  const rawKey = value('STRIPE_SECRET_KEY');
  const blocked = dev && (!devOrigin || !rawKey?.match(/^(sk|rk)_test_/));
  const secretKey = blocked ? null : rawKey;
  const monthlyPriceId = priceId(value('STRIPE_PRICE_ID'));
  const allowed = new Set<string>();
  if (monthlyPriceId) allowed.add(monthlyPriceId);
  for (const id of (value('STRIPE_ALLOWED_PRICE_IDS') ?? '').split(',')) {
    const parsed = priceId(id.trim());
    if (parsed) allowed.add(parsed);
  }
  const seasonPrice = priceId(value('STRIPE_SEASON_PRICE_ID'));
  const seasonEnd = parseSeasonEnd(value('STRIPE_SEASON_ENDS_AT'));
  return {
    secretKey,
    webhookSecret: blocked ? null : value('STRIPE_WEBHOOK_SECRET'),
    monthlyPriceId,
    allowedSubscriptionPrices: allowed,
    season: seasonPrice && seasonEnd ? { priceId: seasonPrice, endsAt: seasonEnd } : null,
    origin: dev ? devOrigin ?? DEV_ORIGIN : (value('NEXT_PUBLIC_APP_URL') ?? 'https://camp.fit').replace(/\/+$/, ''),
    livemode: dev ? false : secretKey?.match(/^(sk|rk)_live_/) ? true : secretKey?.match(/^(sk|rk)_test_/) ? false : null,
    testMode: dev && !blocked,
  };
}

/**
 * Whether new Checkout sessions and offers may exist in this deployment.
 * Production (Vercel or any production build) never sells, whatever Stripe
 * credentials and price IDs are set, and nothing reopens sales by date: they
 * stay closed until this code changes. Private dev may sell on Stripe test mode
 * (billingConfig still demands a test key and an allowed origin), as may local
 * development and tests. Billing sync, webhooks and the portal for existing
 * members are unaffected.
 */
export function newSalesOpen(): boolean {
  if (isPrivateDev()) return true;
  if (value('VERCEL_ENV')) return false;
  const node = value('NODE_ENV');
  return node === 'test' || node === 'development';
}

/** Billing can accept money only when the webhook can confirm it. */
export function billingReady(config: BillingConfig = billingConfig()): boolean {
  return Boolean(config.secretKey && config.webhookSecret);
}

/**
 * Season sales close this long before the season ends. A season Checkout
 * session expires at the season end, and Stripe requires a session to stay open
 * at least 30 minutes.
 */
export const SEASON_SALE_CLOSE_MS = 35 * 60_000;

/** The price a new Checkout for this plan uses, or null while that plan is closed. */
export function planPriceId(plan: BillingPlan, config: BillingConfig = billingConfig(), now = new Date()): string | null {
  if (!newSalesOpen() || !billingReady(config)) return null;
  if (plan === 'monthly') return config.monthlyPriceId;
  return config.season && config.season.endsAt.getTime() - now.getTime() > SEASON_SALE_CLOSE_MS ? config.season.priceId : null;
}
