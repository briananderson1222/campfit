-- Private audit trail. A watch is bound to this listing, location and source.
CREATE TABLE "DateWatch" (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  camp text NOT NULL REFERENCES "Camp"(id) ON DELETE CASCADE,
  binding text NOT NULL,
  actor text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('policy','check','publish','undo')),
  happened timestamptz NOT NULL DEFAULT clock_timestamp(),
  revisit timestamptz,
  booking text,
  proof jsonb NOT NULL DEFAULT '[]',
  added jsonb,
  CHECK ((kind='publish') = (added IS NOT NULL))
);
CREATE INDEX date_watch_history ON "DateWatch"(camp, binding, id DESC);
ALTER TABLE "DateWatch" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "DateWatch" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "DateWatch" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "DateWatch" FROM authenticated; END IF;
END $$;

-- Provider announced the full schedule for January 19. Noon MT is the
-- check time only. This does not set a registration or session date.
INSERT INTO "DateWatch"(camp,binding,actor,kind,revisit)
SELECT c.id, md5(jsonb_build_array(c."communitySlug",c."providerId",c.name,c.city,c.address,c."websiteUrl")::text),
  'provider-announcement','policy','2027-01-19 12:00 America/Denver'::timestamptz
FROM "Camp" c WHERE c.slug='telluride-academy-summer' AND c."communitySlug"='telluride'
  AND c."websiteUrl"='https://tellurideacademy.org/' AND c."archivedAt" IS NULL
  AND now() < '2027-01-19 12:00 America/Denver'::timestamptz;

UPDATE "CrawlSchedule" SET "responseBudget"=0,"updatedAt"=now()
WHERE id='default' AND enabled AND "responseBudget"=-1;
