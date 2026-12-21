-- 064_household_planner.sql — private household planning (roadmap I–K).
--
-- Reviewed district calendars, and a parent's own household plan: numbered
-- campers ("Camper 1"), the days each needs care, and which saved sessions
-- each attends. Nothing here is a listing value, and nothing reads it unless
-- the CAMPFIT_HOUSEHOLD_PLANNER switch is on (lib/household-repository.ts).
--
-- Privacy: no child names, birth dates, schools or addresses. A plan exists
-- only after the parent chooses to keep it, belongs to one account and one
-- season, is never joined to "FamilyPlan" (Plan together), invitations,
-- public counts or email, and expires after its summer.

-- A reviewed district calendar, one row per revision. Staff import it from a
-- checked file (scripts/import-school-calendar.ts); families see only the
-- published revision. A newer revision asks families to review changed days.
-- "days": [{date, kind CLOSED|TEACHER_WORKDAY|EARLY_DISMISSAL, dismissal "HH:MM"|null}]
-- "partial": the exception list may be incomplete; the planner says so.
CREATE TABLE "SchoolCalendar" (
  id text PRIMARY KEY,
  district text NOT NULL CHECK (district ~ '^[a-z0-9-]{2,60}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  community text NOT NULL CHECK (community ~ '^[a-z0-9-]{2,60}$'),
  "schoolYear" text NOT NULL CHECK ("schoolYear" ~ '^[0-9]{4}-[0-9]{2}$'),
  zone text NOT NULL DEFAULT '' CHECK (length(zone) <= 60),
  "timeZone" text NOT NULL CHECK (length("timeZone") BETWEEN 3 AND 60),
  season integer NOT NULL CHECK (season BETWEEN 2020 AND 2100),
  revision integer NOT NULL CHECK (revision >= 1),
  status text NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','WITHDRAWN')),
  "summerStart" date,
  "summerEnd" date,
  days jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(days) = 'array' AND jsonb_array_length(days) <= 80),
  partial boolean NOT NULL,
  "sourceUrl" text NOT NULL CHECK ("sourceUrl" ~ '^https://[^[:space:]]+$' AND length("sourceUrl") <= 2000),
  "reviewedOn" date NOT NULL,
  "reviewedBy" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CHECK (("summerStart" IS NULL) = ("summerEnd" IS NULL) AND ("summerEnd" IS NULL OR "summerEnd" >= "summerStart")),
  UNIQUE (district, "schoolYear", zone, revision)
);
-- One published revision per district, year and zone.
CREATE UNIQUE INDEX "SchoolCalendar_published_idx" ON "SchoolCalendar"(district, "schoolYear", zone) WHERE status = 'PUBLISHED';

-- One household plan per account and season, created only when the parent
-- chooses to keep it. Deleting it deletes every camper, day and assignment.
CREATE TABLE "PlannerHousehold" (
  id text PRIMARY KEY,
  owner text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  season integer NOT NULL CHECK (season BETWEEN 2020 AND 2100),
  "consentedAt" timestamptz NOT NULL DEFAULT now(),
  "expiresOn" date NOT NULL,
  -- Days the parent said two adults will handle pickups at different camps.
  "pickupsResolved" date[] NOT NULL DEFAULT '{}' CHECK (cardinality("pickupsResolved") <= 400),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner, season)
);
CREATE INDEX "PlannerHousehold_expires_idx" ON "PlannerHousehold"("expiresOn");

