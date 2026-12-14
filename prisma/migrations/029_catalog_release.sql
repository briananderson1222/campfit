-- One-time data batches with application-level evidence and audit logs.
CREATE TABLE "CatalogRelease" (name text PRIMARY KEY, applied timestamptz NOT NULL DEFAULT now());
ALTER TABLE "CatalogRelease" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CatalogRelease" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "CatalogRelease" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "CatalogRelease" FROM authenticated; END IF;
END $$;
