-- Growth counts (lib/growth-events.ts, docs/growth-analytics.md).
-- Daily totals per fixed event name only: no account, visitor, URL, invite
-- code, price or Stripe identifier. Deleted after 90 days by the daily
-- cleanup, like "PublicActivity". Browser-reported steps only; verified
-- outcomes (referrals, subscriptions) are read from their own records.
CREATE TABLE IF NOT EXISTS "GrowthActivity" (
  day date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Denver')::date,
  event text NOT NULL CHECK (event ~ '^[a-z_]{3,40}$'),
  total bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (day, event)
);
ALTER TABLE "GrowthActivity" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "GrowthActivity" FROM PUBLIC;

-- When a referred account was recorded, so signups can be counted by window.
-- Rows from before this migration keep NULL: they count in all-time totals only.
ALTER TABLE "ParentReferral" ADD COLUMN IF NOT EXISTS "createdAt" timestamptz;
ALTER TABLE "ParentReferral" ALTER COLUMN "createdAt" SET DEFAULT now();
CREATE INDEX IF NOT EXISTS "ParentReferral_recipient_qualified" ON "ParentReferral" ("recipientId") WHERE "qualifiedAt" IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "GrowthActivity" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "GrowthActivity" FROM authenticated;
  END IF;
END $$;
