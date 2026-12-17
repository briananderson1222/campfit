-- Whether the provider's own calendar offered a session for booking when
-- CampFit last read it. An observation with a date, never a guarantee of
-- seats, a registration status or a verification. Retire it whenever the
-- session it describes changes, as with "SessionHours".
CREATE TABLE "SessionBooking" (
  session text PRIMARY KEY REFERENCES "CampSchedule"(id) ON DELETE CASCADE,
  bookable boolean NOT NULL,
  source text NOT NULL,
  observed timestamptz NOT NULL
);
CREATE FUNCTION clear_session_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "SessionBooking" WHERE session=OLD.id;
  RETURN NEW;
END
$$;
CREATE TRIGGER clear_session_booking AFTER UPDATE ON "CampSchedule" FOR EACH ROW
WHEN ((OLD.label,OLD."startDate",OLD."endDate",OLD."startTime",OLD."endTime",OLD."archivedAt")
  IS DISTINCT FROM (NEW.label,NEW."startDate",NEW."endDate",NEW."startTime",NEW."endTime",NEW."archivedAt"))
EXECUTE FUNCTION clear_session_booking();
ALTER TABLE "SessionBooking" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "SessionBooking" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "SessionBooking" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "SessionBooking" FROM authenticated; END IF;
END $$;
