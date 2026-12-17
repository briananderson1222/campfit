-- A provider's own site icon, copied once and served from CampFit so that a
-- family's browser never contacts the provider just to draw a listing.
-- A row with no image records that the site had none worth showing.
CREATE TABLE "ProviderIcon" (
  provider text PRIMARY KEY REFERENCES "Provider"(id) ON DELETE CASCADE,
  image bytea CHECK (image IS NULL OR octet_length(image) BETWEEN 64 AND 153600),
  type text CHECK (type IN ('image/png','image/jpeg','image/gif','image/webp','image/x-icon')),
  digest text,
  source text,
  checked timestamptz NOT NULL DEFAULT now(),
  CHECK ((image IS NULL) = (type IS NULL) AND (image IS NULL) = (digest IS NULL))
);
ALTER TABLE "ProviderIcon" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ProviderIcon" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "ProviderIcon" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "ProviderIcon" FROM authenticated; END IF;
END $$;
