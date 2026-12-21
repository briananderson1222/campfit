import { getPool } from '@/lib/db';
import { programReader } from '@/lib/ingestion/date-programs';
import { coverageSummary, refreshPlan } from './refresh-plan';

export type OperationDay = {
  day: string;
  reads: number;
  dates: number;
  partial: number;
  errors: number;
  protected: number;
  observed: number;
  published: number;
  unreadable: number;
  undone: number;
  opened: number;
  approved: number;
  rejected: number;
  skipped: number;
  calls: number;
  cutoffs: number;
};

// Historical events and current work have different denominators. Keep
// Denver calendar days (including empty ones) and count each attempt once.
// Scope the entries themselves, even when a daily run spans communities.
export async function operationDays(scope?: string[]) {
  const { rows } = await getPool().query<OperationDay>(
    `
 WITH today AS (SELECT (now() AT TIME ZONE 'America/Denver')::date AS d),
 calendar AS (SELECT d-i AS day FROM today,generate_series(0,13) i),
 entries AS (
  SELECT (r."startedAt" AT TIME ZONE 'America/Denver')::date AS day,
    CASE WHEN e->>'status'='review_preserved' OR e->>'error' LIKE 'review-preserved:%' THEN 'protected'
      WHEN e->>'status'='error' THEN 'errors'
      WHEN e->>'incomplete' IS NOT NULL THEN 'partial'
      WHEN e->>'model'=$2 THEN 'dates' ELSE 'reads' END as outcome,
    CASE WHEN e#>>'{budget,calls}' ~ '^[0-9]{1,7}$' THEN (e#>>'{budget,calls}')::int END AS calls,
    CASE WHEN e#>>'{budget,cutoffs}' ~ '^[0-9]{1,7}$' THEN (e#>>'{budget,cutoffs}')::int END AS cutoffs
  FROM "CrawlRun" r CROSS JOIN LATERAL jsonb_array_elements(r."campLog") e
  WHERE r."startedAt">=((SELECT d-13 FROM today)::timestamp AT TIME ZONE 'America/Denver')
   AND e->>'status' IN ('ok','no_changes','error','review_preserved')
   AND ($1::text[] IS NULL OR EXISTS (SELECT FROM "Camp" c WHERE c.id=e->>'campId' AND c."communitySlug"=ANY($1)))
 ), crawls AS (
   SELECT day,count(*) FILTER(WHERE outcome='reads') AS reads,count(*) FILTER(WHERE outcome='dates') AS dates,
    count(*) FILTER(WHERE outcome='errors') AS errors,count(*) FILTER(WHERE outcome='partial') AS partial,
    count(*) FILTER(WHERE outcome='protected') AS protected,sum(calls) AS calls,sum(cutoffs) AS cutoffs
   FROM entries GROUP BY day
 ), discovery AS (
   SELECT (w.happened AT TIME ZONE 'America/Denver')::date AS day,
    count(*) FILTER(WHERE kind='check' AND w.proof->0->>'error' IS NULL) AS observed,
    count(*) FILTER(WHERE kind='check' AND w.proof->0->>'error' IS NOT NULL) AS unreadable,
    count(*) FILTER(WHERE kind='publish') AS published,count(*) FILTER(WHERE kind='undo') AS undone
   FROM "DateWatch" w JOIN "Camp" c ON c.id=w.camp
   WHERE w.happened>=((SELECT d-13 FROM today)::timestamp AT TIME ZONE 'America/Denver')
    AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1)) GROUP BY 1
 ), proposals AS (
   SELECT (event.happened AT TIME ZONE 'America/Denver')::date AS day,
    count(*) FILTER(WHERE outcome='new') AS opened, count(*) FILTER(WHERE outcome='APPROVED') AS approved,
    count(*) FILTER(WHERE outcome='REJECTED') AS rejected,count(*) FILTER(WHERE outcome='SKIPPED') AS skipped
   FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
   CROSS JOIN LATERAL (VALUES (p."createdAt",'new'),(p."reviewedAt",p.status::text)) event(happened,outcome)
   WHERE event.happened>=((SELECT d-13 FROM today)::timestamp AT TIME ZONE 'America/Denver')
    AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1)) GROUP BY 1
 )
 SELECT day::text,coalesce(reads,0)::int reads, coalesce(dates,0)::int dates,
  coalesce(errors,0)::int errors, coalesce(partial,0)::int partial, coalesce(protected,0)::int protected,
  coalesce(observed,0)::int observed,coalesce(unreadable,0)::int unreadable,coalesce(published,0)::int published,
  coalesce(undone,0)::int undone,coalesce(opened,0)::int opened,coalesce(approved,0)::int approved,
  coalesce(rejected,0)::int rejected,coalesce(skipped,0)::int skipped,
  coalesce(calls,0)::int calls,coalesce(cutoffs,0)::int cutoffs
 FROM calendar LEFT JOIN crawls USING(day) LEFT JOIN discovery USING(day) LEFT JOIN proposals USING(day)
 ORDER BY calendar.day`,
    [scope ?? null, 'traverse:' + programReader],
  );
  return scope ? rows.map((row) => ({ ...row, calls: 0, cutoffs: 0 })) : rows;
}

export async function operations(scope?: string[]) {
  const [plan, days] = await Promise.all([refreshPlan(scope), operationDays(scope)]);
  return { days, ...operationSummary(plan) };
}

export function operationSummary(plan: Awaited<ReturnType<typeof refreshPlan>>) {
  const coverage = coverageSummary(plan);
  return {
    coverage,
    ready: plan.filter((r) => r.due).length,
    automatic: plan.filter((r) => r.dateOnly && r.due).length,
    unreadable: plan.filter((r) => r.visible && !r.dates && r.watch.proof[0]?.error).length,
    failures: plan.filter((r) => r.problem).length,
  };
}
