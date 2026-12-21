-- 060_registration_prep.sql — the few things a family can do before a camp's
-- registration opens (make an account, find the waiver, apply for aid), as
-- staff read them on the provider's own page. One checklist per listing and
-- season. Staff write it; families see it only while it is published, its
-- season is current, its review has not expired, and the listing still has
-- the website and community it had at review (lib/registration-prep.ts).
--
-- A checklist is not a listing value. It never changes the listing's
-- registration status or dates, reminders, verification or saved plans, and
-- nothing reads it unless the CAMPFIT_REGISTRATION_PREP switch is on.
--
-- "revision": the steps families were shown. A change to a step's wording,
--   link or do-by date starts a new revision, which clears the check marks
--   families keep in their own browsers. A recheck with no change keeps it.
-- "listingWebsite" / "listingCommunity": the listing's own website and
--   community when staff last reviewed the steps. A change hides the
--   checklist until staff check it again.
-- "version": optimistic concurrency for the staff form.
CREATE TABLE "RegistrationPrep" (
  id text PRIMARY KEY,
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  season integer NOT NULL CHECK (season BETWEEN 2020 AND 2100),
  status text NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','WITHDRAWN')),
  steps jsonb NOT NULL CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) BETWEEN 1 AND 6),
  "sourceUrl" text NOT NULL CHECK ("sourceUrl" ~ '^https?://[^[:space:]]+$' AND length("sourceUrl") <= 2000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  "revisedAt" timestamptz NOT NULL DEFAULT now(),
  "reviewedOn" date NOT NULL,
  "expiresOn" date NOT NULL CHECK ("expiresOn" > "reviewedOn" AND "expiresOn" <= "reviewedOn" + 120),
  "reviewedBy" text NOT NULL,
  "listingWebsite" text,
  "listingCommunity" text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (camp, season)
);

-- Every staff decision on a checklist, with what it said at the time.
CREATE TABLE "RegistrationPrepLog" (
  id bigserial PRIMARY KEY,
  prep text NOT NULL REFERENCES "RegistrationPrep"(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('DRAFT','PUBLISH','RECHECK','WITHDRAW')),
  revision integer NOT NULL,
  snapshot jsonb NOT NULL,
  "changedBy" text NOT NULL,
  "changedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "RegistrationPrepLog_prep_idx" ON "RegistrationPrepLog"(prep, "changedAt" DESC);

ALTER TABLE "RegistrationPrep" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RegistrationPrepLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "RegistrationPrep", "RegistrationPrepLog" FROM PUBLIC;
REVOKE ALL ON SEQUENCE "RegistrationPrepLog_id_seq" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON "RegistrationPrep", "RegistrationPrepLog" FROM anon;
    REVOKE ALL ON SEQUENCE "RegistrationPrepLog_id_seq" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON "RegistrationPrep", "RegistrationPrepLog" FROM authenticated;
    REVOKE ALL ON SEQUENCE "RegistrationPrepLog_id_seq" FROM authenticated;
  END IF;
END $$;
