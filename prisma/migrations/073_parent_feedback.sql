-- Parent feedback (lib/parent-feedback.ts): "Would you send your child back?"
-- One private row per account, camp and attended calendar year. No child
-- details, names, email or free text: an answer, up to three fixed positive
-- tags and when the parent stated their child attended. Read by the server
-- only; the public sees an aggregate from at least 5 accounts. Removed with
-- the account or the camp.
CREATE TABLE IF NOT EXISTS "ParentFeedback" (
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "campId" text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  year smallint NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  answer text NOT NULL CHECK (answer IN ('yes','maybe','no')),
  tags text[] NOT NULL DEFAULT '{}'
    CHECK (tags <@ ARRAY['pickup','communication','organization']::text[]
      AND cardinality(tags) <= 3 AND array_position(tags, NULL) IS NULL),
  "attestedAt" timestamptz NOT NULL DEFAULT now(),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId", "campId", year)
);
CREATE INDEX IF NOT EXISTS "ParentFeedback_campId_year" ON "ParentFeedback" ("campId", year);

ALTER TABLE "ParentFeedback" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ParentFeedback" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "ParentFeedback" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "ParentFeedback" FROM authenticated; END IF;
END $$;
