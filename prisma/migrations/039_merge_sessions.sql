-- A merge can now carry current sessions to the surviving listing. Record
-- where each moved session and session rate came from so that restoring the
-- merged listing returns exactly those rows and nothing added afterwards.
ALTER TABLE "CampSchedule" ADD COLUMN IF NOT EXISTS "mergedFromCampId" text REFERENCES "Camp"(id);
ALTER TABLE "CampPricing" ADD COLUMN IF NOT EXISTS "mergedFromCampId" text REFERENCES "Camp"(id);
CREATE INDEX IF NOT EXISTS "CampSchedule_mergedFromCampId" ON "CampSchedule" ("mergedFromCampId")
  WHERE "mergedFromCampId" IS NOT NULL;
