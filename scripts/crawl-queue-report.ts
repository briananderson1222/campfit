import { monitoredPage } from '@/lib/ingestion/program-moves';
import { SAME_VALUE_SQL, UNSTARTED_REVIEW_SQL } from '@/lib/admin/review-resolution';
import { dateLeads } from '@/lib/ingestion/date-links';
import { summerYear } from '@/lib/types';
import { coverageSummary, dailyBatch, refreshPlan } from '@/lib/admin/refresh-plan';
import { CONTEXT_FIELDS_SQL, NEWER_FIELDS_SQL, PAST_REGISTRATION_SQL } from '@/lib/admin/review-conflicts';
import { registrationDateInQuote } from '@/lib/ingestion/session-year';
import { validRegistrationDay } from '@/lib/admin/proposal-classification';
import { classifyError, failureReason } from '@/lib/admin/crawl-error-kind';
import { createHash } from 'node:crypto';
import { getPool } from '@/lib/db';
import { getQueueSummary, OPEN_CRAWL_ISSUE_SQL, RECENT_CRAWL_ISSUES_SQL, WEBSITE_SQL, PENDING_SQL } from '@/lib/admin/crawl-queue';
import { ACTIVE_CAMP_SQL, PUBLIC_CAMP_SQL } from '@/lib/public-camp';

