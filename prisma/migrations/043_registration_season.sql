-- A listing has one registration status, opening and closing. They describe
-- one season: the summer, or for a school-break program the school year.
-- Record which, so a status written last season is never read as this one.
--
-- A season is named for the year it ends in. Summer programs run September
-- through August, as everywhere else in the directory. School-break programs
-- follow the school year and turn over in June, because providers open the
-- coming year's days off over the summer.
ALTER TABLE "Camp" ADD COLUMN "registrationSeason" integer
  CHECK ("registrationSeason" BETWEEN 2020 AND 2100);

CREATE FUNCTION registration_season(day date, types text[], type text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT extract(year FROM day)::int + CASE WHEN extract(month FROM day) >=
    CASE WHEN coalesce(types[1], type) IN ('WINTER_BREAK','SCHOOL_BREAK') THEN 6 ELSE 9 END
    THEN 1 ELSE 0 END
$$;

-- Existing rows: the season of the last recorded write or approval, or of a
-- later opening date. Every edit is logged, so a row with neither still holds
-- what it was created with.
WITH written AS (
  SELECT c.id, greatest(
    c."createdAt" AT TIME ZONE 'UTC',
    (SELECT max(l."changedAt") FROM "CampChangeLog" l WHERE l."campId" = c.id
      AND l."fieldName" IN ('registrationStatus','registrationOpenDate','registrationCloseDate','registrationOpenTime')),
    (SELECT max((c."fieldSources"->k->>'approvedAt')::timestamptz)
      FROM unnest(ARRAY['registrationStatus','registrationOpenDate','registrationCloseDate','registrationOpenTime']) k
      WHERE jsonb_typeof(c."fieldSources") = 'object'
        AND c."fieldSources"->k->>'approvedAt' ~ '^20[0-9]{2}-[01][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$')
  ) AS at
  FROM "Camp" c
  WHERE c."registrationStatus" <> 'UNKNOWN' OR c."registrationOpenDate" IS NOT NULL
    OR c."registrationCloseDate" IS NOT NULL OR c."registrationOpenTime" IS NOT NULL
)
UPDATE "Camp" c SET "registrationSeason" = greatest(
  registration_season((w.at AT TIME ZONE 'America/Denver')::date, c."campTypes", c."campType"::text),
  registration_season(c."registrationOpenDate", c."campTypes", c."campType"::text))
FROM written w WHERE w.id = c.id;

-- Every later write is tagged here, so no editor, review or import can skip
-- it. A changed value or a newly approved one describes the current season,
-- or the season of a later opening date. Staff may set the season directly.
CREATE FUNCTION tag_registration_season() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  today date := (now() AT TIME ZONE 'America/Denver')::date;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."registrationSeason" IS DISTINCT FROM OLD."registrationSeason" THEN RETURN NEW; END IF;
    IF (NEW."registrationStatus", NEW."registrationOpenDate", NEW."registrationCloseDate", NEW."registrationOpenTime")
        IS NOT DISTINCT FROM
       (OLD."registrationStatus", OLD."registrationOpenDate", OLD."registrationCloseDate", OLD."registrationOpenTime")
      AND NOT EXISTS (
        SELECT FROM unnest(ARRAY['registrationStatus','registrationOpenDate','registrationCloseDate','registrationOpenTime']) k
        WHERE jsonb_typeof(NEW."fieldSources") = 'object' AND NEW."fieldSources"->k->>'approvedAt' IS NOT NULL
          AND NEW."fieldSources"->k->>'approvedAt' IS DISTINCT FROM
            CASE WHEN jsonb_typeof(OLD."fieldSources") = 'object' THEN OLD."fieldSources"->k->>'approvedAt' END)
    THEN RETURN NEW; END IF;
  ELSIF NEW."registrationSeason" IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF NEW."registrationStatus" = 'UNKNOWN' AND NEW."registrationOpenDate" IS NULL
      AND NEW."registrationCloseDate" IS NULL AND NEW."registrationOpenTime" IS NULL THEN
    NEW."registrationSeason" := NULL;
  ELSE
    NEW."registrationSeason" := greatest(
      registration_season(today, NEW."campTypes", NEW."campType"::text),
      registration_season(NEW."registrationOpenDate", NEW."campTypes", NEW."campType"::text));
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER tag_registration_season
  BEFORE INSERT OR UPDATE OF "registrationStatus","registrationOpenDate","registrationCloseDate",
    "registrationOpenTime","fieldSources"
  ON "Camp" FOR EACH ROW EXECUTE FUNCTION tag_registration_season();
