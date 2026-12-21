-- 061_registration_events.sql — reviewed registration dates and the private
-- reminders families ask for (docs/registration-events.md).
--
-- A registration event is one dated step in a listing's season: a general or
-- priority-group opening, a closing, an aid deadline, or a lottery
-- application or result. Staff record it from the provider's own page.
-- Families see it only while it is published (or disputed, shown as
-- unconfirmed), its season is the listing's current one and at least one
-- session it applies to is still current (lib/registration-events.ts).
--
-- Nothing reads these tables while CAMPFIT_REGISTRATION_EVENTS and
-- CAMPFIT_REGISTRATION_REMINDERS are off, except the legacy reminder job's
-- check for an opening the new sender already emailed (so a rollback never
-- sends it twice).
--
-- "localDate" / "localTime": the provider's own civil date and wall time in
--   "timeZone". A missing time is a date-only event. "startsAt" is derived
--   from the three and is null when the time is missing or, for a draft,
--   ambiguous or nonexistent in that zone (a daylight-saving change).
-- "allSessions": the event applies to every session. Otherwise it applies to
--   the sessions in "RegistrationEventSession" only, so unlinking or archiving
--   the last one hides the event instead of broadening it.
-- "revision": the schedule a family was told. Kind, audience, date, time,
--   zone or session scope changing starts a new revision, which cancels
--   pending reminders and allows one correction to earlier recipients. Copy
--   edits (links, review date) keep it.
-- "version": optimistic concurrency for the staff form.
CREATE TABLE "RegistrationEvent" (
  id text PRIMARY KEY,
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  season integer NOT NULL CHECK (season BETWEEN 2020 AND 2100),
  kind text NOT NULL CHECK (kind IN ('OPENING','CLOSING','AID_DEADLINE','LOTTERY_APPLICATION','LOTTERY_RESULT')),
  audience text NOT NULL DEFAULT '' CHECK (length(audience) <= 60 AND audience = btrim(audience)),
  "localDate" date NOT NULL,
  "localTime" time(0),
  "timeZone" text NOT NULL CHECK ("timeZone" ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){1,2}$' AND length("timeZone") <= 64),
  "startsAt" timestamptz,
  "allSessions" boolean NOT NULL,
  status text NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','DISPUTED','WITHDRAWN')),
  -- Why staff should look again: 'time-ambiguous', 'time-nonexistent' or
  -- 'conflict' (a reviewed session date differs from this camp-wide one).
  "reviewNote" text CHECK ("reviewNote" IN ('time-ambiguous','time-nonexistent','conflict')),
  "sourceUrl" text NOT NULL CHECK ("sourceUrl" ~ '^https?://[^[:space:]]+$' AND length("sourceUrl") <= 2000),
  "officialUrl" text CHECK ("officialUrl" ~ '^https?://[^[:space:]]+$' AND length("officialUrl") <= 2000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  "revisedAt" timestamptz NOT NULL DEFAULT now(),
  "reviewedOn" date NOT NULL,
  "reviewedBy" text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CHECK ("startsAt" IS NULL OR "localTime" IS NOT NULL),
  -- A published or disputed event with a time always has its instant.
  CHECK (status IN ('DRAFT','WITHDRAWN') OR "localTime" IS NULL OR "startsAt" IS NOT NULL)
);
CREATE INDEX "RegistrationEvent_camp_idx" ON "RegistrationEvent"(camp, season);
CREATE INDEX "RegistrationEvent_date_idx" ON "RegistrationEvent"("localDate") WHERE status IN ('PUBLISHED','DISPUTED','WITHDRAWN');

-- The sessions an event applies to when it is not for all sessions.
CREATE TABLE "RegistrationEventSession" (
  event text NOT NULL REFERENCES "RegistrationEvent"(id) ON DELETE CASCADE,
  session text NOT NULL REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  PRIMARY KEY (event, session)
);
CREATE INDEX "RegistrationEventSession_session_idx" ON "RegistrationEventSession"(session);

-- A session link must stay inside the event's own camp.
CREATE FUNCTION registration_event_session_same_camp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM "RegistrationEvent" e JOIN "CampSchedule" s ON s."campId" = e.camp
    WHERE e.id = NEW.event AND s.id = NEW.session
  ) THEN
    RAISE EXCEPTION 'registration event session must belong to the event''s camp';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "RegistrationEventSession_same_camp" BEFORE INSERT OR UPDATE ON "RegistrationEventSession"
  FOR EACH ROW EXECUTE FUNCTION registration_event_session_same_camp();

