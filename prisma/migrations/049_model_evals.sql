-- Model evaluations. A case is one provider page a person reviewed: the page
-- as it was read, the listing it was read for, and what the reviewer did with
-- each suggested field. A run reads the same stored pages with a chosen model
-- and answer limit, through the same code as a crawl, and scores what comes
-- back against the reviewers' decisions. Nothing here fetches a provider or
-- changes a listing.
CREATE TABLE "EvalCase" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The reviewed proposal and its listing. Plain text: the case outlives both.
  proposal text UNIQUE,
  camp text,
  listing jsonb NOT NULL CHECK (jsonb_typeof(listing) = 'object'),
  expected jsonb NOT NULL CHECK (jsonb_typeof(expected) = 'object'),
  -- The stored page, gzipped, so a case stays runnable after snapshots are pruned.
  page bytea NOT NULL CHECK (octet_length(page) BETWEEN 32 AND 1048576),
  "pageHash" text NOT NULL,
  -- A person's review, or the rule-based pass of December 2026.
  origin text NOT NULL CHECK (origin IN ('review','rule-review')),
  reviewed timestamptz NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  retired timestamptz,
  "retiredBy" text,
  CHECK ((retired IS NULL) = ("retiredBy" IS NULL))
);
CREATE INDEX eval_case_active ON "EvalCase"(created) WHERE retired IS NULL;

CREATE TABLE "EvalRun" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'crawler' CHECK (kind IN ('crawler')),
  model text NOT NULL CHECK (length(model) BETWEEN 3 AND 160),
  "answerLimit" integer NOT NULL CHECK ("answerLimit" BETWEEN 256 AND 32768),
  "caseLimit" integer NOT NULL CHECK ("caseLimit" BETWEEN 1 AND 500),
  "ruleReviews" boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','DONE','FAILED')),
  "startedBy" text NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  started timestamptz,
  finished timestamptz,
  reason text CHECK (reason IS NULL OR length(reason) <= 300)
);
CREATE INDEX eval_run_recent ON "EvalRun"(created DESC);

CREATE TABLE "EvalResult" (
  run uuid NOT NULL REFERENCES "EvalRun"(id) ON DELETE CASCADE,
  "case" uuid NOT NULL REFERENCES "EvalCase"(id) ON DELETE CASCADE,
  -- read: a program was read and scored. no-match: the reader could not tell
  -- which program was the listing. cut-off: the answer hit its limit.
  outcome text NOT NULL CHECK (outcome IN ('read','no-match','cut-off','error')),
  fields jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(fields) = 'object'),
  scored integer NOT NULL DEFAULT 0,
  matched integer NOT NULL DEFAULT 0,
  declined integer NOT NULL DEFAULT 0,
  repeated integer NOT NULL DEFAULT 0,
  tokens integer,
  calls integer,
  cutoffs integer,
  ms integer,
  reason text CHECK (reason IS NULL OR length(reason) <= 300),
  finished timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run, "case")
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['EvalCase','EvalRun','EvalResult'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON %I FROM anon', t); END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON %I FROM authenticated', t); END IF;
  END LOOP;
END $$;
