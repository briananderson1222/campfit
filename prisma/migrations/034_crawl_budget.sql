-- Default observes only. Zero selects per-page adaptation. A positive value fixes the response limit.
ALTER TABLE "CrawlSchedule" ADD COLUMN "responseBudget" integer NOT NULL DEFAULT -1
  CHECK ("responseBudget" IN (-1,0,2048,4096,8192,16384)),
  ADD COLUMN "retryModel" text NOT NULL DEFAULT 'default' CHECK ("retryModel" IN ('default','glm-5.4'));
