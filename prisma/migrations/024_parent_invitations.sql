-- Only a public code leaves the server. The signing key binds signup time
-- to that code without retaining records of visitors who never sign up.
CREATE TABLE IF NOT EXISTS "ParentInvite" (
  "userId" text PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE,
  code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  "signingKey" uuid NOT NULL DEFAULT gen_random_uuid()
);
CREATE TABLE IF NOT EXISTS "ParentReferral" (
  "recipientId" text PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE,
  "inviterId" text NOT NULL REFERENCES "ParentInvite"("userId") ON DELETE CASCADE,
  "signupNonce" uuid NOT NULL UNIQUE,
  "qualifiedAt" timestamptz,
  CHECK ("recipientId" <> "inviterId")
);
CREATE INDEX IF NOT EXISTS "ParentReferral_inviter" ON "ParentReferral" ("inviterId") WHERE "qualifiedAt" IS NOT NULL;
ALTER TABLE "ParentInvite" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ParentReferral" ENABLE ROW LEVEL SECURITY;

-- The server owns account and save mutations. Supabase clients only use
-- Auth, and must never be able to read private lists or set entitlements.
REVOKE ALL ON "ParentInvite", "ParentReferral", "SavedCamp", "User" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "ParentInvite", "ParentReferral", "SavedCamp", "User" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "ParentInvite", "ParentReferral", "SavedCamp", "User" FROM authenticated;
  END IF;
END $$;
