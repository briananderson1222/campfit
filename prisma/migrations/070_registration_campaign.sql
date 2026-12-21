-- Optional first-touch source for the registration_2027 campaign only.
CREATE TABLE IF NOT EXISTS "RegistrationSignup" (
  "userId" text PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE,
  area text CHECK (area IN ('denver','colorado','boulder','northern-colorado','pikes-peak','yampa-valley','summit-county','pueblo','grand-valley','durango','telluride','albuquerque','austin')),
  source text NOT NULL CHECK (source IN ('onsite','email','partner','social','link','pta','parent_group','provider')),
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE "RegistrationSignup" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "RegistrationSignup" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "RegistrationSignup" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "RegistrationSignup" FROM authenticated; END IF;
END $$;
