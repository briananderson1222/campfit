-- Access permits submitting corrections for staff review, never publishing.
CREATE TABLE "ListingAccess" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  member text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  email text CHECK (email IS NOT NULL OR closed IS NOT NULL),
  website text NOT NULL,
  provider text,
  area text NOT NULL,
  requested timestamptz NOT NULL DEFAULT now(),
  reviewer text,
  evidence text,
  approved timestamptz,
  closed timestamptz,
  "closedBy" text,
  CHECK (reviewer IS DISTINCT FROM member),
  CHECK (approved IS NULL OR (reviewer IS NOT NULL AND evidence IS NOT NULL))
);
CREATE UNIQUE INDEX listing_active ON "ListingAccess"(member,camp) WHERE closed IS NULL;
ALTER TABLE "ListingAccess" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ListingAccess" FROM PUBLIC;
ALTER TABLE "CampReport" ADD COLUMN "listingAccess" uuid REFERENCES "ListingAccess"(id) ON DELETE SET NULL;
ALTER TABLE "CampReport" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CampReport" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "ListingAccess","CampReport" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "ListingAccess","CampReport" FROM authenticated; END IF;
END $$;
