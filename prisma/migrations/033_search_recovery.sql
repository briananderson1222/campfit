ALTER TABLE "PublicActivity" DROP CONSTRAINT "PublicActivity_event_check";
ALTER TABLE "PublicActivity" ADD CONSTRAINT "PublicActivity_event_check" CHECK (
  event IN ('home','directory','detail','calendar','compare','provider_visit','calendar_export','open_filters',
            'search_results','search_empty','camp_saved','open_session','search_save','search_provider','search_plan','match_return','search_recovered','search_widen_city','search_widen_week'));
