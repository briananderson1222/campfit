-- A selection belongs to a specific saved camp, never to a shared plan.
CREATE TABLE "SavedSession" (
  save text NOT NULL REFERENCES "SavedCamp"(id) ON DELETE CASCADE,
  session text NOT NULL REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  PRIMARY KEY (save,session)
);
CREATE INDEX ON "SavedSession"(session);

CREATE TABLE "WeeklyDigest" (
  member text PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE,
  email text NOT NULL,
  token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  enabled timestamptz NOT NULL DEFAULT now(),
  sent text[] NOT NULL DEFAULT '{}',
  week date,
  attempt timestamptz,
  accepted timestamptz
);

-- Supplemental provider guidance never grants verification or changes a claim.
-- Retire guidance on schedule changes, including archive and reassignment.
CREATE TABLE "SessionHours" (
  session text PRIMARY KEY REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  guidance jsonb NOT NULL CHECK (jsonb_typeof(guidance)='object'),
  source text NOT NULL,
  digest text NOT NULL,
  observed timestamptz NOT NULL
);
CREATE FUNCTION clear_session_guidance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "SessionHours" WHERE session=OLD.id;
  RETURN NEW;
END
$$;
CREATE TRIGGER clear_session_guidance AFTER UPDATE ON "CampSchedule" FOR EACH ROW
WHEN ((OLD."campId",OLD.label,OLD."startDate",OLD."endDate",OLD."startTime",OLD."endTime",OLD."archivedAt")
  IS DISTINCT FROM (NEW."campId",NEW.label,NEW."startDate",NEW."endDate",NEW."startTime",NEW."endTime",NEW."archivedAt"))
EXECUTE FUNCTION clear_session_guidance();

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['SavedSession','WeeklyDigest','SessionHours'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC',target);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
      EXECUTE format('REVOKE ALL ON %I FROM anon',target);
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
      EXECUTE format('REVOKE ALL ON %I FROM authenticated',target);
    END IF;
  END LOOP;
END $$;

ALTER TABLE "PublicActivity" DROP CONSTRAINT "PublicActivity_event_check";
ALTER TABLE "PublicActivity" ADD CONSTRAINT "PublicActivity_event_check" CHECK (
  event IN ('home','directory','detail','calendar','compare','provider_visit','calendar_export','open_filters',
            'search_results','search_empty','camp_saved','open_session'));
