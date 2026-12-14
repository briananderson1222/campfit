-- Group size is fixed at creation. There is no upgrade of a private pair.
ALTER TABLE "FamilyPlan"
  ADD COLUMN guest text REFERENCES "User"(id) ON DELETE CASCADE,
  ADD COLUMN "guestCode" uuid UNIQUE,
  ADD COLUMN "guestHash" text,
  ADD CHECK (guest <> owner AND guest <> partner),
  ADD CHECK (("guestCode" IS NULL) = ("guestHash" IS NULL) AND (guest IS NULL OR "guestCode" IS NULL));

ALTER TABLE "PublicActivity" DROP CONSTRAINT "PublicActivity_event_check";
ALTER TABLE "PublicActivity" ADD CONSTRAINT "PublicActivity_event_check" CHECK (
  event IN ('home','directory','detail','calendar','compare','provider_visit','calendar_export','open_filters',
            'search_results','search_empty','camp_saved','open_session','search_save','search_provider','search_plan','match_return'));
