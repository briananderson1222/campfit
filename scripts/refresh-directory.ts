import { recoverProgramFacts } from '@/lib/admin/program-recovery';
import { monitoredPage } from '@/lib/ingestion/program-moves';
import { resolveRedundantReviews } from '@/lib/admin/review-resolution';
import { dateLeads } from '@/lib/ingestion/date-links';
import { summarizeBudgets } from '@/lib/ingestion/response-budget';
import { dateReader, discoveryRoot } from '@/lib/ingestion/date-discovery';
import { recordDateCheck, WatchConflict } from '@/lib/admin/date-watch';
import { cutoffTargets, dateBatch, factTargets, refreshPlan, scheduledTargets } from '@/lib/admin/refresh-plan';
import { getSchedule } from '@/lib/admin/schedule-repository';
import { closeRenderBrowser, tryCreateCampfitRenderImpl } from '@/lib/ingestion/render-fetch';
import { crawlRetryBlocker, getUncrawlableCamps } from '@/lib/admin/crawl-failure-repository';
import { getPool } from '@/lib/db';
import { exactDateSelection, parseRefreshSlugs } from '@/lib/admin/refresh-slugs';
import { resolveCrawlCandidates } from '@/lib/admin/crawl-priority';
import { getCrawlRun } from '@/lib/admin/crawl-repository';
import { classifyError } from '@/lib/admin/crawl-error-kind';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { dateRetryDecision, dateRetryProgram } from '@/lib/admin/date-retry';
import { calendarPages, dateProgram, programReader } from '@/lib/ingestion/date-programs';
import { CRAWLABLE_SQL, PENDING_SQL } from '@/lib/admin/crawl-queue';
import { summerYear } from '@/lib/types';
import { sectionReader } from '@/lib/ingestion/program-headings';
import { resolveExtractionProvider } from '@/lib/ingestion/resolve-extraction-provider';
import { enterPublicReporting, publicErrorCode } from './public-report';

// Never print site content, model output, or account information to public CI.
// No slugs, identifiers, URLs or raw errors either. See docs/public-workflow-privacy.md.
const log = enterPublicReporting();

// A booking calendar changes from day to day, so its listings are read on
// every scheduled run whether or not the last read failed. The read never
// calls a model. It adds new half days and records which can be booked.
async function followCalendars(dry: boolean, slugs?: string[]) {
  const { rows } = await getPool().query<{ id: string; slug: string; name: string; area: string; url: string }>(
    `SELECT c.id, c.slug, c.name, c."communitySlug" area, c."websiteUrl" url FROM "Camp" c
      LEFT JOIN "Provider" p ON p.id=c."providerId"
    WHERE c."websiteUrl"=ANY($1::text[]) AND c."directoryStatus"='PUBLISHED' AND ${CRAWLABLE_SQL}
      AND NOT ${PENDING_SQL} AND NOT COALESCE(p."requiresRender",false) AND ($2::text[] IS NULL OR c.slug=ANY($2))`,
    [calendarPages, slugs ?? null],
  );
  const targets = rows.filter((row) => {
    const program = dateProgram(row.url, row.area, row.slug, row.name);
    return program && 'reader' in program && (program.reader === 'holiday' || program.reader === 'momence');
  });
  log('Provider calendars', JSON.stringify({ dry, requested: slugs?.length, selected: targets.length }));
  if (slugs && targets.length !== slugs.length) return false;
  if (dry || !targets.length) return true;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) throw new Error('Storage unavailable');
  const ids = new Set(targets.map((row) => row.id));
  const result = await runCrawlPipeline({
    campIds: [...ids],
    retryUrls: new Map(targets.map((row) => [row.id, row.url])),
    dateChecks: { ids, captures: new Map() },
    trigger: 'SCHEDULED',
    triggeredBy: 'provider-calendar',
    discover: false,
    concurrency: 1,
  });
  const run = await getCrawlRun(result.id);
  log('Provider calendar results', JSON.stringify({
    processed: run?.processedCamps,
    errors: run?.errorCount,
    added: run?.campLog.filter((item) => item.fieldsChanged?.includes('schedules')).length,
  }));
  return !run?.errorCount;
}

