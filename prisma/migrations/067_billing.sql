-- 067_billing.sql — Stripe billing state behind Premium (docs/billing.md).
--
-- Access is decided from Stripe's current objects, read back through the API
-- for the customer stored on "User"."stripeCustomerId", never from event
-- metadata alone. Card details never reach CampFit; these tables hold Stripe
-- object IDs, statuses, dates and amounts only.
--
-- "User"."premiumFromBilling": true while tier = 'PREMIUM' was granted by a
--   subscription. A subscription ending resets tier to 'FREE' only when this is
--   true, so a staff (complimentary) grant survives a paid subscription ending.
--   Existing subscribers (tier PREMIUM with a subscription ID) are backfilled.
-- "BillingSubscription": one row per Stripe subscription of a bound customer,
--   as last read from Stripe. "allowedPrice" is false for a price CampFit does
--   not sell; such a subscription never grants access. "activatedAt" is when
--   CampFit first saw it active or trialing (null if never).
-- "BillingCheckout": each Checkout session CampFit created. An account has at
--   most one open session: a retry reuses it, and switching plan expires it in
--   Stripe first. A season session expires no later than the season end, which
--   is fixed here when the session is created, never read back from metadata.
--   'failed' is a completed session whose delayed payment failed.
-- "BillingSeasonPass": a paid one-time season pass. Grants access until
--   "endsAt" while status = 'paid'; a full refund or an open or lost dispute
--   revokes it.
-- "BillingInvoice": subscription invoice outcomes, one row per invoice, so
--   retries and duplicate events count once.
-- "BillingEvent": each signed Stripe event ID once. A delivery leases the row
--   while it processes ("leaseUntil"); a concurrent delivery of the same event
--   is told to retry, and a crashed one can be retried once the lease lapses.
--   Outcome 'quarantined' means
--   the event did not match a stored customer, checkout, price or mode and
--   changed nothing; 'failed' means processing threw and Stripe will retry.

ALTER TABLE "User" ADD COLUMN "premiumFromBilling" boolean NOT NULL DEFAULT false;
UPDATE "User" SET "premiumFromBilling" = true
WHERE tier = 'PREMIUM' AND "stripeSubscriptionId" IS NOT NULL;

CREATE TABLE "BillingSubscription" (
  id text PRIMARY KEY CHECK (id ~ '^sub_[A-Za-z0-9]+$'),
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "customerId" text NOT NULL,
  "priceId" text,
  "allowedPrice" boolean NOT NULL,
  status text NOT NULL CHECK (status IN ('active','canceled','incomplete','incomplete_expired',
    'past_due','paused','trialing','unpaid')),
  "currentPeriodEnd" timestamptz,
  "cancelAtPeriodEnd" boolean NOT NULL DEFAULT false,
  "cancelAt" timestamptz,
  "endedAt" timestamptz,
  "startedAt" timestamptz NOT NULL,
  "activatedAt" timestamptz,
  "syncedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "BillingSubscription_userId_idx" ON "BillingSubscription"("userId");
CREATE INDEX "BillingSubscription_status_idx" ON "BillingSubscription"(status) WHERE "allowedPrice";

CREATE TABLE "BillingCheckout" (
  id text PRIMARY KEY,
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('monthly','season')),
  "priceId" text NOT NULL,
  "customerId" text NOT NULL,
  "seasonEndsAt" timestamptz,
  "sessionId" text UNIQUE,
  url text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','complete','expired','failed')),
  "expiresAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "completedAt" timestamptz,
  CHECK ((plan = 'season') = ("seasonEndsAt" IS NOT NULL))
);
CREATE INDEX "BillingCheckout_open_idx" ON "BillingCheckout"("userId", plan) WHERE status = 'open';

CREATE TABLE "BillingSeasonPass" (
  id text PRIMARY KEY,
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "checkoutId" text NOT NULL UNIQUE REFERENCES "BillingCheckout"(id),
  "customerId" text NOT NULL,
  "priceId" text NOT NULL,
  "paymentIntentId" text UNIQUE,
  amount integer NOT NULL CHECK (amount >= 0),
  currency text NOT NULL CHECK (currency ~ '^[a-z]{3}$'),
  status text NOT NULL CHECK (status IN ('paid','refunded','disputed')),
  "paidAt" timestamptz NOT NULL DEFAULT now(),
  "endsAt" timestamptz NOT NULL,
  "revokedAt" timestamptz,
  "syncedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "BillingSeasonPass_user_idx" ON "BillingSeasonPass"("userId", "endsAt") WHERE status = 'paid';

CREATE TABLE "BillingInvoice" (
  id text PRIMARY KEY CHECK (id ~ '^in_[A-Za-z0-9]+$'),
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "subscriptionId" text NOT NULL,
  reason text,
  "paidAt" timestamptz,
  "failedAt" timestamptz
);

CREATE TABLE "BillingEvent" (
  id text PRIMARY KEY CHECK (id ~ '^evt_[A-Za-z0-9]+$'),
  type text NOT NULL,
  "userId" text REFERENCES "User"(id) ON DELETE SET NULL,
  outcome text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending','applied','ignored','quarantined','failed')),
  reason text CHECK (length(reason) <= 200),
  attempts integer NOT NULL DEFAULT 1,
  "leaseUntil" timestamptz,
  "receivedAt" timestamptz NOT NULL DEFAULT now(),
  "processedAt" timestamptz
);
CREATE INDEX "BillingEvent_attention_idx" ON "BillingEvent"("receivedAt") WHERE outcome IN ('quarantined','failed');

ALTER TABLE "BillingSubscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BillingCheckout" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BillingSeasonPass" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BillingInvoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BillingEvent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "BillingSubscription", "BillingCheckout", "BillingSeasonPass", "BillingInvoice", "BillingEvent" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON "BillingSubscription", "BillingCheckout", "BillingSeasonPass", "BillingInvoice", "BillingEvent" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON "BillingSubscription", "BillingCheckout", "BillingSeasonPass", "BillingInvoice", "BillingEvent" FROM authenticated;
  END IF;
END $$;
