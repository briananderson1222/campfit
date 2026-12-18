-- A camp's facts are often spread over several pages: what the camp is on one,
-- its dates and rates on another, its price grid in a PDF. "websiteUrl" stays
-- the camp's main page. These are the other pages a person has said are about
-- this camp. A crawl reads the main page and each of these as one record, and
-- every fact it proposes names the page it was read from. Private: never
-- shown to families.
ALTER TABLE "Camp" ADD COLUMN "morePages" text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality("morePages") <= 3 AND array_position("morePages", NULL) IS NULL);