async function refresh() {
  const retryDates = process.env.REFRESH_SCOPE === 'retry-dates';
  const scheduled = retryDates || process.env.REFRESH_SCOPE === 'daily' ? await getSchedule() : null;
  if (scheduled && !scheduled.enabled) {
    log('Daily refresh disabled');
    return;
  }
  const limit = scheduled?.batchSize ?? Number(process.env.REFRESH_LIMIT);
  if (!Number.isInteger(limit) || limit < 1 || limit > 300) throw new Error('Invalid limit');
  const campSlugs = parseRefreshSlugs(process.env.REFRESH_CAMP_SLUGS, process.env.REFRESH_SCOPE, limit);
  const cutoffRun = process.env.REFRESH_CUTOFF_RUN;
  if (!!cutoffRun !== (process.env.REFRESH_SCOPE === 'retry-cutoffs') || (cutoffRun && campSlugs))
    throw Object.assign(new Error('Check cutoff operation'), { code: 'INVALID_CUTOFF_OPERATION' });
  const dry = process.env.DRY_RUN !== 'false';
  if (scheduled) await followCalendars(dry).catch(() => log('Provider calendars failed'));
  // A requested calendar listing needs no earlier failure to be read again.
  if (process.env.REFRESH_SCOPE === 'check-dates' && campSlugs && (await followCalendars(true, campSlugs))) {
    if (!(await followCalendars(dry, campSlugs))) process.exitCode = 1;
    return;
  }
  if (process.env.REFRESH_SCOPE === 'check-facts') {
    const result = await recoverProgramFacts({slugs:campSlugs ?? []}, dry);
    log('Program facts', JSON.stringify(result));
    if (result.eligible !== campSlugs?.length || result.unreadable || result.changed) process.exitCode=1;
    return;
  }
  const cleanup = process.env.REFRESH_SCOPE === 'resolve-reviews';
  if (cleanup || (scheduled && !retryDates)) {
    log('Redundant reviews',JSON.stringify(await resolveRedundantReviews(limit, dry)));
    if (cleanup) return;
  }
  const observeReviews = process.env.REFRESH_SCOPE === 'observe-reviews';
  if (observeReviews && limit > 30) throw new Error('Invalid review limit');
  if (observeReviews || scheduled || process.env.REFRESH_SCOPE === 'discover-dates') {
    const plan = await refreshPlan();
    const requested = observeReviews ? plan.filter(row=>row.watch.observeDue) : campSlugs ? plan.filter(row => campSlugs.includes(row.watch.slug!)) : plan;
    if (campSlugs && (!exactDateSelection(campSlugs, requested, new Map(requested.map(r=>[r.id,r.watch.slug!]))) || limit>30))
      throw Object.assign(new Error('Check targets'),{code:'INVALID_DISCOVERY_TARGETS'});
    const batch = dateBatch(requested,limit,retryDates);
    log('Date discovery',JSON.stringify({dry,requested:campSlugs?.length,selected:batch.length,alongsideReview:batch.filter(r=>r.pending).length}));
    if (!dry && batch.length) {
      if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) throw new Error('Storage unavailable');
      // retry-dates never gets a renderer, so a measured browser preference
      // cannot launch one there. A required browser still fails closed.
      const read=dateReader(retryDates ? undefined : tryCreateCampfitRenderImpl());
      const counts = {
        monitored: 0,
        ageDifferences: 0,
        olderSeasons: 0,
        reviewOnly: 0,
        checked: 0,
        changed: 0,
        failed: 0,
        links: 0,
        readable: 0,
        rendered: 0,
        leads: 0,
        added: 0,
      };
      for (const row of batch) {
        try {
          const pages = await read(
            row.id,
            discoveryRoot(row.websiteUrl)!,
            row.watch.observeOnly ? null : row.watch.booking,
            {
              area: row.area,
              slug: row.watch.slug,
              provider: row.watch.providerSite,
              name: row.name,
              city: row.watch.city!,
              address: row.watch.address!,
            },
            row.watch.requiresRender,
            // Measured order for the saved provider page only. The reader
            // ignores it when a browser is required or none is available.
            row.watch.readOrder,
          );
          counts.added += await recordDateCheck(row, pages);
          counts.checked++;
          const monitor = monitoredPage(pages);
          if (monitor) {
            counts.monitored++;
            if (monitor.providerAges && row.watch.listedAges && monitor.providerAges !== row.watch.listedAges)
              counts.ageDifferences++;
            if (monitor.scheduleYear && monitor.scheduleYear < summerYear(new Date())) counts.olderSeasons++;
          }
          if (row.watch.observeOnly || pages.some((p) => p.monitor)) counts.reviewOnly++;
          counts.links += pages.length - 1;
          if (pages[0].ref) counts.readable++;
          if (pages[0].rendered) counts.rendered++;
          if (dateLeads(pages, summerYear(new Date())).length) counts.leads++;
        } catch (e) {
          if (e instanceof WatchConflict) counts.changed++;
          else counts.failed++;
        }
      }
      log('Date observations',JSON.stringify(counts));
      if(counts.failed || (counts.checked && !counts.readable && !counts.monitored)) process.exitCode=1;
    }
    if(!scheduled || retryDates)return;
  }
  const staleReviewsOnly = process.env.REFRESH_SCOPE === 'stale-reviews';
  const retryExtraction = process.env.REFRESH_SCOPE === 'retry-extraction';
  const retrySetup = process.env.REFRESH_SCOPE === 'retry-setup';
  const retryEmpty = process.env.REFRESH_SCOPE === 'retry-empty';
  const stageDates=process.env.REFRESH_SCOPE==='stage-dates';
  const strictDates = stageDates || process.env.REFRESH_SCOPE === 'check-dates';
  const retryMatch = strictDates || process.env.REFRESH_SCOPE === 'retry-match';
  const recovery = cutoffRun ? cutoffTargets(await refreshPlan(), cutoffRun, limit) : undefined;
  if (recovery) {
    const steps: Record<string, number> = {};
    for (const r of recovery) steps[`${r.retry.from}->${r.retry.to}`] = (steps[`${r.retry.from}->${r.retry.to}`] ?? 0) + 1;
    log('Cutoff recovery', JSON.stringify({ selected: recovery.length, budgets: steps }));
    if (!dry && !recovery.length) throw Object.assign(new Error('No matching cutoffs'), { code: 'NO_MATCHING_CUTOFFS' });
  }
  const retry = !!recovery || retrySetup || retryEmpty || retryExtraction || retryMatch;
  const expected = retrySetup ? 'CONFIG_ERROR' : retryMatch ? 'AMBIGUOUS_MATCH' : retryEmpty ? 'NO_ITEMS' : 'EXTRACTION_FAILED';
  const scope = { staleReviewsOnly, retryExtraction, dueOnly: !staleReviewsOnly && !retry };
  const failuresToCheck = retry && !recovery ? await getUncrawlableCamps({ campSlugs, limit: 1000 }) : undefined;
  const year = summerYear(new Date());
  const blocker = (row: NonNullable<typeof failuresToCheck>[number]) =>
    strictDates ? dateRetryDecision(row, year, 'manual').blocker : crawlRetryBlocker(row, expected);
  if (failuresToCheck && campSlugs) {
    const bySlug = new Map(failuresToCheck.map(row => [row.campSlug, row]));
    const skipped: Record<string, number> = {};
    for (const slug of campSlugs) {
      const row = bySlug.get(slug);
      const reason = row ? blocker(row) : 'noUnresolvedFailureIn45Days';
      if (reason) skipped[reason] = (skipped[reason] ?? 0) + 1;
    }
    log('Skipped retry targets', JSON.stringify(skipped));
  }
  const daily = scheduled ? await scheduledTargets(scheduled) : undefined;
  // Fetch one extra candidate so a duplicate slug cannot hide at the limit.
  const staleTargets = staleReviewsOnly && campSlugs
    ? await resolveCrawlCandidates({ priority: 'stale', ...scope, limit: campSlugs.length + 1, campSlugs })
    : undefined;
  if (staleTargets && !exactDateSelection(campSlugs, staleTargets, new Map(staleTargets.map(t=>[t.id,t.slug])))) {
    log('One or more older reviews changed, have reviewer work or are not due. No refresh started.');
    process.exitCode = 1;
    return;
  }
  const targets = staleTargets ?? recovery ?? (daily ? daily
    : failuresToCheck
    ? failuresToCheck
        .filter(row => !blocker(row))
        .slice(0, limit).map(row => ({ id: row.campId, websiteUrl: row.websiteUrl! }))
    : await resolveCrawlCandidates({ priority: 'stale', ...scope, limit, campSlugs }));
  if (retrySetup && campSlugs && !exactDateSelection(campSlugs, targets,
      new Map(failuresToCheck?.map(row => [row.campId, row.campSlug])))) {
    log('Setup recovery requires every selected listing to still have the same unresolved setup failure.');
    process.exitCode = 1;
    return;
  }
  const pageCache = new Map();
  const dateTargets = new Map<string, string>();
  if (retryMatch) {
    for (const row of failuresToCheck ?? []) {
      if (dateRetryProgram(row, year, strictDates ? 'manual' : 'scheduled')) {
        dateTargets.set(row.campId, row.campSlug);
      }
    }
  }
  const dateIds = new Set(dateTargets.keys());
  for (const row of daily ?? []) if (row.dateOnly) dateIds.add(row.id);
  const dateChecks = dateIds.size ? { ids: dateIds, captures: new Map(), stageAdditions:stageDates || !!scheduled } : undefined;
  const dateOnly = targets.filter(row=>dateIds.has(row.id)).length;
  // Early scheduled rechecks ask only for their expired facts.
  const factRechecks = daily ? factTargets(daily) : undefined;
  log('Refresh selection', JSON.stringify({ dry, requested: campSlugs?.length, selected: targets.length, dateOnly, focused: factRechecks?.size ?? 0, limit, staleReviewsOnly, retryExtraction, retrySetup, retryEmpty, retryMatch }));
  if (strictDates && !exactDateSelection(campSlugs, targets, dateTargets)) {
    log('Date checks require every requested listing to remain eligible. No checks started.');
    process.exitCode = 1;
    return;
  }
  if (dry || !targets.length) return;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    log('Refresh requires durable snapshot storage');
    process.exitCode = 1;
    return;
  }
  const needsExtraction = dateOnly < targets.length;
  if (needsExtraction) {
    const settings = scheduled ?? await getSchedule();
    const { model, maxTokens } = resolveExtractionProvider(retryExtraction,
      settings.responseBudget && settings.responseBudget>0 ? settings.responseBudget : undefined,settings.retryModel);
    log('Extraction profile', JSON.stringify({model,baseline:maxTokens,automatic:settings.responseBudget===0,focused:retryExtraction}));
  }
  const renderImpl = needsExtraction ? tryCreateCampfitRenderImpl() : undefined;
  const totals = { processed: 0, errors: 0, preserved: 0, incomplete: 0, proposals: 0 };
  const failures: Record<string, number> = {};
  const selectedUrls = new Map(targets.map(c => [c.id, c.websiteUrl]));
  const failedPages = new Set<string>();
  const failedIds = new Set<string>();
  let modelAnswered = false;
  // Take one bounded selection, then recheck eligibility between batches.
  // A missing attempt write must never keep us selecting the same target.
  for (let i = 0; i < targets.length; i += 10) {
    const ids = targets.slice(i, i + 10).map(c => c.id);
    if (recovery && cutoffRun) {
      const latest = cutoffTargets(await refreshPlan(), cutoffRun, limit);
      const { model } = resolveExtractionProvider();
      if (!recovery.filter(r => ids.includes(r.id)).every(r =>
        latest.some(item => item.id === r.id && item.websiteUrl === r.websiteUrl && item.retry.to === r.retry.to) &&
        model === r.retry.model))
        throw Object.assign(new Error('Recheck selection'), { code: 'CUTOFF_RETRY_CHANGED' });
    }
    if (retrySetup || strictDates) {
      const latest = await getUncrawlableCamps({ campSlugs, limit: 1000 });
      const valid = ids.every(id => latest.some(row => row.campId === id && !blocker(row)
        && row.websiteUrl === selectedUrls.get(id)
        && row.latestRunId === failuresToCheck?.find(item => item.campId === id)?.latestRunId));
      if (!valid) throw Object.assign(new Error('Recheck selection'), { code: strictDates ? 'DATE_RETRY_CHANGED' : 'SETUP_RETRY_CHANGED' });
    }
    const result = await runCrawlPipeline({
      campIds: ids, ...scope, staleReviewUrls: staleReviewsOnly ? selectedUrls : undefined, retryUrls: retry || dateChecks ? selectedUrls : undefined,
      dateChecks, pageCache, ...(factRechecks?.size ? { factRechecks } : {}), trigger: scheduled ? 'SCHEDULED' : 'MANUAL', triggeredBy: scheduled ? 'daily-directory' : 'directory-refresh',
      discover: false, concurrency: 3,
      fetchOptions: renderImpl ? { renderImpl } : undefined,
      onProgress(event) {
        if (event.type === 'camp_error') {
          failedIds.add(event.campId);
          const kind = classifyError(event.error);
          failures[kind] = (failures[kind] ?? 0) + 1;
          if (kind === 'EXTRACTION_FAILED') failedPages.add(selectedUrls.get(event.campId) ?? event.campId);
          if (kind === 'REVIEW_PRESERVED' || kind === 'AMBIGUOUS_MATCH' || kind === 'PROGRAM_MISMATCH') modelAnswered = true;
        }
      },
    });
    const run = await getCrawlRun(result.id);
    if (!run) throw new Error('Run missing');
    const attempts = run.campLog.flatMap(entry=>entry.budget ? [entry.budget] : []);
    if (attempts.length) log('Response usage',JSON.stringify(summarizeBudgets(attempts.map(budget=>({url:'',budget})))));
    totals.processed += run.processedCamps;
    totals.errors += run.errorCount;
    totals.preserved += run.campLog.filter(item => item.status === 'review_preserved').length;
    totals.incomplete += run.campLog.filter(item => item.incomplete).length;
    totals.proposals += run.newProposals;
    const sectionChecks = run.campLog.filter(item => item.model === 'traverse:' + sectionReader);
    if (sectionChecks.length) log('Program section checks', JSON.stringify({
      attempted: sectionChecks.length, errors: sectionChecks.filter(item => item.error).length,
      ageChanges: sectionChecks.filter(item => item.fieldsChanged?.includes('ageGroups')).length,
    }));
    const checked = run.campLog.filter(item => item.model === 'traverse:'+programReader);
    if (checked.length) log('Program date checks',JSON.stringify({
      pagesSoFar:dateChecks?.captures.size, compared:checked.length,
      matched:checked.filter(item=>item.status==='no_changes').length,
      staged:checked.filter(item=>item.status==='ok' && item.proposals>0).length,
    }));
    log('Batch totals', JSON.stringify({ ...totals, failures }));
    // Dozens of camps may be on one page. Count independent failures
    // before stopping for a provider outage. A guarded match is a response.
    if (totals.processed > totals.errors) modelAnswered = true;
    if (failures.CONFIG_ERROR || failures.NO_SNAPSHOT || (failedPages.size >= 10 && !modelAnswered)) {
      process.exitCode = 1;
      break;
    }
  }
  // Only try the bounded fallback after an ordinary daily read actually failed.
  if (scheduled && failedIds.size) {
    const result = await recoverProgramFacts({dailyIds:[...failedIds]},false);
    log('Program facts',JSON.stringify(result));
  }
  if (strictDates && (totals.processed !== targets.length || totals.errors || totals.preserved)) process.exitCode = 1;
  if (totals.processed && totals.errors === totals.processed) process.exitCode = 1;
}

refresh().finally(closeRenderBrowser).catch(error => {
  log('Refresh failed', publicErrorCode(error));
  process.exitCode = 1;
}).finally(() => getPool().end());
