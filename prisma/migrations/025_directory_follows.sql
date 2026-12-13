-- The server resolves the owner from a verified session for every operation.
CREATE TABLE IF NOT EXISTS "DirectoryFollow" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "communitySlug" text NOT NULL,
  filters jsonb NOT NULL CHECK (jsonb_typeof(filters) = 'object'),
  seen text[] NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("userId", "communitySlug", filters)
);
ALTER TABLE "DirectoryFollow" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "DirectoryFollow" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "DirectoryFollow" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "DirectoryFollow" FROM authenticated;
  END IF;
END $$;