CREATE TABLE "PlannerCamper" (
  id text PRIMARY KEY,
  household text NOT NULL REFERENCES "PlannerHousehold"(id) ON DELETE CASCADE,
  ordinal smallint NOT NULL CHECK (ordinal BETWEEN 1 AND 4),
  age smallint CHECK (age BETWEEN 2 AND 18),
  grade smallint CHECK (grade BETWEEN -1 AND 12),
  calendar text REFERENCES "SchoolCalendar"(id) ON DELETE SET NULL,
  "summerStart" date,
  "summerEnd" date,
  "dropOff" smallint NOT NULL CHECK ("dropOff" BETWEEN 0 AND 1439),
  pickup smallint NOT NULL CHECK (pickup BETWEEN 1 AND 1440 AND pickup > "dropOff"),
  weekdays smallint NOT NULL DEFAULT 31 CHECK (weekdays BETWEEN 1 AND 31),
  CHECK (("summerStart" IS NULL) = ("summerEnd" IS NULL) AND ("summerEnd" IS NULL OR "summerEnd" >= "summerStart")),
  UNIQUE (household, ordinal)
);
CREATE INDEX "PlannerCamper_calendar_idx" ON "PlannerCamper"(calendar);

-- A parent's change to one camper's day: needs care (optionally other
-- hours), no care needed, family care or travel.
CREATE TABLE "CareOverride" (
  camper text NOT NULL REFERENCES "PlannerCamper"(id) ON DELETE CASCADE,
  date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('NEED','NONE','FAMILY','TRAVEL')),
  start smallint CHECK (start BETWEEN 0 AND 1439),
  "end" smallint CHECK ("end" BETWEEN 1 AND 1440),
  CHECK ((start IS NULL) = ("end" IS NULL) AND (start IS NULL OR (kind = 'NEED' AND start < "end"))),
  PRIMARY KEY (camper, date)
);

-- Which camper attends a saved session. The parent's selection stays the
-- "SavedSession" row; losing it (unsaving the camp) removes its assignments.
-- "seen": the session's dates and times when the parent last confirmed it,
-- so a moved session asks for review instead of silently following.
CREATE TABLE "CamperAssignment" (
  camper text NOT NULL REFERENCES "PlannerCamper"(id) ON DELETE CASCADE,
  save text NOT NULL,
  session text NOT NULL,
  status text NOT NULL CHECK (status IN ('PLANNED','REGISTERED','WAITLISTED','BACKUP')),
  seen jsonb NOT NULL CHECK (jsonb_typeof(seen) = 'object'),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (camper, save, session),
  FOREIGN KEY (save, session) REFERENCES "SavedSession"(save, session) ON DELETE CASCADE
);
CREATE INDEX "CamperAssignment_selection_idx" ON "CamperAssignment"(save, session);

-- An assignment's saved camp must belong to the household's owner, whatever
-- code path writes it.
CREATE FUNCTION household_assignment_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM "PlannerCamper" c
    JOIN "PlannerHousehold" h ON h.id = c.household
    JOIN "SavedCamp" s ON s."userId" = h.owner
    WHERE c.id = NEW.camper AND s.id = NEW.save
  ) THEN
    RAISE EXCEPTION 'An assignment must use the household owner''s own saved camp' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER household_assignment_owner BEFORE INSERT OR UPDATE ON "CamperAssignment"
FOR EACH ROW EXECUTE FUNCTION household_assignment_owner();

-- The one-camper plan predates households. Its "remove from plan" request
-- (and any replay of an old one) deletes the SavedSession row directly; while
-- a camper is assigned to that session, refuse instead of cascading the
-- assignment away. Unsaving the camp, archiving or deleting the session, or
-- deleting the account still remove it: then a parent row is already gone.
CREATE FUNCTION keep_assigned_selection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT FROM "CamperAssignment" WHERE save = OLD.save AND session = OLD.session)
     AND EXISTS (SELECT FROM "SavedCamp" WHERE id = OLD.save)
     AND EXISTS (SELECT FROM "CampSchedule" WHERE id = OLD.session) THEN
    RAISE EXCEPTION 'This session is assigned to a camper' USING ERRCODE = 'CFHH1';
  END IF;
  RETURN OLD;
END
$$;
CREATE TRIGGER keep_assigned_selection BEFORE DELETE ON "SavedSession"
FOR EACH ROW EXECUTE FUNCTION keep_assigned_selection();

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['SchoolCalendar','PlannerHousehold','PlannerCamper','CareOverride','CamperAssignment'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', target);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON %I FROM anon', target);
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON %I FROM authenticated', target);
    END IF;
  END LOOP;
END $$;
