-- Keep representative feedback in the existing private, scoped reporting queue.
ALTER TABLE "CampReport"
  ADD COLUMN "providerProposal" text REFERENCES "CampChangeProposal"(id) ON DELETE SET NULL,
  ADD COLUMN "recrawlRequest" boolean NOT NULL DEFAULT false;
CREATE INDEX provider_feedback_by_proposal ON "CampReport" ("providerProposal") WHERE "providerProposal" IS NOT NULL;
CREATE INDEX provider_recrawl_by_camp ON "CampReport" ("campId", "createdAt") WHERE "recrawlRequest";
