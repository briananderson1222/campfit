-- The picture a provider's own page offers for sharing (its og:image), kept
-- as a link only. CampFit stores no image and shows none to families. Staff
-- can see what listings would look like with pictures before anyone decides
-- whether to show, copy or license them.
-- A row with no link records that the page offered none.
CREATE TABLE "ListingImageLink" (
  camp text PRIMARY KEY REFERENCES "Camp"(id) ON DELETE CASCADE,
  url text CHECK (url IS NULL OR (url ~ '^https://[^[:space:]]+$' AND length(url) <= 2000)),
  alt text CHECK (alt IS NULL OR length(alt) BETWEEN 1 AND 300),
  page text NOT NULL,
  checked timestamptz NOT NULL DEFAULT now(),
  CHECK (alt IS NULL OR url IS NOT NULL)
);
ALTER TABLE "ListingImageLink" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ListingImageLink" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "ListingImageLink" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "ListingImageLink" FROM authenticated; END IF;
END $$;
