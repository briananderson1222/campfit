-- 062_care_quotes.sql — reviewed care and fee rules for the cost of a full
-- workday (roadmap E, docs/care-quotes.md). One care sheet per listing and
-- season, as staff read it on the provider's own page: care options (early,
-- late, bundled), fees in integer cents, closures and the operating week.
-- The quote itself is pure code (lib/care-quote.ts).
--
-- Nothing here changes "CampPricing" (tuition and its session links) or
-- "Camp"."paymentTerms". Nothing reads these tables unless the
-- CAMPFIT_CARE_QUOTES switch is on, and families see only a PUBLISHED sheet
-- for a public listing whose website is unchanged since the review.
--
-- "revision": what families were quoted. A change to any option, fee,
--   closure or scope starts a new one. "version": optimistic concurrency.
-- "listingWebsite": the listing's website at review. A change hides the
--   sheet until staff check it again.
-- "recheckReason": set when a session-specific fee was applied over a
--   camp-wide one (lib/care-quote-repository.ts applyReviewedCareFee).
-- "allSessions" plus "CareRuleSession": an explicit all-sessions scope, so
--   removing the last session link narrows a rule to none, never to all.
CREATE TABLE "CareSheet" (
  id text PRIMARY KEY,
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  season integer NOT NULL CHECK (season BETWEEN 2020 AND 2100),
  status text NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','WITHDRAWN')),
  "sourceUrl" text NOT NULL CHECK ("sourceUrl" ~ '^https?://[^[:space:]]+$' AND length("sourceUrl") <= 2000),
  "reviewedOn" date NOT NULL,
  "reviewedBy" text NOT NULL,
  "closedDates" date[] NOT NULL DEFAULT '{}' CHECK (cardinality("closedDates") <= 60),
  "operatingWeekdays" smallint[] NOT NULL DEFAULT '{1,2,3,4,5}'
    CHECK (cardinality("operatingWeekdays") BETWEEN 1 AND 7 AND "operatingWeekdays" <@ '{1,2,3,4,5,6,7}'::smallint[]),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  "revisedAt" timestamptz NOT NULL DEFAULT now(),
  "listingWebsite" text,
  "recheckReason" text CHECK (length("recheckReason") <= 500),
  version integer NOT NULL DEFAULT 1,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (camp, season)
);

