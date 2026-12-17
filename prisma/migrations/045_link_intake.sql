-- Every link staff hand over, and what became of it. A link the website
-- could not read without a browser waits here for the browser crawler.
CREATE TABLE "LinkIntake" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  url text NOT NULL CHECK (length(url) BETWEEN 1 AND 2000),
  area text NOT NULL,
  actor text NOT NULL,
  status text NOT NULL CHECK (status IN ('added','listed','queued','failed')),
  detail text,
  provider text,
  run text,
  outcome jsonb NOT NULL DEFAULT '{}'::jsonb,
  browser boolean NOT NULL DEFAULT false,
  submitted timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished timestamptz
);
CREATE INDEX link_intake_recent ON "LinkIntake"(submitted DESC);
CREATE UNIQUE INDEX link_intake_waiting ON "LinkIntake"(area, url) WHERE status = 'queued';
ALTER TABLE "LinkIntake" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "LinkIntake" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "LinkIntake" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "LinkIntake" FROM authenticated; END IF;
END $$;
