-- Keys staff give their own assistants, such as Claude (lib/admin/agent-keys.ts).
-- Only a hash is kept. What a key may see is worked out on every use from the
-- person's current access, so a key ends with the access of its person. The
-- email is the one they were signed in with when they made it.
CREATE TABLE IF NOT EXISTS "AgentKey" (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  hash text NOT NULL UNIQUE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  "userId" text NOT NULL,
  email text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "lastUsedAt" timestamptz,
  "endedAt" timestamptz
);
CREATE INDEX IF NOT EXISTS agent_key_person ON "AgentKey" ("userId") WHERE "endedAt" IS NULL;
ALTER TABLE "AgentKey" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AgentKey" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "AgentKey" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "AgentKey" FROM authenticated; END IF;
END $$;
