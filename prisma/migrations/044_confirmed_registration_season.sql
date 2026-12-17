-- A person who confirms a listing's registration status (the whole-listing
-- provider review, a single attestation) records that in the evidence store
-- and leaves the Camp row alone, so migration 043's tag never saw it. A
-- status confirmed this season then read as last season's.
--
-- A confirmation names the season of the day it was made, and never an
-- earlier one than the listing already holds. A withdrawal is not one.
CREATE FUNCTION tag_confirmed_registration_season() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Camp" c SET "registrationSeason" = greatest(c."registrationSeason",
      registration_season((NEW."createdAt" AT TIME ZONE 'America/Denver')::date, c."campTypes", c."campType"::text),
      registration_season(c."registrationOpenDate", c."campTypes", c."campType"::text))
  WHERE c.id = substring(NEW."claimId" from '^camp[.](.+)[.]field[.]registrationStatus$')
    AND (c."registrationStatus" <> 'UNKNOWN' OR c."registrationOpenDate" IS NOT NULL
      OR c."registrationCloseDate" IS NOT NULL OR c."registrationOpenTime" IS NOT NULL);
  RETURN NEW;
END
$$;
CREATE TRIGGER tag_confirmed_registration_season AFTER INSERT ON "SurfaceVerificationEvent"
  FOR EACH ROW WHEN (NEW.type = 'verification' AND NEW.status IN ('assumed','verified')
    AND NEW."claimId" LIKE 'camp.%.field.registrationStatus')
  EXECUTE FUNCTION tag_confirmed_registration_season();

-- Confirmations already recorded.
WITH confirmed AS (
  SELECT substring(e."claimId" from '^camp[.](.+)[.]field[.]registrationStatus$') AS camp, max(e."createdAt") AS at
  FROM "SurfaceVerificationEvent" e
  WHERE e.type = 'verification' AND e.status IN ('assumed','verified')
    AND e."claimId" LIKE 'camp.%.field.registrationStatus'
  GROUP BY 1
)
UPDATE "Camp" c SET "registrationSeason" = greatest(c."registrationSeason",
    registration_season((w.at AT TIME ZONE 'America/Denver')::date, c."campTypes", c."campType"::text),
    registration_season(c."registrationOpenDate", c."campTypes", c."campType"::text))
FROM confirmed w WHERE w.camp = c.id
  AND (c."registrationStatus" <> 'UNKNOWN' OR c."registrationOpenDate" IS NOT NULL
    OR c."registrationCloseDate" IS NOT NULL OR c."registrationOpenTime" IS NOT NULL);
