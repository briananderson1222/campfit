-- 063_provider_season.sql — a director corrects several sessions of their
-- approved listings in one review (docs/provider-season.md).
--
-- Nothing here publishes. A batch becomes one ordinary pending "CampReport"
-- per camp, in the existing staff queue, plus the typed per-session changes
-- staff apply or reject. Access is rechecked against "ListingAccess" at
-- preview, at submission and when staff apply. Nothing reads or writes these
-- tables unless CAMPFIT_PROVIDER_SEASON is switched on.
--
-- "ProviderSeasonBatch": one submission, keyed by the member's stable
--   submission key so a retry never creates a second report. "payload" is a
--   hash of what was submitted; reusing a key for different changes is refused.
-- "ProviderSeasonCamp": the receipt for each camp in a batch (submitted,
--   already pending, stale, rejected, nothing to change) and, once staff
--   decide, their decision and the short message the director sees.
-- "ProviderSeasonChange": one typed change per session and field (or per camp
--   for the official link), with the value it replaces.
-- "ProviderAttestation": "Confirm unchanged" — a dated statement by the
--   director. It is not staff verification and never changes a badge.
CREATE TABLE "ProviderSeasonBatch" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "submissionKey" text NOT NULL CHECK ("submissionKey" ~ '^[A-Za-z0-9_-]{16,64}$'),
  payload text NOT NULL CHECK (payload ~ '^[0-9a-f]{64}$'),
  season integer NOT NULL CHECK (season BETWEEN 2020 AND 2100),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (member, "submissionKey")
);

CREATE TABLE "ProviderSeasonCamp" (
  batch uuid NOT NULL REFERENCES "ProviderSeasonBatch"(id) ON DELETE CASCADE,
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  "listingAccess" uuid REFERENCES "ListingAccess"(id) ON DELETE SET NULL,
  report text REFERENCES "CampReport"(id) ON DELETE SET NULL,
  outcome text NOT NULL CHECK (outcome IN ('SUBMITTED','PENDING','STALE','REJECTED','NOTHING')),
  version text NOT NULL,
  source text CHECK (source ~ '^https://[^[:space:]]+$' AND length(source) <= 1000),
  exceptions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(exceptions) = 'array'),
  decision text CHECK (decision IN ('APPLIED','REJECTED','CLARIFY')),
  "decisionNote" text CHECK (length("decisionNote") <= 500),
  "decidedBy" text,
  "decidedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch, camp),
  CHECK (decision IS NULL OR ("decidedBy" IS NOT NULL AND "decidedAt" IS NOT NULL))
);
CREATE INDEX "ProviderSeasonCamp_report_idx" ON "ProviderSeasonCamp"(report) WHERE report IS NOT NULL;
CREATE INDEX "ProviderSeasonCamp_camp_idx" ON "ProviderSeasonCamp"(camp, "createdAt" DESC);

CREATE TABLE "ProviderSeasonChange" (
  id bigserial PRIMARY KEY,
  batch uuid NOT NULL,
  camp text NOT NULL,
  session text REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  field text NOT NULL CHECK (field IN ('hours','early','pickup','careFee','deadline','link')),
  before jsonb,
  after jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','APPLIED','ACCEPTED','REJECTED','CLARIFY')),
  FOREIGN KEY (batch, camp) REFERENCES "ProviderSeasonCamp"(batch, camp) ON DELETE CASCADE,
  CHECK ((field = 'link') = (session IS NULL))
);
CREATE UNIQUE INDEX "ProviderSeasonChange_once" ON "ProviderSeasonChange"(batch, camp, COALESCE(session, ''), field);

CREATE TABLE "ProviderAttestation" (
  id bigserial PRIMARY KEY,
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  "listingAccess" uuid REFERENCES "ListingAccess"(id) ON DELETE SET NULL,
  member text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  season integer NOT NULL CHECK (season BETWEEN 2020 AND 2100),
  version text NOT NULL,
  "attestedOn" date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Denver')::date,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (camp, member, season, "attestedOn")
);
CREATE INDEX "ProviderAttestation_camp_idx" ON "ProviderAttestation"(camp, season, "attestedOn" DESC);

ALTER TABLE "ProviderSeasonBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderSeasonCamp" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderSeasonChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderAttestation" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ProviderSeasonBatch", "ProviderSeasonCamp", "ProviderSeasonChange", "ProviderAttestation" FROM PUBLIC;
REVOKE ALL ON SEQUENCE "ProviderSeasonChange_id_seq", "ProviderAttestation_id_seq" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON "ProviderSeasonBatch", "ProviderSeasonCamp", "ProviderSeasonChange", "ProviderAttestation" FROM anon;
    REVOKE ALL ON SEQUENCE "ProviderSeasonChange_id_seq", "ProviderAttestation_id_seq" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON "ProviderSeasonBatch", "ProviderSeasonCamp", "ProviderSeasonChange", "ProviderAttestation" FROM authenticated;
    REVOKE ALL ON SEQUENCE "ProviderSeasonChange_id_seq", "ProviderAttestation_id_seq" FROM authenticated;
  END IF;
END $$;
