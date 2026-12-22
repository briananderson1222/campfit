-- Every crawl staff start now waits here, not only those needing a browser.
-- The website never works after it has replied, so it can run on hosts that
-- stop a server between requests. A worker elsewhere reads the queue
-- (scripts/staff-crawls.ts). "beat" is its last sign of life: a request whose
-- worker went quiet is offered again.
ALTER TABLE "BrowserCrawl" RENAME TO "StaffCrawl";
ALTER INDEX browser_crawl_waiting RENAME TO staff_crawl_waiting;
ALTER TABLE "StaffCrawl" ADD COLUMN beat timestamptz;
