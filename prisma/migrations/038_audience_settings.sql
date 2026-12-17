-- One destination. No cookie IDs, device data or audience events live here.
CREATE TABLE "AudienceSettings" (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  stream text CHECK (stream ~ '^G-[A-Z0-9]{10}$'),
  version integer NOT NULL DEFAULT 0,
  "changedBy" text,
  "changedAt" timestamptz
);
INSERT INTO "AudienceSettings" DEFAULT VALUES;
ALTER TABLE "AudienceSettings" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AudienceSettings" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "AudienceSettings" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "AudienceSettings" FROM authenticated; END IF;
END $$;
