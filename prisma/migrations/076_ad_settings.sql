-- One ad switch for the whole site (lib/ad-settings.ts). Off until an admin
-- adds the AdSense ad unit and turns it on. Turning it off keeps the unit.
CREATE TABLE IF NOT EXISTS "AdSettings" (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  slot text CHECK (slot ~ '^[0-9]{10}$'),
  version integer NOT NULL DEFAULT 0,
  "changedBy" text,
  "changedAt" timestamptz,
  CHECK (NOT enabled OR slot IS NOT NULL)
);
INSERT INTO "AdSettings" DEFAULT VALUES ON CONFLICT DO NOTHING;
ALTER TABLE "AdSettings" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AdSettings" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "AdSettings" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "AdSettings" FROM authenticated; END IF;
END $$;
