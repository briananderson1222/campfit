-- Existing staff listings retain their visibility. Discovery writers must
-- explicitly stage their records, independently of field-level verification.
ALTER TABLE "Camp"
  ADD COLUMN IF NOT EXISTS "directoryStatus" text NOT NULL DEFAULT 'PUBLISHED'
    CHECK ("directoryStatus" IN ('DRAFT','PUBLISHED')),
  ADD COLUMN IF NOT EXISTS "mergedIntoId" text REFERENCES "Camp"(id);
ALTER TABLE "Provider" ADD COLUMN IF NOT EXISTS "mergedIntoId" text REFERENCES "Provider"(id);
CREATE INDEX IF NOT EXISTS "Camp_directory_drafts" ON "Camp" ("communitySlug","createdAt")
  WHERE "directoryStatus" = 'DRAFT' AND "archivedAt" IS NULL;
CREATE INDEX IF NOT EXISTS "Camp_mergedIntoId" ON "Camp" ("mergedIntoId") WHERE "mergedIntoId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "Provider_mergedIntoId" ON "Provider" ("mergedIntoId") WHERE "mergedIntoId" IS NOT NULL;

-- Track only the ids that moved. No family data goes into moderator history.
ALTER TABLE "SavedCamp" ADD COLUMN IF NOT EXISTS "mergedFromId" text REFERENCES "Camp"(id);
ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "mergedFromProviderId" text REFERENCES "Provider"(id);
