-- 066_provider_insights.sql — minimized daily counts behind the provider
-- insights view (docs/provider-season.md). Separate from "PublicActivity",
-- which stays unchanged.
--
-- Only daily totals are stored: no visitor, account, session cookie, IP
-- address, search text, ZIP code, location or child detail. Rows are added
-- only while CAMPFIT_PROVIDER_INSIGHTS_COLLECT is "on", never for a browser
-- sending Do Not Track or Global Privacy Control, and are deleted after 90
-- days by the daily cleanup (lib/private-requests.ts).
--
-- "ListingReferralDaily": clicks from a public listing page to the provider.
--   "session" is '' unless the clicked link named one session.
-- "AreaDemandDaily": completed directory searches with no matches, by
--   community, summer week ('' when not chosen) and activity ('' when not
--   chosen). Free-text and nearby searches are not counted.
-- "InsightCollectionDay": the days collection was switched on and for which
--   scope ("everywhere", or the listing IDs and community slugs named by the
--   switch). A zero is shown only for a listing or community covered on every
--   day of the window; otherwise it reads "not enough data". If the scope
--   changes during a day, the day keeps only what both scopes covered.
CREATE TABLE "ListingReferralDaily" (
  day date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Denver')::date,
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  session text NOT NULL DEFAULT '' CHECK (session ~ '^[A-Za-z0-9_-]{0,64}$'),
  total bigint NOT NULL DEFAULT 1 CHECK (total > 0),
  PRIMARY KEY (day, camp, session)
);
CREATE INDEX "ListingReferralDaily_camp_idx" ON "ListingReferralDaily"(camp, day);

CREATE TABLE "AreaDemandDaily" (
  day date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Denver')::date,
  community text NOT NULL CHECK (community ~ '^[a-z0-9-]{1,60}$'),
  week text NOT NULL DEFAULT '' CHECK (week = '' OR week ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'),
  activity text NOT NULL DEFAULT '' CHECK (activity ~ '^[A-Z_]{0,20}$'),
  total bigint NOT NULL DEFAULT 1 CHECK (total > 0),
  PRIMARY KEY (day, community, week, activity)
);

CREATE TABLE "InsightCollectionDay" (
  day date PRIMARY KEY DEFAULT (now() AT TIME ZONE 'America/Denver')::date,
  everywhere boolean NOT NULL,
  listings text[] NOT NULL DEFAULT '{}',
  communities text[] NOT NULL DEFAULT '{}'
);

ALTER TABLE "ListingReferralDaily" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AreaDemandDaily" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InsightCollectionDay" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ListingReferralDaily", "AreaDemandDaily", "InsightCollectionDay" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON "ListingReferralDaily", "AreaDemandDaily", "InsightCollectionDay" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON "ListingReferralDaily", "AreaDemandDaily", "InsightCollectionDay" FROM authenticated;
  END IF;
END $$;