CREATE TABLE "CareOption" (
  id text PRIMARY KEY,
  sheet text NOT NULL REFERENCES "CareSheet"(id) ON DELETE CASCADE,
  position smallint NOT NULL DEFAULT 0,
  kind text NOT NULL CHECK (kind IN ('EARLY','LATE','EXTENDED')),
  availability text NOT NULL CHECK (availability IN ('OFFERED','UNAVAILABLE','UNKNOWN')),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  "startTime" text CHECK ("startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  "endTime" text CHECK ("endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  weekdays smallint[] CHECK (weekdays IS NULL OR (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ '{1,2,3,4,5,6,7}'::smallint[])),
  "exceptDates" date[] NOT NULL DEFAULT '{}' CHECK (cardinality("exceptDates") <= 60),
  "allSessions" boolean NOT NULL,
  "separateEnrollment" boolean NOT NULL DEFAULT false,
  -- Offered care has both times, in order.
  CHECK (availability <> 'OFFERED' OR ("startTime" IS NOT NULL AND "endTime" IS NOT NULL AND "startTime" < "endTime"))
);
CREATE INDEX "CareOption_sheet_idx" ON "CareOption"(sheet);

CREATE TABLE "FeeRule" (
  id text PRIMARY KEY,
  sheet text NOT NULL REFERENCES "CareSheet"(id) ON DELETE CASCADE,
  position smallint NOT NULL DEFAULT 0,
  role text NOT NULL CHECK (role IN ('CARE','REGISTRATION','ANNUAL','MATERIALS','LUNCH','TRANSPORT','DEPOSIT','OTHER')),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  -- Null: charged, amount unknown. Never read as zero.
  "amountCents" integer CHECK ("amountCents" BETWEEN 0 AND 10000000),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  unit text NOT NULL CHECK (unit IN ('PER_DAY','PER_WEEK','PER_SESSION','PER_CHILD_SEASON','PER_CALENDAR_YEAR','PER_HOUSEHOLD')),
  condition text NOT NULL CHECK (condition IN ('REQUIRED','ELECTIVE')),
  eligibility text NOT NULL DEFAULT 'ALL' CHECK (eligibility IN ('ALL','MEMBER','NON_MEMBER','RESIDENT','NON_RESIDENT')),
  "careOption" text REFERENCES "CareOption"(id) ON DELETE CASCADE,
  "allSessions" boolean NOT NULL,
  "validFrom" date,
  "validTo" date,
  weekdays smallint[] CHECK (weekdays IS NULL OR (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ '{1,2,3,4,5,6,7}'::smallint[])),
  "creditedToTuition" boolean NOT NULL DEFAULT false,
  -- Explicit shared billing identity across listings. Never inferred from a domain.
  "billingKey" text CHECK ("billingKey" ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  CHECK ((role = 'CARE') = ("careOption" IS NOT NULL)),
  CHECK (role = 'DEPOSIT' OR NOT "creditedToTuition"),
  CHECK ("validFrom" IS NULL OR "validTo" IS NULL OR "validFrom" <= "validTo")
);
CREATE INDEX "FeeRule_sheet_idx" ON "FeeRule"(sheet);
CREATE INDEX "FeeRule_careOption_idx" ON "FeeRule"("careOption");

-- Session scope for a rule that is not for all sessions. Deleting a session
-- removes its links; the rule then covers fewer sessions, never more.
CREATE TABLE "CareRuleSession" (
  id bigserial PRIMARY KEY,
  sheet text NOT NULL REFERENCES "CareSheet"(id) ON DELETE CASCADE,
  option text REFERENCES "CareOption"(id) ON DELETE CASCADE,
  fee text REFERENCES "FeeRule"(id) ON DELETE CASCADE,
  schedule text NOT NULL REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  CHECK (num_nonnulls(option, fee) = 1)
);
CREATE UNIQUE INDEX "CareRuleSession_option_uidx" ON "CareRuleSession"(option, schedule) WHERE option IS NOT NULL;
CREATE UNIQUE INDEX "CareRuleSession_fee_uidx" ON "CareRuleSession"(fee, schedule) WHERE fee IS NOT NULL;
CREATE INDEX "CareRuleSession_sheet_idx" ON "CareRuleSession"(sheet);
CREATE INDEX "CareRuleSession_schedule_idx" ON "CareRuleSession"(schedule);

-- Every staff decision on a sheet, with what it said at the time.
CREATE TABLE "CareSheetLog" (
  id bigserial PRIMARY KEY,
  sheet text NOT NULL REFERENCES "CareSheet"(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('DRAFT','PUBLISH','WITHDRAW','APPLY')),
  revision integer NOT NULL,
  snapshot jsonb NOT NULL,
  "changedBy" text NOT NULL,
  "changedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "CareSheetLog_sheet_idx" ON "CareSheetLog"(sheet, "changedAt" DESC);

ALTER TABLE "CareSheet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CareOption" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FeeRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CareRuleSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CareSheetLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CareSheet", "CareOption", "FeeRule", "CareRuleSession", "CareSheetLog" FROM PUBLIC;
REVOKE ALL ON SEQUENCE "CareRuleSession_id_seq", "CareSheetLog_id_seq" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON "CareSheet", "CareOption", "FeeRule", "CareRuleSession", "CareSheetLog" FROM anon;
    REVOKE ALL ON SEQUENCE "CareRuleSession_id_seq", "CareSheetLog_id_seq" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON "CareSheet", "CareOption", "FeeRule", "CareRuleSession", "CareSheetLog" FROM authenticated;
    REVOKE ALL ON SEQUENCE "CareRuleSession_id_seq", "CareSheetLog_id_seq" FROM authenticated;
  END IF;
END $$;
