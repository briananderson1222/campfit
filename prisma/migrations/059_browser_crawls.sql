-- Crawls staff start from the website for camps whose pages need a browser.
-- The website cannot run one, so the request waits here and the browser
-- crawler on GitHub reads it (scripts/browser-crawls.ts): at once when the
-- website can ask GitHub to start it, otherwise within ten minutes.
--
-- "options" carries what the website would have passed the crawl: a full
-- re-read, and the review a recrawl may replace. "run" is the crawl run that
-- read it, so the button that asked can follow it; "error" says why none ran.
CREATE TABLE "BrowserCrawl" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  camps text[] NOT NULL CHECK (cardinality(camps) BETWEEN 1 AND 100),
  actor text NOT NULL,
  options jsonb NOT NULL DEFAULT '{}'::jsonb,
  requested timestamptz NOT NULL DEFAULT clock_timestamp(),
  started timestamptz,
  run text,
  finished timestamptz,
  error text
);
CREATE INDEX browser_crawl_waiting ON "BrowserCrawl"(requested) WHERE finished IS NULL;
ALTER TABLE "BrowserCrawl" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "BrowserCrawl" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "BrowserCrawl" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "BrowserCrawl" FROM authenticated; END IF;
END $$;
