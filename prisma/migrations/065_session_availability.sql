-- 065_session_availability.sql — the provider's own observed state for one
-- session (open, full, waitlist, closed, coming soon, unknown), read from an
-- authorized source, and opt-in alerts when a full or waitlisted session
-- genuinely reopens. Roadmap packages L–M (docs/session-availability.md).
--
-- Three facts stay separate (docs/decisions/registration-status.md):
--   the registration window   Camp.registration* (unchanged here)
--   the provider's observed state for a session   these tables
--   the family's own enrollment   never stored here
-- Nothing here changes "SessionBooking", the holiday calendar sync, camp
-- registration status, opening reminders, saves, follows or verification.
-- Nothing reads or writes these tables while the CAMPFIT_AVAILABILITY*
-- switches are off.

-- One authorized source: an operator-confirmed export (EXPORT) or a feed
-- (FEED) with written permission, a named contact and explicit status
-- definitions. "state": TEST records observations and metrics and never
-- alerts; ACTIVE may alert; PAUSED is the source's own stop switch.
-- "authoritative": one feed event is enough for a reopening; otherwise two
-- consistent reads from separate runs are required.
CREATE TABLE "AvailabilitySource" (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('EXPORT','FEED')),
  state text NOT NULL DEFAULT 'TEST' CHECK (state IN ('TEST','ACTIVE','PAUSED')),
  authoritative boolean NOT NULL DEFAULT false,
  "feedUrl" text CHECK ("feedUrl" ~ '^https://[^[:space:]/?#]+[^[:space:]]*$' AND length("feedUrl") <= 2000),
  "refreshMinutes" integer CHECK ("refreshMinutes" BETWEEN 30 AND 10080),
  "ttlMinutes" integer NOT NULL CHECK ("ttlMinutes" BETWEEN 30 AND 20160),
  "statusMap" jsonb NOT NULL CHECK (jsonb_typeof("statusMap") = 'object'),
  "timeZone" text NOT NULL DEFAULT 'America/Denver' CHECK (length("timeZone") BETWEEN 3 AND 64),
  "permissionRef" text NOT NULL CHECK (length("permissionRef") BETWEEN 3 AND 300),
  contact text NOT NULL CHECK (length(contact) BETWEEN 3 AND 200),
  "nextFetchAt" timestamptz,
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  version integer NOT NULL DEFAULT 1,
  "createdBy" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'FEED') = ("feedUrl" IS NOT NULL)),
  CHECK ((kind = 'FEED') = ("refreshMinutes" IS NOT NULL))
);

-- The listings a source may describe. An observation for any other listing's
-- session is never applied, whatever the row says.
CREATE TABLE "AvailabilitySourceCamp" (
  source text NOT NULL REFERENCES "AvailabilitySource"(id) ON DELETE CASCADE,
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  PRIMARY KEY (source, camp)
);

-- What a session looked like when it was bound. Any change to its dates,
-- times, label, grades, ages or archive state changes this value, which
-- invalidates the binding and the current state.
CREATE FUNCTION session_availability_revision(s "CampSchedule") RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT md5(jsonb_build_array(s.label, s."startDate", s."endDate", s."startTime", s."endTime",
    s."minGrade", s."maxGrade", s."minAge", s."maxAge", s."archivedAt" IS NOT NULL)::text)
$$;

