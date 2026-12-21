-- One small observation per public page, even when many camps use it.
-- No page text, form fields, query strings or personal details.
CREATE TABLE IF NOT EXISTS "CatalogPageCheck" (
  key bytea PRIMARY KEY,
  checked timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('read','missing','unknown')),
  weeks text[] NOT NULL DEFAULT '{}'
);
ALTER TABLE "CatalogPageCheck" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CatalogPageCheck" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "CatalogPageCheck" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "CatalogPageCheck" FROM authenticated; END IF;
END $$;
