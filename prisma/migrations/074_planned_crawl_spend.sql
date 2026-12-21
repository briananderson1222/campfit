-- NULL preserves existing scheduling. Limit estimated model spend per scheduled batch.
ALTER TABLE "CrawlSchedule" ADD COLUMN "plannedCents" integer
  CHECK ("plannedCents" BETWEEN 0 AND 100000);
