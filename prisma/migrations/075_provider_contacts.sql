-- Provider contacts and outreach (lib/admin/provider-outreach.ts).
-- ProviderContactCheck: the last look at a provider's own site for a published
-- contact. An email is a suggestion until staff use it. No page text is kept.
-- ProviderAsk: who recorded sending a provider the open questions, and when.
-- CampFit sends nothing. A listing with no provider is its own target.
CREATE TABLE IF NOT EXISTS "ProviderContactCheck" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "providerId" text UNIQUE REFERENCES "Provider"(id) ON DELETE CASCADE,
  "campId" text UNIQUE REFERENCES "Camp"(id) ON DELETE CASCADE,
  checked timestamptz NOT NULL DEFAULT now(),
  "checkedBy" text NOT NULL,
  status text NOT NULL CHECK (status IN ('email','page','none','unreachable')),
  email text CHECK (length(email) <= 254),
  source text CHECK (source ~ '^https://'),
  "contactPage" text CHECK ("contactPage" ~ '^https://'),
  decision text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','used','dismissed')),
  "decidedBy" text,
  "decidedAt" timestamptz,
  CHECK (num_nonnulls("providerId", "campId") = 1),
  CHECK ((status = 'email') = (email IS NOT NULL AND source IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS "ProviderAsk" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "providerId" text REFERENCES "Provider"(id) ON DELETE CASCADE,
  "campId" text REFERENCES "Camp"(id) ON DELETE CASCADE,
  asked timestamptz NOT NULL DEFAULT now(),
  "askedBy" text NOT NULL,
  closed timestamptz,
  "closedBy" text,
  CHECK (num_nonnulls("providerId", "campId") = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProviderAsk_open_provider" ON "ProviderAsk" ("providerId") WHERE closed IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "ProviderAsk_open_camp" ON "ProviderAsk" ("campId") WHERE closed IS NULL;

ALTER TABLE "ProviderContactCheck" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderAsk" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ProviderContactCheck", "ProviderAsk" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "ProviderContactCheck", "ProviderAsk" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "ProviderContactCheck", "ProviderAsk" FROM authenticated; END IF;
END $$;
