-- A moderator's decision concerns one attempted read. It is neither a
-- successful crawl nor an attestation about every field on the public camp.
CREATE TABLE "CampSourceDecision" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  run text NOT NULL,
  attempted timestamptz NOT NULL,
  area text NOT NULL,
  website text,
  outcome text NOT NULL CHECK (outcome IN ('checked','corrected','later','hidden')),
  actor text NOT NULL,
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 1000),
  decided timestamptz NOT NULL DEFAULT clock_timestamp(),
  revisit timestamptz,
  CHECK ((outcome = 'later') = (revisit IS NOT NULL))
);
CREATE INDEX source_decision_latest ON "CampSourceDecision"(camp, decided DESC);
ALTER TABLE "CampSourceDecision" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CampSourceDecision" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "CampSourceDecision" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "CampSourceDecision" FROM authenticated; END IF;
END $$;
