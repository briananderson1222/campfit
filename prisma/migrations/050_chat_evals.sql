-- Admin chat evaluations. The chat asks its model twice: once to choose one
-- of a fixed set of reports for a staff message, once to answer from that
-- report. A case is a staff message and the report (or reports) that answer
-- it. A run asks a chosen model every case against fixed sample reports, so
-- no live figure is sent and two runs are comparable. See migration 049.
ALTER TABLE "EvalRun" DROP CONSTRAINT "EvalRun_kind_check";
ALTER TABLE "EvalRun" ADD CONSTRAINT "EvalRun_kind_check" CHECK (kind IN ('crawler','chat'));

CREATE TABLE "ChatEvalCase" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message text NOT NULL UNIQUE CHECK (length(message) BETWEEN 3 AND 1000),
  -- The admin page the chat is open on (a key from lib/admin/chat-page), if any.
  page text CHECK (page IS NULL OR length(page) <= 40),
  -- Earlier turns, for a follow-up question.
  history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history) = 'array'),
  -- Every report that is a right choice for the message.
  reports text[] NOT NULL CHECK (cardinality(reports) BETWEEN 1 AND 8),
  -- The camp name a "listing" choice must carry.
  query text CHECK (query IS NULL OR length(query) BETWEEN 1 AND 80),
  source text NOT NULL CHECK (source IN ('starter','staff')),
  created timestamptz NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  retired timestamptz,
  "retiredBy" text,
  CHECK ((retired IS NULL) = ("retiredBy" IS NULL))
);

CREATE TABLE "ChatEvalResult" (
  run uuid NOT NULL REFERENCES "EvalRun"(id) ON DELETE CASCADE,
  "case" uuid NOT NULL REFERENCES "ChatEvalCase"(id) ON DELETE CASCADE,
  -- The report the model chose, when its choice could be read.
  picked text,
  routed boolean NOT NULL,
  -- Whether a listing choice named the camp. NULL when the case names none.
  named boolean,
  -- Whether the model wrote an answer the chat would show.
  answered boolean NOT NULL,
  -- Whether every figure in that answer is in the report. NULL without an answer.
  grounded boolean,
  tokens integer,
  ms integer,
  reason text CHECK (reason IS NULL OR length(reason) <= 300),
  finished timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run, "case")
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ChatEvalCase','ChatEvalResult'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON %I FROM anon', t); END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON %I FROM authenticated', t); END IF;
  END LOOP;
END $$;
