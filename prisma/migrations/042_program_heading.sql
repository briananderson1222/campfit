-- The heading the provider's own page uses for this listing's program, when
-- it differs from the listing name ("Summer Camp" on a zoo's page). Staff copy
-- it from the page. The crawler then selects the one program under that
-- heading and keeps the listing name. Private: never shown to families.
ALTER TABLE "Camp" ADD COLUMN "programHeading" text
  CHECK ("programHeading" = btrim("programHeading") AND length("programHeading") BETWEEN 1 AND 120
    AND "programHeading" !~ '[[:cntrl:]]');
