-- How a case's page was first read. A retry of a failed read asks for fewer
-- fields in smaller pieces, and an early recheck asks for named facts only.
-- A replay that asks differently is not the same test, so the case keeps
-- the mode (from the crawl's own log) and the replay uses it.
ALTER TABLE "EvalCase" ADD COLUMN read jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(read) = 'object');

UPDATE "EvalCase" c SET read = found.read
FROM (
  SELECT e.id, (
    SELECT jsonb_strip_nulls(jsonb_build_object(
      'focused', CASE WHEN entry->'budget'->>'focused' = 'true' THEN true END,
      'facts', CASE WHEN jsonb_typeof(entry->'facts') = 'array' THEN entry->'facts' END))
    FROM "CrawlRun" r,
      jsonb_array_elements(CASE WHEN jsonb_typeof(r."campLog") = 'array' THEN r."campLog" ELSE '[]'::jsonb END) entry
    WHERE r.id = p."crawlRunId" AND entry->>'campId' = p."campId" AND entry ? 'budget'
    LIMIT 1) AS read
  FROM "EvalCase" e JOIN "CampChangeProposal" p ON p.id = e.proposal
) found
WHERE found.id = c.id AND found.read IS NOT NULL;