// This runs in a public Actions job. Only emit aggregate counts and fixed
// configuration values, never raw errors, site content or account details.
async function report() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [schema] } = await client.query(`
      SELECT count(*) FILTER (WHERE table_name = 'Camp' AND column_name IN ('lastCrawlAttemptAt','lastExtractedContentDigest')) = 2 AS crawl,
        bool_or(table_name = 'SurveyReviewSession' AND column_name = 'binding') AS survey
      FROM information_schema.columns WHERE table_schema = 'public'`);
    console.log('Schema readiness', JSON.stringify(schema));
    const { rows: [directory] } = await client.query(`
      SELECT count(*)::int AS active, count(*) FILTER (WHERE ${WEBSITE_SQL})::int AS websites,
        count(DISTINCT c."websiteUrl")::int AS distinct_urls,
        count(*) FILTER (WHERE ${PENDING_SQL})::int AS pending,
        count(*) FILTER (WHERE c."lastCrawledAt" IS NULL)::int AS never_completed,
        max(c."lastCrawledAt") AS last_completion,
        count(*) FILTER (WHERE c."registrationStatus" = 'UNKNOWN')::int AS unknown_registration,
        count(*) FILTER (WHERE c."dataConfidence" = 'PLACEHOLDER')::int AS placeholders
      FROM "Camp" c WHERE ${ACTIVE_CAMP_SQL}`);
    console.log('Directory', JSON.stringify(directory));
    if (schema.crawl) console.log('Queue', JSON.stringify(await getQueueSummary(undefined, client)));
    const { rows: [reviews] } = await client.query(`
      SELECT count(*)::int AS proposals,
        count(*) FILTER (WHERE cardinality(${CONTEXT_FIELDS_SQL})>0)::int AS edited_since_crawl,
        count(*) FILTER (WHERE cardinality(${NEWER_FIELDS_SQL})>0)::int AS conflicting,
        count(*) FILTER (WHERE ${PAST_REGISTRATION_SQL})::int AS past_registration,
        count(*) FILTER (WHERE p."createdAt" < now() - interval '30 days')::int AS older_than_month,
        count(*) FILTER (WHERE p."snapshotRef" IS NULL OR p."snapshotBodyHash" IS NULL)::int AS missing_snapshot_ref,
        count(*) FILTER (WHERE p."proposedChanges" ? 'schedules')::int AS with_dates,
        count(*) FILTER (WHERE p."proposedChanges" ? 'pricing')::int AS with_prices
      FROM "CampChangeProposal" p JOIN "Camp" c ON c.id = p."campId"
      WHERE p.status = 'PENDING' AND ${ACTIVE_CAMP_SQL}`);
    console.log('Queue reviews', JSON.stringify(reviews));
    const { rows: [triage] } = await client.query(`
      WITH work AS (
        SELECT p.id, p."createdAt" < now()-interval '30 days' AS aged,
          (${UNSTARTED_REVIEW_SQL}) AS untouched, p."sourceUrl"=c."websiteUrl" AS same,
          p."crawlRunId" IS NOT NULL AS crawl, p."rawExtraction" ? 'incomplete' AS partial,
          (${PUBLIC_CAMP_SQL}) AS published, count(*) AS fields, count(*) FILTER (WHERE ${SAME_VALUE_SQL}) AS matched,
          count(*) FILTER (WHERE jsonb_typeof(f.value->'new')='array') AS lists,
          count(*) FILTER (WHERE f.key IN ('description','city','organizationName','category','campType')) AS descriptive,
          count(*) FILTER (WHERE f.key IN ('registrationOpenDate','registrationCloseDate') AND
             f.value->>'new' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND
             f.value->>'new' < to_char(p."createdAt" AT TIME ZONE 'America/Denver','YYYY-MM-DD')) AS expired,
          count(*) FILTER (WHERE EXISTS (SELECT FROM "CampChangeLog" e WHERE e."campId"=p."campId"
            AND e."proposalId" IS DISTINCT FROM p.id AND e."changedAt">p."createdAt" AND e."fieldName"=f.key)) AS superseded
        FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
        CROSS JOIN LATERAL jsonb_each(p."proposedChanges") f
        WHERE p.status='PENDING' AND ${ACTIVE_CAMP_SQL} AND NOT f.key=ANY(coalesce(p."appliedFields",'{}'))
        GROUP BY p.id, c.id
      )
      SELECT count(*)::int AS outstanding, count(*) FILTER (WHERE NOT untouched)::int AS protected,
        count(*) FILTER (WHERE matched=fields)::int AS identical,
        count(*) FILTER (WHERE superseded=fields)::int AS superseded,
        count(*) FILTER (WHERE expired=fields)::int AS expired,
        count(*) FILTER (WHERE descriptive=fields)::int AS descriptive,
        count(*) FILTER (WHERE lists>0)::int AS lists,
        count(*) FILTER (WHERE partial)::int AS partial,
        count(*) FILTER (WHERE untouched AND same AND crawl AND matched=fields)::int AS matchingUntouched,
        count(*) FILTER (WHERE untouched AND same AND crawl AND matched=fields AND published)::int AS matchingPublic,
        count(*) FILTER (WHERE NOT aged AND untouched AND same AND crawl AND descriptive=fields AND NOT partial)::int AS candidates
      FROM work`);
    console.log('Review triage',JSON.stringify(triage));
    // Count each old review once. Never log proposed values, source addresses or draft identities.
    const { rows: aged } = await client.query(`
      WITH older AS (
        SELECT CASE
          WHEN NOT (${UNSTARTED_REVIEW_SQL}) THEN 'resumeReview'
          WHEN NOT (${PUBLIC_CAMP_SQL}) THEN 'intake'
          WHEN p."crawlRunId" IS NULL THEN 'notCrawled'
          WHEN p."sourceUrl" IS DISTINCT FROM c."websiteUrl" THEN
            CASE WHEN EXISTS (SELECT FROM "CampChangeLog" edit
              WHERE edit."campId"=c.id AND edit."changedAt">p."createdAt" AND edit."fieldName"='websiteUrl'
              AND edit."oldValue"=to_jsonb(p."sourceUrl")::text AND edit."newValue"=to_jsonb(c."websiteUrl")::text)
            THEN 'sourceReplaced' ELSE 'sourceChanged' END
          WHEN ${PAST_REGISTRATION_SQL} THEN 'pastRegistration'
          ELSE 'sameSource' END AS reason,
          p."proposedChanges" AS changes, p."snapshotRef" IS NULL AS missing,
          c."lastCrawlAttemptAt" > now()-interval '24 hours' AS cooling,
          NOT EXISTS (SELECT FROM jsonb_each(p."proposedChanges") f WHERE ${SAME_VALUE_SQL} IS NOT TRUE) AS identical
        FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
        WHERE p.status='PENDING' AND p."createdAt"<now()-interval '30 days' AND ${ACTIVE_CAMP_SQL}
      )
      SELECT reason, count(*)::int AS total, count(*) FILTER (WHERE cooling)::int AS cooling,
        count(*) FILTER (WHERE missing)::int AS missing,
        count(*) FILTER (WHERE identical)::int AS identical,
        count(*) FILTER (WHERE changes ?| array['pricing','schedules','ageGroups','sessionHours'])::int AS lists,
        count(*) FILTER (WHERE changes - array['registrationOpenDate','registrationCloseDate','registrationStatus','registrationOpenTime']='{}'::jsonb)::int AS "onlyRegistration"
      FROM older GROUP BY reason ORDER BY reason`);
    console.log('Older review follow-up', JSON.stringify(aged));
    // Distinguish a past opening that was already old at capture from a
    // review that aged in the queue. Do not publish the quote or listing.
    const { rows: openings } = await client.query<{ day: string; excerpt: string | null; observed: string }>(`
      SELECT p."proposedChanges"#>>'{registrationOpenDate,new}' AS day,
        p."proposedChanges"#>>'{registrationOpenDate,excerpt}' AS excerpt,
        to_char(COALESCE(r."startedAt",p."createdAt") AT TIME ZONE 'America/Denver','YYYY-MM-DD') AS observed
      FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
        LEFT JOIN "CrawlRun" r ON r.id=p."crawlRunId"
      WHERE p.status='PENDING' AND ${ACTIVE_CAMP_SQL}
        AND p."proposedChanges" ? 'registrationOpenDate'
        AND NOT 'registrationOpenDate' = ANY(COALESCE(p."appliedFields",'{}'))`);
    const pastAtCapture = openings.filter(row => validRegistrationDay(row.day) && row.day < row.observed);
    console.log('Registration evidence', JSON.stringify({
      pending: openings.length, pastAtCapture: pastAtCapture.length,
      pastWithoutExactQuote: pastAtCapture.filter(row => !registrationDateInQuote(row.excerpt ?? '', row.day)).length,
      invalid: openings.filter(row => !validRegistrationDay(row.day)).length,
    }));
    const { rows: problems } = await client.query<{ slug: string; issue: string | null }>(`
      SELECT c.slug, issue.error AS issue FROM "Camp" c
      LEFT JOIN (${RECENT_CRAWL_ISSUES_SQL}) issue ON ${OPEN_CRAWL_ISSUE_SQL}
      WHERE ${ACTIVE_CAMP_SQL} AND (NOT ${WEBSITE_SQL} OR issue.camp_id IS NOT NULL)`);
    // Match public directory slugs offline without logging input text or URLs.
    const groups = new Map<string, string[]>();
    const reasons: Record<string, number> = {};
    for (const row of problems) {
      const reason = row.issue && failureReason(row.issue);
      if (reason) reasons[reason] = (reasons[reason] ?? 0) + 1;
      const kind = row.issue ? classifyError(row.issue) : 'INVALID_URL';
      const hashes = groups.get(kind) ?? [];
      hashes.push(createHash('sha256').update(row.slug).digest('hex').slice(0, 10));
      groups.set(kind, hashes);
    }
    console.log('Extraction and matching issues', JSON.stringify(reasons));
    for (const [kind, hashes] of groups) console.log('Queue issue', kind, hashes.length, hashes.join(','));
    const { rows: [sources] } = await client.query(`
      WITH sites AS (
        SELECT count(*) AS n, count(*) FILTER (WHERE ${PENDING_SQL}) AS previews
        FROM "Camp" c WHERE ${ACTIVE_CAMP_SQL} AND ${WEBSITE_SQL} GROUP BY split_part(c."websiteUrl", '#', 1)
      )
      SELECT count(*) AS sites, count(*) FILTER (WHERE n > 1) AS shared,
        sum(n) FILTER (WHERE n > 1) AS listings_on_shared_pages,
        sum(previews) FILTER (WHERE n > 1) AS pending_on_shared_pages FROM sites`);
    console.log('Queue sites', JSON.stringify(sources));
    const { rows: [changes] } = await client.query(`
      SELECT count(*)::int AS proposed,
        count(*) FILTER (WHERE cp."snapshotRef" IS NOT NULL AND cp."snapshotBodyHash" IS NOT NULL)::int AS snapshots,
        count(*) FILTER (WHERE cp."rawExtraction" ? 'incomplete')::int AS incomplete,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'schedules')::int AS dates,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'pricing')::int AS prices,
        count(*) FILTER (WHERE cp."proposedChanges" ? 'registrationStatus')::int AS registration
      FROM "CampChangeProposal" cp WHERE cp."createdAt" >= now() - interval '24 hours'`);
    console.log('Queue last day', JSON.stringify(changes));
    const { rows: [schedule] } = await client.query(`
      SELECT enabled, "responseBudget"=0 AS adaptive, "updatedBy" IS NULL AS untouched, priority IN ('stale','never_crawled') AS valid, priority = 'never_crawled' AS never_only,
        "batchSize" FROM "CrawlSchedule" WHERE id = 'default'`);
    console.log('Daily schedule', JSON.stringify(schedule));
    if (schema.crawl) {
      const plan = await refreshPlan(undefined, client);
      console.log('Public coverage', JSON.stringify(coverageSummary(plan)));
      const eligible = plan.filter(row => row.dateOnly && row.watch.slug);
      const browser = plan.filter(row => row.visible && row.problem && row.dates && row.watch.requiresRender && row.watch.slug);
      console.log('Scheduled date recovery', JSON.stringify({
        browserRequired: browser.map(row => createHash('sha256').update(row.watch.slug!).digest('hex').slice(0,10)),
        eligible: eligible.length, due: eligible.filter(row => row.due).length,
        keys: eligible.map(row => createHash('sha256').update(row.watch.slug!).digest('hex').slice(0,10)),
      }));
      const missing=plan.filter(r=>r.visible&&!r.dates);
      const groupCounts=(values:(string|null|undefined)[])=>{
        const counts:Record<string,number>={};
        for(const value of values) if(value)counts[value]=(counts[value]??0)+1;
        return counts;
      };
      // Count each failed public listing once. A date lead, review-only
      // observation or release announcement cannot clear a failed crawl.
      const failed = plan.filter(row => row.visible && row.problem);
      const season = summerYear(new Date());
      console.log('Public failure follow-up', JSON.stringify({
        total: failed.length,
        pending: failed.filter(row => row.pending).length,
        next: groupCounts(failed.map(({ dates, dateOnly, watch }) => {
          if (dates) return dateOnly ? 'compareSavedDates' : 'checkPublishedDates';
          if (watch.hold && !watch.observeOnly) return 'checkSource';
          if (watch.observeDue) return 'observeDuringReview';
          if (watch.due) return 'discoverDates';
          if (monitoredPage(watch.proof))
            return dateLeads(watch.proof, season).length ? 'checkDateLead' : 'reviewMovedSite';
          if (watch.proof[0]?.error) return 'unreadable';
          if (dateLeads(watch.proof, season).length) return 'checkDateLead';
          if (watch.revisit || watch.proof.some(page => page.announcementYear === season)) return 'awaitRelease';
          return watch.observeOnly ? 'watchDuringReview' : 'watchForDates';
        })),
      }));
      console.log('Adaptive cutoff retries by run', JSON.stringify(groupCounts(plan.map(row => row.cutoffRetry?.started))));
      const monitored = missing.filter((r) => monitoredPage(r.watch.proof));
      console.log(
        'Program moves',
        JSON.stringify({
          due: missing.filter((r) => r.watch.monitorDue).length,
          checked: monitored.length,
          ageDifferences: monitored.filter((r) => {
            const ages = monitoredPage(r.watch.proof)?.providerAges;
            return ages && r.watch.listedAges && ages !== r.watch.listedAges;
          }).length,
          failed: missing.filter((r) => r.watch.proof.some((p) => p.monitor && p.error)).length,
        }),
      );
      console.log('Date discovery',JSON.stringify({
        missing:missing.length, holds:groupCounts(missing.map(r=>r.watch.hold)),
        unreadable:groupCounts(missing.map(r=>r.watch.proof[0]?.error)),
        independentlyChecked:missing.filter(r=>r.watch.proof[0]?.error&&r.watch.reviewed).length,
        replacementPages:missing.filter(r=>r.watch.proof.some(p=>p.replacement&&p.ref&&!p.error)).length,
        moved:missing.filter(r=>r.watch.proof[0]?.movedHost).length,
        secondary:groupCounts(missing.flatMap(r=>r.watch.proof.slice(1).map(p=>p.error))),
        retry:missing.filter(r=>r.watch.retry).length,
        due:plan.filter(r=>r.watch.due||r.watch.observeDue).length,
        reviewOnly:missing.filter(r=>r.watch.observeOnly).length,
        reviewOnlyDue:missing.filter(r=>r.watch.observeDue).length,
        alongsideReview:plan.filter(r=>r.pending&&(r.watch.due||r.watch.observeDue)).length,
        reminders:plan.filter(r=>r.watch.revisit).length, observed:plan.filter(r=>r.watch.checked).length,
        leads:plan.filter(r=>!r.dates && r.visible && dateLeads(r.watch.proof,summerYear(new Date())).length).length,
        published:plan.filter(r=>r.watch.outcome==='publish').length,
      }));
      if (schedule?.valid) console.log('Daily eligible batch', dailyBatch(plan, {
        priority: schedule.never_only ? 'never_crawled' : 'stale', batchSize: schedule.batchSize,
      }).length);
    }
    const { rows } = await client.query(`
      SELECT "startedAt", "completedAt", "processedCamps", "errorCount", "newProposals",
        status = 'FAILED' AS failed, status = 'RUNNING' AS running, trigger = 'SCHEDULED' AS scheduled
      FROM "CrawlRun" ORDER BY "startedAt" DESC LIMIT 5`);
    console.log('Recent runs', JSON.stringify(rows));
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

report().catch(error => {
  console.error('Queue report failed', error.code ?? 'unknown');
  process.exitCode = 1;
}).finally(() => getPool().end());