-- One external session ID mapped to one CampFit session. Never moved to a
-- replacement session by title; staff retire it and bind again.
CREATE TABLE "AvailabilityBinding" (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source text NOT NULL REFERENCES "AvailabilitySource"(id) ON DELETE CASCADE,
  "externalId" text NOT NULL CHECK (length("externalId") BETWEEN 1 AND 200),
  session text NOT NULL REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  revision text NOT NULL,
  state text NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE','RETIRED')),
  "boundBy" text NOT NULL,
  "boundAt" timestamptz NOT NULL DEFAULT now(),
  "retiredAt" timestamptz,
  CHECK ((state = 'RETIRED') = ("retiredAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "AvailabilityBinding_external" ON "AvailabilityBinding"(source, "externalId") WHERE state = 'ACTIVE';
CREATE UNIQUE INDEX "AvailabilityBinding_session" ON "AvailabilityBinding"(session) WHERE state = 'ACTIVE';

-- One import or fetch. "digest" detects the same export pasted twice.
CREATE TABLE "AvailabilityRun" (
  id text PRIMARY KEY,
  source text NOT NULL REFERENCES "AvailabilitySource"(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('IMPORT','FETCH','STAFF')),
  ok boolean NOT NULL,
  error text CHECK (length(error) <= 120),
  rows integer NOT NULL DEFAULT 0,
  counts jsonb NOT NULL DEFAULT '{}',
  digest text,
  "confirmedBy" text,
  "startedAt" timestamptz NOT NULL DEFAULT now(),
  "finishedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "AvailabilityRun_source_idx" ON "AvailabilityRun"(source, "startedAt" DESC);

-- Append-only: every row a source gave, applied or not, and why.
CREATE TABLE "AvailabilityObservation" (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source text NOT NULL REFERENCES "AvailabilitySource"(id) ON DELETE CASCADE,
  run text NOT NULL REFERENCES "AvailabilityRun"(id) ON DELETE CASCADE,
  "externalId" text NOT NULL CHECK (length("externalId") BETWEEN 1 AND 200),
  session text REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  revision text,
  status text NOT NULL CHECK (status IN ('OPEN','FULL','WAITLIST','CLOSED','COMING_SOON','UNKNOWN')),
  "rawStatus" text NOT NULL CHECK (length("rawStatus") <= 60),
  "rowStart" date,
  "rowEnd" date,
  "observedAt" timestamptz NOT NULL,
  "receivedAt" timestamptz NOT NULL DEFAULT now(),
  "expiresAt" timestamptz NOT NULL CHECK ("expiresAt" > "observedAt"),
  evidence text NOT NULL CHECK (length(evidence) BETWEEN 1 AND 500),
  origin text NOT NULL DEFAULT 'SOURCE' CHECK (origin IN ('SOURCE','STAFF')),
  outcome text NOT NULL CHECK (outcome IN ('APPLIED','OUT_OF_ORDER','STALE','UNMATCHED','QUARANTINED','PAUSED')),
  reason text CHECK (length(reason) <= 60),
  UNIQUE (source, "externalId", "observedAt", origin)
);
CREATE INDEX "AvailabilityObservation_session_idx" ON "AvailabilityObservation"(session, "observedAt" DESC);
CREATE INDEX "AvailabilityObservation_quarantine_idx" ON "AvailabilityObservation"(source, "receivedAt" DESC)
  WHERE outcome IN ('UNMATCHED','QUARANTINED');

-- A confirmed full or waitlist → open transition. One ID per reopening;
-- "watchers" is the number of active watches when it was detected (the
-- projected emails while sends are off).
CREATE TABLE "AvailabilityReopening" (
  id text PRIMARY KEY,
  session text NOT NULL REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  source text NOT NULL REFERENCES "AvailabilitySource"(id) ON DELETE CASCADE,
  "fromStatus" text NOT NULL CHECK ("fromStatus" IN ('FULL','WAITLIST')),
  opened bigint NOT NULL REFERENCES "AvailabilityObservation"(id) ON DELETE CASCADE,
  confirmed bigint NOT NULL REFERENCES "AvailabilityObservation"(id) ON DELETE CASCADE,
  "detectedAt" timestamptz NOT NULL DEFAULT now(),
  watchers integer NOT NULL DEFAULT 0
);
CREATE INDEX "AvailabilityReopening_detected_idx" ON "AvailabilityReopening"("detectedAt" DESC);

CREATE FUNCTION availability_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Cascades from a deleted listing, session or source are the only removals.
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER availability_observation_append_only BEFORE UPDATE OR DELETE ON "AvailabilityObservation"
  FOR EACH ROW EXECUTE FUNCTION availability_append_only();
CREATE TRIGGER availability_reopening_append_only BEFORE UPDATE OR DELETE ON "AvailabilityReopening"
  FOR EACH ROW EXECUTE FUNCTION availability_append_only();

-- The current state per session, derived from the observations. "pending"
-- is a first open read after full or waitlist from a source that needs a
-- second consistent read. "reopening" stays until the next non-open state.
CREATE TABLE "SessionAvailability" (
  session text PRIMARY KEY REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  source text NOT NULL REFERENCES "AvailabilitySource"(id) ON DELETE CASCADE,
  observation bigint NOT NULL REFERENCES "AvailabilityObservation"(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('OPEN','FULL','WAITLIST','CLOSED','COMING_SOON','UNKNOWN')),
  "observedAt" timestamptz NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  revision text NOT NULL,
  run text NOT NULL,
  pending bigint REFERENCES "AvailabilityObservation"(id) ON DELETE SET NULL,
  "pendingFrom" text CHECK ("pendingFrom" IN ('FULL','WAITLIST')),
  "pendingRun" text,
  reopening text REFERENCES "AvailabilityReopening"(id) ON DELETE SET NULL,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

-- A changed session invalidates its current state.
CREATE FUNCTION clear_session_availability() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "SessionAvailability" WHERE session = OLD.id;
  RETURN NEW;
END
$$;
CREATE TRIGGER clear_session_availability AFTER UPDATE ON "CampSchedule" FOR EACH ROW
WHEN (session_availability_revision(OLD) IS DISTINCT FROM session_availability_revision(NEW))
EXECUTE FUNCTION clear_session_availability();

-- A family's request to hear when one session reopens. Independent of saves,
-- follows and date watches. Expires when the session starts.
CREATE TABLE "SessionWatch" (
  id text PRIMARY KEY,
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  session text NOT NULL REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  season integer NOT NULL CHECK (season BETWEEN 2020 AND 2100),
  channel text NOT NULL DEFAULT 'EMAIL' CHECK (channel IN ('EMAIL')),
  state text NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE','PAUSED','STOPPED')),
  token text NOT NULL UNIQUE CHECK (length(token) >= 32),
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "changedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("userId", session, channel)
);
CREATE INDEX "SessionWatch_session_idx" ON "SessionWatch"(session) WHERE state = 'ACTIVE';

-- One delivery per watch and reopening. SHADOW: recorded while sends are
-- off or the source is in test; never emailed.
CREATE TABLE "SessionAlertDelivery" (
  id text PRIMARY KEY,
  watch text NOT NULL REFERENCES "SessionWatch"(id) ON DELETE CASCADE,
  reopening text NOT NULL REFERENCES "AvailabilityReopening"(id) ON DELETE CASCADE,
  session text NOT NULL REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('PENDING','SENT','FAILED','SUPPRESSED','SHADOW')),
  reason text CHECK (length(reason) <= 60),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  "claimedAt" timestamptz,
  "sentAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (watch, reopening)
);
CREATE INDEX "SessionAlertDelivery_user_idx" ON "SessionAlertDelivery"("userId", "sentAt" DESC);

ALTER TABLE "AvailabilitySource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AvailabilitySourceCamp" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AvailabilityBinding" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AvailabilityRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AvailabilityObservation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AvailabilityReopening" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SessionAvailability" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SessionWatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SessionAlertDelivery" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AvailabilitySource", "AvailabilitySourceCamp", "AvailabilityBinding", "AvailabilityRun",
  "AvailabilityObservation", "AvailabilityReopening", "SessionAvailability", "SessionWatch",
  "SessionAlertDelivery" FROM PUBLIC;
REVOKE ALL ON SEQUENCE "AvailabilityBinding_id_seq", "AvailabilityObservation_id_seq" FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON "AvailabilitySource", "AvailabilitySourceCamp", "AvailabilityBinding",
        "AvailabilityRun", "AvailabilityObservation", "AvailabilityReopening", "SessionAvailability",
        "SessionWatch", "SessionAlertDelivery" FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON SEQUENCE "AvailabilityBinding_id_seq", "AvailabilityObservation_id_seq" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