-- Every staff decision on an event, with what it said at the time.
CREATE TABLE "RegistrationEventLog" (
  id bigserial PRIMARY KEY,
  event text NOT NULL REFERENCES "RegistrationEvent"(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('DRAFT','PUBLISH','DISPUTE','WITHDRAW','APPLY')),
  revision integer NOT NULL,
  snapshot jsonb NOT NULL,
  "changedBy" text NOT NULL,
  "changedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "RegistrationEventLog_event_idx" ON "RegistrationEventLog"(event, "changedAt" DESC);

-- A family's explicit request to be reminded of one event, by channel and
-- lead time. Saving a camp, following a search or a digest never adds one.
-- Deleting the row is revoking consent.
CREATE TABLE "RegistrationReminder" (
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  event text NOT NULL REFERENCES "RegistrationEvent"(id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'EMAIL' CHECK (channel IN ('EMAIL')),
  lead text NOT NULL CHECK (lead IN ('WEEK','DAY')),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId", event, channel, lead)
);
CREATE INDEX "RegistrationReminder_event_idx" ON "RegistrationReminder"(event);

-- One email: the deliveries it covers share its id, which is also the mail
-- provider's idempotency key, and its stored payload, so a retry after an
-- uncertain failure sends exactly the same message under the same key.
CREATE TABLE "RegistrationDeliveryBatch" (
  id text PRIMARY KEY,
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('PENDING','SENT','FAILED','SUPERSEDED')),
  attempts integer NOT NULL DEFAULT 0,
  "claimedAt" timestamptz,
  "sentAt" timestamptz,
  error text CHECK (length(error) <= 200),
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "RegistrationDeliveryBatch_due_idx" ON "RegistrationDeliveryBatch"(status, "claimedAt") WHERE status IN ('PENDING','FAILED');

-- The durable ledger: one row per account, event, schedule revision, channel
-- and lead time ('FIX' is the one correction for a revision). Never deleted
-- by a rollback; a switch turned off leaves it as it is.
CREATE TABLE "RegistrationDelivery" (
  id text PRIMARY KEY,
  "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  event text NOT NULL REFERENCES "RegistrationEvent"(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  channel text NOT NULL CHECK (channel IN ('EMAIL')),
  lead text NOT NULL CHECK (lead IN ('WEEK','DAY','FIX')),
  status text NOT NULL CHECK (status IN ('PENDING','SENT','FAILED','CANCELLED','SKIPPED')),
  reason text CHECK (length(reason) <= 40),
  batch text REFERENCES "RegistrationDeliveryBatch"(id) ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "sentAt" timestamptz,
  UNIQUE ("userId", event, revision, channel, lead)
);
CREATE INDEX "RegistrationDelivery_event_idx" ON "RegistrationDelivery"(event, status);
CREATE INDEX "RegistrationDelivery_batch_idx" ON "RegistrationDelivery"(batch);
CREATE INDEX "RegistrationDelivery_pending_idx" ON "RegistrationDelivery"("userId") WHERE status = 'PENDING' AND batch IS NULL;

ALTER TABLE "RegistrationEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RegistrationEventSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RegistrationEventLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RegistrationReminder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RegistrationDeliveryBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RegistrationDelivery" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "RegistrationEvent", "RegistrationEventSession", "RegistrationEventLog", "RegistrationReminder",
  "RegistrationDeliveryBatch", "RegistrationDelivery" FROM PUBLIC;
REVOKE ALL ON SEQUENCE "RegistrationEventLog_id_seq" FROM PUBLIC;
REVOKE ALL ON FUNCTION registration_event_session_same_camp() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON "RegistrationEvent", "RegistrationEventSession", "RegistrationEventLog", "RegistrationReminder",
      "RegistrationDeliveryBatch", "RegistrationDelivery" FROM anon;
    REVOKE ALL ON SEQUENCE "RegistrationEventLog_id_seq" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON "RegistrationEvent", "RegistrationEventSession", "RegistrationEventLog", "RegistrationReminder",
      "RegistrationDeliveryBatch", "RegistrationDelivery" FROM authenticated;
    REVOKE ALL ON SEQUENCE "RegistrationEventLog_id_seq" FROM authenticated;
  END IF;
END $$;
