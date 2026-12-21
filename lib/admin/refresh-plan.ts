import { isBatchSize } from './batch-sizes';
import { managedListing } from '@/lib/listing-scope';
import { monitorEligible } from '@/lib/ingestion/program-moves';
import { dateRetryProgram } from './date-retry';
import registry from '../../.datum/config.json';
import { budgetHistory } from './budget-history';
import { responseLimit, type Attempt, type Sample } from '@/lib/ingestion/response-budget';
import { discoveryRoot, unrelatedSchedule } from '@/lib/ingestion/date-links';
import { programReader } from '@/lib/ingestion/date-programs';
import { sectionReader, venueReader, factLabel } from '@/lib/ingestion/program-headings';
import { sourceReadPattern, type SourceAttempt } from '@/lib/ingestion/lookout-sources';
import type { DatePage } from '@/lib/ingestion/date-discovery';
import { automationPolicy, sourceDelta, announcedRefresh, canObserveFields, planSourceCheck, sourceBatch, sourceEvidence, sourceHealth, sourceRegistry } from '@kontourai/directory';
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL, PUBLIC_CAMP_SQL, NAMED_CAMP_SQL } from '@/lib/public-camp';
import { summerYear } from '@/lib/types';
import { classifyError, crawlResultLabels, failureReason } from './crawl-error-kind';
import {
  DUE_SQL,
  OPEN_CRAWL_ISSUE_SQL,
  RECENT_CRAWL_ISSUES_SQL,
  SOURCE_CHANGED_SQL,
  WEBSITE_SQL,
  OPENING_INSTANT_SQL,
  REGISTRATION_TO_CONFIRM_SQL,
} from './crawl-queue';
import { SUPERSEDED_FIELDS_SQL, PAST_REGISTRATION_SQL } from './review-conflicts';
import { asCrawlSchemaError } from './crawl-repository';
import type { CrawlSchedule } from './schedule-repository';
import { readPlan, type WatchRead } from '@/lib/ingestion/read-methods';
import { releaseTiming, type ReleaseCheck } from './release-timing';
import { factRecheck, identityFields, type CrawlRead } from './fact-rechecks';
import { specialReader, supportedFacts } from '@/lib/ingestion/fact-scope';
import { READING_RULES_VERSION } from '@/lib/ingestion/content-fingerprint';
import { failedRun, readNeed, readRecord, readValue, typicalCost, typicalTokens } from './read-value';

const day = 86400000;
// Only saved provider pages enter this planner. The host still checks the URL,
// area, robots policy, proposal conflicts and date-only scope before execution.
const sources = sourceRegistry([
  { id: 'provider', enabled: true, uses: ['refresh', 'dates'], interval: 14 * day, cooldown: 2 * 3600000, maxAge: 30 * day },
  { id: 'draft', enabled: true, uses: ['refresh'], interval: 30 * day, cooldown: 2 * 3600000, maxAge: 30 * day },
]);
interface Source {
  evidenceChanged?: boolean;
  cutoffRead?: { started: string; budget: Attempt } | null;
  slug?: string;
  issueUrl?: string | null;
  providerSite?: string | null;
  requiresRender?: boolean;
  city?: string;
  address?: string;
  binding?: string;
  version?: string;
  fields?: string[][] | null;
  singleReview?: string | null;
  reviewVersion?: string | null;
  listedAges?: string | null;
  policy?: string | null;
  booking?: string | null;
  revisit?: Date | null;
  checked?: Date | null;
  checkId?: string | null;
  reviewed?: Date | null;
  reviewedByAI?: boolean;
  outcome?: 'check' | 'publish' | 'undo' | null;
  proof?: DatePage[] | null;
  previousErrors?: (string | null)[];
  id: string;
  name: string;
  area: string;
  websiteUrl: string | null;
  heading?: string | null;
  draft: boolean;
  visible: boolean;
  managed?: boolean;
  named: boolean;
  valid: boolean;
  eligible: boolean;
  changed: boolean;
  dates: boolean;
  interest: boolean;
  pending: boolean;
  /** The open review suggests a new registration status, and one more read a day later can confirm it (REGISTRATION_TO_CONFIRM_SQL). */
  confirm?: boolean;
  conflict: boolean;
  /** Coming sessions in one numbered series overlap: the provider's page may be wrong, so look again soon. */
  overlap?: boolean;
  /** Registration is open or on a waitlist: the first coming session's start day (YYYY-MM-DD). It can close or fill any day. */
  selling?: string | null;
  error: string | null;
  lastRead?: { url?: string | null; run?: string; model: string; partial: boolean; facts?: string[] | null } | null;
  attempts?: SourceAttempt[] | null;
  reads?: CrawlRead[] | null;
  watchReads?: WatchRead[] | null;
  releases?: ReleaseCheck[] | null;
  opens: Date | null;
  openingDate?: string | null;
  openingTime?: string | null;
  completed: Date | null;
  tried: Date | null;
}

function limitedRead(read: Source['lastRead']) {
  if (!read) return null;
  if (read.partial) return 'Only part of the page was read';
  if (read.facts) return 'Rechecked expired facts only';
  const fact = factLabel(read.model);
  if (fact) return fact;
  if (read.model === 'traverse:' + programReader) return 'Program heading and 2027 dates only';
  if (read.model === 'traverse:' + sectionReader) return 'Program headings and ages only';
  if (read.model === 'traverse:' + venueReader) return 'Venue, ages, dates, hours and weekly rate only';
  return null;
}

// Two coming sessions of one numbered series ("Week 3", "Week 4") at the same
// hours share days without being the same days. Keep in step with
// overlappingSeries in lib/session-overlap.ts.
const numbered = (alias: string) => `substring(lower(btrim(${alias}.label)) from '^(?:week|wk|session|camp|block|term|part|round)[[:space:]]*#?[[:space:]]*[0-9]+')`;
const word = (alias: string) => `regexp_replace(${numbered(alias)},'[^a-z]','','g')`;
const count = (alias: string) => `regexp_replace(${numbered(alias)},'[^0-9]','','g')::numeric`;
export const OVERLAPPING_SERIES_SQL = `EXISTS (SELECT FROM "CampSchedule" a JOIN "CampSchedule" b ON b."campId"=a."campId" AND b.id>a.id
        WHERE a."campId"=c.id AND a."archivedAt" IS NULL AND b."archivedAt" IS NULL
          AND coalesce(a."endDate",a."startDate") >= (now() AT TIME ZONE 'America/Denver')::date
          AND coalesce(b."endDate",b."startDate") >= (now() AT TIME ZONE 'America/Denver')::date
          AND ${word('a')} = ${word('b')} AND ${count('a')} <> ${count('b')}
          AND a."startTime" IS NOT DISTINCT FROM b."startTime" AND a."endTime" IS NOT DISTINCT FROM b."endTime"
          AND a."startDate" <= coalesce(b."endDate",b."startDate") AND b."startDate" <= coalesce(a."endDate",a."startDate")
          AND (a."startDate",coalesce(a."endDate",a."startDate")) IS DISTINCT FROM (b."startDate",coalesce(b."endDate",b."startDate")))`;

// Failures that come from how a page was read, not from reaching it. A change
// to the reading rules can turn one of these into a success.
const READING_FAILURES = ['AMBIGUOUS_MATCH', 'PROGRAM_MISMATCH', 'NO_ITEMS', 'EXTRACTION_FAILED', 'PARSE_FAILURE', 'OTHER'];

/** `typical` is the usual cost of one read across listings, in answer tokens and in dollars (0 when unknown). */
export function planSource(row: Source, now: number, usage: Sample[] = [], typical = 0, usualCost = 0) {
  const source = row.visible ? 'provider' : 'draft';
  const policy = sources.lookup(source)!;
  const lastAttempt = row.tried?.getTime() ?? null;
  const opens = row.opens?.getTime();
  const issue = row.error === null ? null : classifyError(row.error);
  const problem = issue && issue !== 'REVIEW_PRESERVED' ? issue : null;
  const urgent = opens != null && opens >= now - 1.5 * day && opens <= now + 7 * day;
  const trend = sourceReadPattern(row.websiteUrl, problem, row.attempts ?? []);
  const quiet = !problem && trend.outcome === 'unchanged' && trend.streak >= 3;
  // Registration that is open can close or fill. The nearer the first coming
  // session, the more often the camp's page is read, so the registration
  // filter and the camp page show what the camp says now.
  const sellingDays = row.selling ? (Date.parse(row.selling + 'T12:00:00Z') - now) / day : null;
  const selling = sellingDays === null ? null : sellingDays <= 30 ? 3 : sellingDays <= 120 ? 7 : null;
  // A failed full read may have a deterministic recovery. Keep the daily
  // interval, opening checks and all review holds. The next normal refresh
  // after a match must still examine the other fields.
  const dateOnly = !!(row.visible && !urgent && !row.changed && !row.conflict && row.error && row.slug &&
    dateRetryProgram({
      requiresRender: !!row.requiresRender, pendingReview: row.pending, hasSeasonDates: row.dates,
      hasWebsite: row.valid, websiteUrl: row.websiteUrl, latestUrl: row.issueUrl ?? null,
      latestError: row.error, communitySlug: row.area, campSlug: row.slug, campName: row.name,
    }, summerYear(new Date(now))));
  // Three failed reads of this page in a row, whatever went wrong each time,
  // wait for a person. A cut-off answer followed by two unmatched ones never
  // repeats one failure, yet no fourth read will fix it.
  const failed = problem ? failedRun(row.reads, row.websiteUrl) : 0;
  // The newest failure was read under older rules, which may be what failed.
  // The page gets one more read under the current ones before it waits again.
  const rulesChanged = !!problem && READING_FAILURES.includes(problem) &&
    Number(row.attempts?.[0]?.rules ?? 0) !== READING_RULES_VERSION;
  const manual =
    !dateOnly &&
    problem &&
    !row.changed &&
    (['ROBOTS_BLOCKED', 'NOT_TEXT', 'INVALID_URL', 'MISSING_PAGE', 'TOO_MANY_REDIRECTS'].includes(problem) ||
      (!rulesChanged && (failed >= 3 ||
        (trend.outcome === 'error' &&
          trend.repeated &&
          ['BLOCKED', 'AMBIGUOUS_MATCH', 'PROGRAM_MISMATCH', 'NO_ITEMS', 'BROWSER_REQUIRED'].includes(
            problem,
          )))));
  // The database can see a newly finished crawl after the planning clock
  // was sampled. Defer only that source until the next snapshot.
  const clockMismatch = !row.changed && lastAttempt !== null &&
    (!Number.isSafeInteger(lastAttempt) || lastAttempt < 0 || lastAttempt > now);
  const hold = row.conflict
    ? 'Recheck changed or past evidence'
    : row.pending && !row.confirm
      ? 'Finish review'
      : !row.named
        ? 'Fix name'
        : !row.valid || manual || clockMismatch
          ? 'Check source'
          : null;
  // Only extend the interval when the last complete read still describes
  // the saved page and no intervening edit changed its program or links.
  const delta = sourceDelta(['page', 'configuration'],
    row.completed ? { page: row.lastRead?.url, configuration: true } : null,
    { page: row.websiteUrl, configuration: !row.changed && !row.evidenceChanged });
  const automation = automationPolicy({
    permitted: sources.permits(source, 'refresh'), held: !!hold,
    complete: !!row.lastRead?.run && !limitedRead(row.lastRead) && !problem && !row.pending &&
      lastAttempt !== null && row.completed?.getTime() === lastAttempt,
    delta,
  });
  // Retry only an actual standard-read cutoff that can learn a larger
  // ceiling: one logged at an earlier starting limit (2,048, then 4,096). Never shorten the independent date-check interval.
  const read = row.cutoffRead;
  const budget = read?.budget;
  const nextBudget = !dateOnly && !hold && !row.changed && row.tried && problem === 'EXTRACTION_FAILED' &&
    failureReason(row.error!) === 'Model output cut short' && row.websiteUrl &&
    // A read with no measured call recommends the starting limit. That is not a cut-off.
    budget?.mode === 'auto' && budget.focused === false && budget.calls > 0 && budget.cutoffs > 0 && budget.errors === 0 &&
    !process.env.TRAVERSE_MAX_TOKENS && !process.env.TRAVERSE_RUNTIME_PROFILES && !process.env.TRAVERSE_ROLE &&
    budget.model === (process.env.TRAVERSE_MODEL || registry.roles['extraction-default'].split('@')[0])
    // A later complete read of the same page settles it, whatever limit it used.
    && usage.find((s) => s.url === row.websiteUrl && s.budget.model === budget.model && !s.budget.focused && s.budget.calls > 0)?.budget.cutoffs
    ? responseLimit(usage, row.websiteUrl, budget.model, false)
    : 0;
  const retry = read && budget && row.websiteUrl && [2048, 4096].includes(budget.limit) && nextBudget > budget.limit &&
    nextBudget === responseLimit([{ url: row.websiteUrl, budget }], row.websiteUrl, budget.model, false)
    ? { started: new Date(read.started).toISOString(), from: budget.limit, to: nextBudget, model: budget.model }
    : null;
  const standardInterval = !row.visible
    ? policy.interval / day
    : urgent
      ? 1
      : row.overlap
        ? 3
      : row.interest && !row.dates
        ? 3
        : !row.dates || row.interest
          ? 7
          : quiet && automation.reuse
            ? 21
            : policy.interval / day;
  // Only relax routine reads. Keep the original age limit for incomplete evidence.
  const managedRoutine = automation.reuse && row.managed && !selling && !row.overlap && row.visible && row.dates && row.completed && row.tried && row.completed >= row.tried && !row.interest &&
    !urgent && !row.changed && !issue && !hold && !limitedRead(row.lastRead);
  const interval = row.confirm ? 1 : managedRoutine ? 28 : selling && row.visible ? Math.min(selling, standardInterval) : standardInterval;
  // The SQL eligibility check is repeated under the pipeline's normal
  // safeguards. A source correction invalidates the old URL's cooldown.
  const at = row.changed || clockMismatch ? null : lastAttempt;
  const observed = row.completed?.getTime();
  const limited = limitedRead(row.lastRead);
  // A limited read consumes its cooldown, but cannot certify a full page.
  // Keep the previous full observation when a later attempt failed.
  const completed = at !== null && observed != null && observed >= 0 && observed <= at && !limited
    ? observed : null;
  const regular = planSourceCheck({
    now,
    allowed: automation.observe,
    attempt: at === null ? null : {
      at,
      outcome: observed !== at ? 'failed' : limited ? 'partial' : 'complete',
    },
    completed,
    requested: null,
    interval: retry ? day : interval * day,
    opening: urgent ? opens : undefined,
    cooldown: policy.cooldown,
  });
  // A limited or partial read must not postpone the facts it did not
  // confirm. Bounded to one extra full read, at least a day apart, only
  // after a clean limited read and never past a hold or failure.
  // A reviewed deterministic reader answers only its own fields, so it is
  // never brought forward. Lookout reads the whole schema, so under
  // LOOKOUT_RECRAWL=1 the ordinary cadence stands.
  const facts = row.visible && !hold && !row.confirm && !problem && !row.changed && !dateOnly && !retry && lastAttempt != null &&
    process.env.LOOKOUT_RECRAWL !== '1' &&
    !specialReader({ websiteUrl: row.websiteUrl, area: row.area, slug: row.slug, name: row.name, heading: row.heading })
    ? factRecheck({ reads: row.reads, url: row.websiteUrl, now, maxAge: standardInterval * day, reviews: row.fields ?? [] })
    : null;
  const early = facts && regular.next != null ? Math.max(facts.from + standardInterval * day, lastAttempt! + day) : null;
  // A routine read that is already due is never relabeled as early.
  const timing = early != null && !regular.due && early < regular.next! ? { due: early <= now, next: early } : regular;
  const expired = timing !== regular;
  // Only a read that is due solely because facts expired is narrowed to
  // them. Any ordinary reason to read (routine interval, opening) reads
  // everything.
  const focus = expired && timing.due && !regular.due && !urgent ? supportedFacts(facts!.fields) : null;
  // Discovery never goes through createProposal, which replaces pending work.
  // Date holds and the last attempt are independent of a full page extraction.
  const overlap =
    row.pending &&
    (!row.fields?.length ||
      !canObserveFields(['schedules', 'sessionHours'], row.fields, identityFields));
  const blocked =
    !row.changed &&
    problem &&
    ['ROBOTS_BLOCKED', 'INVALID_URL', 'TOO_MANY_REDIRECTS', 'BLOCKED'].includes(problem);
  const dateHold =
    !sources.permits(source, 'dates') || row.dates || !row.named || !row.valid
      ? 'Unavailable'
      : row.conflict
        ? 'Evidence changed'
        : overlap
          ? 'Review program or dates first'
          : !discoveryRoot(row.websiteUrl)
            ? 'Check provider link'
            : blocked
              ? 'Source blocked'
              : null;
  // Conflicting reviews hold publication and normal discovery. Still check
  // the saved public page for leads, without consulting any proposed URLs.
  const observeOnly = !!(row.pending && (overlap || row.conflict) && row.visible &&
    !row.dates && row.named && row.valid && !blocked && discoveryRoot(row.websiteUrl));
  // Count only consecutive transient primary failures on the same listing
  // and URL. A failed secondary link never accelerates the primary crawl.
  const errors = [row.proof?.[0]?.error, ...(row.previousErrors ?? [])];
  const end = errors.findIndex((e) => !e || !['network', 'timeout', 'temporary', 'unreadable'].includes(e));
  const failures = end < 0 ? errors.length : end;
  // Two or more independent, agreeing past seasons can bring one check
  // forward to the expected release and tighten checks inside that window.
  // Holds, cooldowns, retries and staff revisit dates still win.
  const release = releaseTiming(row.releases, now);
  const dateTiming = announcedRefresh({
    now,
    lastAttempt: row.checked?.getTime() ?? null,
    interval: (release.within ? Math.min(interval, 3) : interval) * day,
    opening: urgent ? opens : (release.opening ?? undefined),
    cooldown: failures === 1 ? 15 * 60000 : 7200000,
    retry: { failures, delays: [15 * 60000, day] },
    hold: !!dateHold && !observeOnly,
    revisit: row.revisit?.getTime(),
  });
  // A new monitor can retry a previous blocked move once. Keep ordinary
  // holds, release dates and the cooldown. A failed destination also counts.
  const prior = row.proof?.[0];
  const monitorDue = !!(
    observeOnly &&
    !dateTiming.announced &&
    row.checked &&
    now - row.checked.getTime() >= 15 * 60000 &&
    prior?.error === 'redirect' &&
    prior.movedHost &&
    !row.reviewed &&
    !prior.moveChecked &&
    !row.proof?.some((page) => page.monitor) &&
    prior.url === discoveryRoot(row.websiteUrl) &&
    monitorEligible(
      prior.url,
      { area: row.area, slug: row.slug, name: row.name, city: row.city ?? '', address: row.address ?? '' },
      now,
      prior.movedHost,
    )
  );
  const waiting = dateTiming.announced && !dateTiming.due && !urgent;
  const due = row.eligible && timing.due && !waiting;
  // A failed attempt after a link edit cannot make the old successful read current.
  const evidence = sourceEvidence(row.websiteUrl ?? '', observed == null ? null : {
    binding: row.changed || row.evidenceChanged ? '' : (row.lastRead?.url ?? row.websiteUrl ?? ''),
    observedAt: observed, extent: limited || !row.lastRead?.url || !row.lastRead.run ? 'limited' : 'full',
  }, now, policy.maxAge);
  const health = sourceHealth({ evidence, review: row.conflict || row.pending, held: !!hold,
    failed: !!problem, due });
  const record = readRecord(row.reads, row.websiteUrl);
  const value = readValue({
    need: readNeed({ now, lastAttempt: row.changed ? null : lastAttempt, intervalDays: retry ? 1 : interval, changed: row.changed, visible: row.visible }),
    record, typical, typicalCost: usualCost, free: dateOnly,
  });
  const reason =
    hold ??
    (waiting
      ? 'Waiting for schedule release'
      : row.changed
        ? 'Updated source'
        : urgent
          ? 'Registration opening'
          : row.confirm
            ? 'Confirm registration change'
          : expired
            ? 'Recheck expired facts'
            : !row.tried
            ? 'First attempt'
            : !row.visible
              ? 'Unpublished'
              : !row.dates
                ? 'Waiting for dates'
                : row.overlap
                  ? 'Recheck overlapping dates'
                : selling && interval === selling
                  ? 'Registration open, sessions soon'
                : managedRoutine
                  ? 'Provider-managed listing'
                  : quiet && automation.reuse && !row.interest
                    ? 'Three unchanged reads'
                    : 'Routine check');
  return {
    id: row.id,
    name: row.name,
    area: row.area,
    websiteUrl: row.websiteUrl,
    draft: row.draft,
    visible: row.visible,
    dates: row.dates,
    pending: row.pending,
    singleReview: row.singleReview ?? null,
    reviewFields: [...new Set(row.fields?.flat() ?? [])].sort(),
    conflict: row.conflict,
    health,
    delta,
    previousRun: row.completed ? row.lastRead?.run ?? null : null,
    evidenceRun: evidence.observedAt === null ? null : row.lastRead?.run ?? null,
    recent: evidence.state === 'current' || evidence.state === 'limited',
    // Last success describes historical scope even when its URL or timestamp rules out freshness.
    limited: row.completed ? limited : null,
    completed: row.completed,
    tried: row.tried,
    problem: problem ? (failureReason(row.error!) ?? crawlResultLabels[problem]) : null,
    due,
    dateOnly,
    hold,
    reason: dateOnly && !hold ? 'Compare saved dates without AI' : retry && !waiting && !urgent ? 'Retry after output cutoff' : reason,
    cutoffRetry: waiting ? null : retry,
    facts: facts ? { due: facts.fields, held: facts.held, early: expired } : null,
    focus,
    next: waiting && !hold ? dateTiming.next : timing.next,
    watch: {
      slug: row.slug,
      listedAges: row.listedAges,
      providerSite: row.providerSite,
      requiresRender: row.requiresRender === true,
      ...(() => {
        const plan = readPlan({ root: discoveryRoot(row.websiteUrl), requiresRender: row.requiresRender === true,
          history: row.watchReads, now });
        return { readOrder: plan.order, readPreference: plan.status };
      })(),
      release: { status: release.status, phase: release.phase, within: release.within },
      city: row.city,
      address: row.address,
      binding: row.binding,
      token: [row.binding, row.version, row.policy, row.checkId, Number(!!row.requiresRender),row.reviewVersion].join(':'),
      booking: row.booking ?? null,
      checked: row.checked,
      checkId: row.checkId,
      reviewed: row.reviewed ?? null,
      reviewedByAI: row.reviewedByAI === true,
      outcome: row.outcome,
      proof: (row.proof ?? []).filter(
        (p, i) => i === 0 || !unrelatedSchedule(new URL(p.final ?? p.url).pathname),
      ),
      hold: dateHold,
      ...dateTiming,
      observeOnly,
      observeDue: observeOnly && (dateTiming.due || monitorDue),
      monitorDue,
      due: !observeOnly && dateTiming.due,
      retry: failures > 0 && failures <= 2 && !dateTiming.announced && (!dateHold || observeOnly),
      revisit: row.revisit && (!row.checked || row.checked < row.revisit) && !row.dates ? row.revisit : null,
    },
    urgent,
    openingDate: row.opens ? row.openingDate : null,
    openingTime: row.openingTime,
    streak: trend.streak,
    failedRun: failed,
    interval,
    /** What reading this page has cost and how often it worked, and where that puts it among due listings. */
    record,
    value,
  };
}

export type RefreshRow = ReturnType<typeof planSource>;

export async function refreshPlan(
  areas?: string[],
  db: Pick<PoolClient, 'query'> = getPool(),
  only?: string,
) {
  const now = new Date();
  const { rows } = await db
    .query<Source>(
      `
    WITH attempts AS (
      SELECT e->>'campId' AS camp, r.id, r."startedAt", r."completedAt", e, row_number() OVER
        (PARTITION BY e->>'campId' ORDER BY r."startedAt" DESC, r.id DESC) AS seq
      FROM "CrawlRun" r CROSS JOIN LATERAL jsonb_array_elements(r."campLog") e
      WHERE r."startedAt" >= now() - interval '45 days'
    ), history AS (
      SELECT camp,
        (array_agg("completedAt") FILTER (WHERE seq=1))[1] AS finished,
        -- A focused fact recheck never selects a cutoff retry of the full read.
        (array_agg(e->'budget') FILTER (WHERE seq=1 AND NOT e ? 'facts'))[1] AS budget,
        json_agg(json_build_object('id', id, 'url', e->>'url', 'error', e->>'error',
        'status', e->>'status', 'skipped', e->>'skipped', 'rules', e->>'rules') ORDER BY seq) FILTER (WHERE seq <= 4) AS attempts,
        (array_agg(json_build_object('run', id, 'url', e->>'url', 'model', e->>'model', 'partial', e->>'incomplete' IS NOT NULL,
          'facts', CASE WHEN jsonb_typeof(e->'facts')='array' THEN e->'facts' END)
          ORDER BY seq) FILTER (WHERE e->>'status' IN ('ok','no_changes')))[1] AS last_read,
        json_agg(json_build_object('at', "startedAt", 'status', e->>'status', 'model', e->>'model',
          'partial', e->>'incomplete' IS NOT NULL, 'url', e->>'url',
          'tokens', CASE WHEN e#>>'{budget,calls}' ~ '^[0-9]{1,6}$' AND (e#>>'{budget,calls}')::int > 0
            AND e#>>'{budget,tokens}' ~ '^[0-9]{1,9}$' THEN (e#>>'{budget,tokens}')::int END,
          'billed', e#>>'{budget,model}',
          'input', CASE WHEN e#>>'{budget,input}' ~ '^[0-9]{1,9}$' THEN (e#>>'{budget,input}')::int END,
          'cached', CASE WHEN e#>>'{budget,cached}' ~ '^[0-9]{1,9}$' THEN (e#>>'{budget,cached}')::int END,
          'cacheWrites', CASE WHEN e#>>'{budget,cacheWrites}' ~ '^[0-9]{1,9}$' THEN (e#>>'{budget,cacheWrites}')::int END,
          'facts', CASE WHEN jsonb_typeof(e->'facts')='array' THEN e->'facts' END) ORDER BY seq) FILTER (WHERE seq <= 8) AS reads
      FROM attempts GROUP BY camp
    )
    SELECT (SELECT CASE WHEN count(*)=1 THEN min(a."minAge")::text || '–' || max(a."maxAge")::text END
              FROM "CampAgeGroup" a WHERE a."campId"=c.id) AS "listedAges",
      provider."websiteUrl" AS "providerSite", provider."requiresRender",
      c.id, c.name, c.slug,c.address,c.city,c.xmin::text AS version,c."communitySlug" AS area, c."websiteUrl", c."programHeading" AS heading,
      subject.binding, rules.id::text AS policy, rules.booking,rules.revisit,
      CASE WHEN review.proof->0->>'result'='no-dates' THEN review.happened END AS reviewed,
      review.actor='campfit-ai-review-2027' AS "reviewedByAI",
      obs.happened AS checked, obs.kind AS outcome, obs.proof,
      ARRAY(SELECT w.proof->0->>'error' FROM "DateWatch" w
        WHERE w.camp=c.id AND w.binding=subject.binding AND w.id<obs.id AND w.kind<>'policy'
        ORDER BY w.id DESC LIMIT 2) AS "previousErrors",obs.id::text AS "checkId",reviews.fields,reviews.version AS "reviewVersion",reviews."singleReview",
      c."directoryStatus"='DRAFT' AS draft, (${PUBLIC_CAMP_SQL}) AS visible, ${NAMED_CAMP_SQL} AS named, ${WEBSITE_SQL} AS valid,
      ${managedListing} AS managed, (${DUE_SQL}) AS eligible, ${SOURCE_CHANGED_SQL} AS changed,
      EXISTS (SELECT FROM "CampChangeLog" edit WHERE edit."campId"=c.id
        AND edit."fieldName" IN ('websiteUrl','programHeading','morePages')
        AND edit."changedAt">c."lastCrawledAt") AS "evidenceChanged",
      c."lastCrawledAt" AS completed, greatest(c."lastCrawlAttemptAt", c."lastCrawledAt") AS tried,
      c."registrationOpenDate"::text AS "openingDate", c."registrationOpenTime" AS "openingTime",
      CASE WHEN c."directoryStatus" ='PUBLISHED' AND c."registrationStatus" IN ('COMING_SOON','UNKNOWN','OPEN')
        THEN ${OPENING_INSTANT_SQL} END AS opens,
      CASE WHEN c."directoryStatus"='PUBLISHED' AND c."registrationStatus" IN ('OPEN','WAITLIST') THEN
        (SELECT min(s."startDate") FROM "CampSchedule" s WHERE s."campId"=c.id AND s."archivedAt" IS NULL
          AND s."startDate" >= (now() AT TIME ZONE 'America/Denver')::date)::text END AS selling,
      EXISTS (SELECT FROM "CampSchedule" s WHERE s."campId"=c.id AND s."archivedAt" IS NULL
        AND s."startDate" BETWEEN make_date($2,1,1) AND make_date($2,12,31)
        AND coalesce(s."endDate",s."startDate") >= greatest(s."startDate",(now() AT TIME ZONE 'America/Denver')::date)) AS dates,
      (EXISTS (SELECT FROM "SavedCamp" s WHERE s."campId"=c.id)
        OR EXISTS (SELECT FROM "DirectoryFollow" f WHERE f."communitySlug"=c."communitySlug"
          AND f.filters->>'campId'=c.id AND f.filters->>'sessionYear'=$2::int::text)) AS interest,
      issue.error, issue.url AS "issueUrl", history.attempts, history.last_read AS "lastRead", history.reads,
      -- Method records on the saved page for this binding, newest 24 in 90 days,
      -- since any record on another binding (A->B->A starts over).
      (SELECT json_agg(json_build_object('at', w.happened, 'source', w.proof->0->>'readSource',
          'reads', w.proof->0->'reads') ORDER BY w.id)
        FROM (SELECT * FROM "DateWatch" w WHERE w.camp=c.id AND w.binding=subject.binding AND w.kind<>'policy'
          AND w.id > coalesce((SELECT max(b.id) FROM "DateWatch" b
            WHERE b.camp=c.id AND b.binding<>subject.binding), 0)
          AND w.happened >= now()-interval '90 days' AND jsonb_typeof(w.proof)='array'
          AND jsonb_typeof(w.proof->0->'reads')='array' ORDER BY w.id DESC LIMIT 24) w) AS "watchReads",
      -- Complete saved-page checks on this binding, since any record on another
      -- binding, that either found season dates in a captured page or
      -- immediately precede one that did.
      (SELECT json_agg(json_build_object('at', k.at, 'found', k.found, 'clean', k.clean) ORDER BY k.at, k.id)
        FROM (SELECT q.*, lead(q.found) OVER (ORDER BY q.at, q.id) AS after FROM (
          SELECT w.id, w.happened AS at, (SELECT json_agg(json_build_object('year', y.year, 'hash', y.hash))
            FROM (SELECT DISTINCT ON (t.year) t.year, t.hash FROM (
              SELECT p.i, p.v->>'hash' AS hash, p.v->>'announcementYear' AS announced,
                substring(x.label from '20[0-9][0-9]')::int AS year
              FROM jsonb_array_elements(w.proof) WITH ORDINALITY p(v, i)
              CROSS JOIN LATERAL jsonb_array_elements_text(CASE
                WHEN jsonb_typeof(p.v->'dates')='array' AND p.v->'dates'->0 IS NOT NULL THEN p.v->'dates'
                WHEN jsonb_typeof(p.v->'hints')='array' AND p.v->'hints'->1 IS NOT NULL THEN p.v->'hints'
                ELSE '[]'::jsonb END) x(label)
              WHERE jsonb_typeof(p.v)='object' AND p.v ? 'ref' AND p.v ? 'hash' AND NOT p.v ? 'error'
                AND p.v->'monitor' IS DISTINCT FROM 'true'::jsonb AND NOT p.v ? 'replacement') t
              WHERE t.year IS NOT NULL AND t.announced IS DISTINCT FROM t.year::text
              ORDER BY t.year, t.i) y) AS found,
            NOT EXISTS (SELECT FROM jsonb_array_elements(w.proof) p(v) WHERE jsonb_typeof(p.v)<>'object' OR p.v ? 'error') AS clean
          FROM "DateWatch" w WHERE w.camp=c.id AND w.binding=subject.binding AND w.kind<>'policy'
            AND w.id > coalesce((SELECT max(b.id) FROM "DateWatch" b
              WHERE b.camp=c.id AND b.binding<>subject.binding), 0)
            AND w.happened >= now()-interval '7 years' AND jsonb_typeof(w.proof)='array'
            AND w.proof->0 ? 'ref' AND w.proof->0 ? 'hash' AND NOT w.proof->0 ? 'error') q) k
        WHERE k.found IS NOT NULL OR k.after IS NOT NULL) AS releases,
      CASE WHEN issue.run_id=history.attempts->0->>'id' AND issue.url=c."websiteUrl"
        AND history.finished >= c."lastCrawlAttemptAt" AND issue."startedAt" > now()-interval '30 days'
        AND history.attempts->0->>'status'='error' AND history.attempts->0->>'error'=issue.error
        AND history.attempts->0->>'url'=issue.url AND jsonb_typeof(history.budget)='object'
        AND (SELECT "responseBudget" FROM "CrawlSchedule" WHERE id='default')=0
        THEN json_build_object('started',issue."startedAt",'budget',history.budget)
      END AS "cutoffRead",
      reviews.pending, (${REGISTRATION_TO_CONFIRM_SQL}) AS confirm, coalesce(reviews.conflict,false) AS conflict, ${OVERLAPPING_SERIES_SQL} AS overlap
    FROM "Camp" c LEFT JOIN (${RECENT_CRAWL_ISSUES_SQL}) issue ON ${OPEN_CRAWL_ISSUE_SQL}
    LEFT JOIN "Provider" provider ON provider.id=c."providerId" AND provider."communitySlug"=c."communitySlug"
    LEFT JOIN history ON history.camp = c.id
    CROSS JOIN LATERAL (SELECT md5(jsonb_build_array(c."communitySlug",c."providerId",c.name,c.city,c.address,c."websiteUrl")::text) binding) subject
    LEFT JOIN LATERAL (SELECT * FROM "DateWatch" w WHERE w.camp=c.id AND w.binding=subject.binding AND w.kind='policy' ORDER BY w.id DESC LIMIT 1) rules ON true
    LEFT JOIN LATERAL (SELECT * FROM "DateWatch" w WHERE w.camp=c.id AND w.binding=subject.binding AND w.kind<>'policy' ORDER BY w.id DESC LIMIT 1) obs ON true
    LEFT JOIN LATERAL (SELECT w.happened,w.actor,w.proof FROM "DateWatch" w
      WHERE w.camp=c.id AND w.binding=subject.binding AND w.kind='policy' AND w.id>obs.id
        AND w.proof->0->>'observation'=obs.id::text ORDER BY w.id DESC LIMIT 1) review ON true
    CROSS JOIN LATERAL (SELECT count(*)>0 AS pending,CASE WHEN count(*)=1 THEN min(p.id) END AS "singleReview",
      md5(string_agg(p.id || ':' || p.xmin::text, ',' ORDER BY p.id)) AS version,
      json_agg(ARRAY(SELECT k FROM jsonb_object_keys(p."proposedChanges") AS keys(k)
        WHERE NOT k=ANY(coalesce(p."appliedFields",'{}')))) AS fields,
      bool_or(cardinality(${SUPERSEDED_FIELDS_SQL})>0 OR ${PAST_REGISTRATION_SQL}) AS conflict
      FROM "CampChangeProposal" p WHERE p."campId"=c.id AND p.status='PENDING') reviews
    WHERE ${ACTIVE_CAMP_SQL} AND ($3::text IS NULL OR c.id=$3) AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))`,
      [areas ?? null, summerYear(now), only ?? null],
    )
    .catch((error: unknown) => {
      throw asCrawlSchemaError(error);
    });
  // Shared pages can have newer evidence from a different listing. Use
  // the same bounded history as execution, including its fallback ceiling.
  const usage = rows.some(row => row.cutoffRead?.budget?.cutoffs) ? await budgetHistory(db) : [];
  const records = rows.map((row) => readRecord(row.reads, row.websiteUrl));
  const typical = typicalTokens(records);
  const usualCost = typicalCost(records);
  // Due listings first, a registration opening before anything else, then by
  // value: how late the listing is for its own interval, weighed by how often
  // a read of its page works and what one costs (read-value.ts).
  return rows.map((row) => planSource(row, now.getTime(), usage, typical, usualCost)).sort(readOrder);
}

/** The order listings are read in. Among listings not yet due, the soonest comes first, as before. */
export function readOrder(a: RefreshRow, b: RefreshRow) {
  return Number(b.due) - Number(a.due) ||
    Number(b.urgent) - Number(a.urgent) ||
    (a.due ? b.value.score - a.value.score : 0) ||
    (a.next ?? Infinity) - (b.next ?? Infinity) ||
    a.interval - b.interval ||
    a.id.localeCompare(b.id);
}

// A manual recovery is pinned to a single historical batch. Reject stale
// selections rather than filling their places with unrelated listings.
export function cutoffTargets(plan: RefreshRow[], started: string, limit: number) {
  const rows = plan.filter(r => r.cutoffRetry?.started === started);
  if (!Number.isFinite(Date.parse(started)) || new Date(started).toISOString() !== started || rows.length > limit)
    throw Object.assign(new Error('Check batch timestamp and limit'), { code: 'INVALID_CUTOFF_BATCH' });
  return rows.map(r => ({ id: r.id, websiteUrl: r.websiteUrl!, retry: r.cutoffRetry! }));
}

type BatchSettings = Pick<CrawlSchedule, 'priority' | 'batchSize' | 'plannedCents'>;

export function dailySelection(plan: RefreshRow[], schedule: BatchSettings) {
  if (!isBatchSize(schedule.batchSize) || !['stale', 'never_crawled'].includes(schedule.priority)) {
    throw new Error('Invalid daily crawl settings');
  }
  const cents = schedule.plannedCents;
  if (cents != null && (!Number.isSafeInteger(cents) || cents < 0 || cents > 100000))
    throw new Error('Invalid planned spend');
  return sourceBatch(plan, {
    id: row => row.id,
    eligible: row => row.due && !row.hold && (schedule.priority === 'stale' || !row.completed),
    limit: schedule.batchSize,
    // Reserve integer microdollars, rounding up. A read without a measured
    // price waits for manual review when the operator sets a planning cap.
    budget: cents == null ? undefined : {
      remaining: cents * 10000,
      units: row => row.dateOnly ? 0 : row.record.cost == null ? null : Math.ceil(row.record.cost * 1e6),
    },
  });
}

export function dailyBatch(plan: RefreshRow[], schedule: BatchSettings) {
  return dailySelection(plan, schedule).selected;
}

export function coverageSummary(plan: RefreshRow[]) {
  const live = plan.filter((r) => r.visible);
  return {
    public: live.length,
    recent: live.filter((r) => r.recent).length,
    full: live.filter((r) => r.health.evidence.state === 'current').length,
    limited: live.filter((r) => r.health.evidence.state === 'limited').length,
    never: live.filter((r) => !r.completed).length,
    dated: live.filter((r) => r.dates).length,
    pending: live.filter((r) => r.pending).length,
    failed: live.filter((r) => r.problem).length,
    held: live.filter((r) => r.hold).length,
    due: live.filter((r) => r.due).length,
  };
}

export async function scheduledTargets(settings: BatchSettings) {
  return dailyBatch(await refreshPlan(), settings).map(scheduledTarget);
}

export function scheduledTarget(row: RefreshRow) {
  return {
    id: row.id,
    websiteUrl: row.websiteUrl!,
    dateOnly: row.dateOnly,
    ...(row.focus && !row.dateOnly && row.websiteUrl ? { facts: row.focus } : {}),
  };
}

/** Focused early rechecks for runCrawlPipeline, bound to the planned URL. */
export function factTargets(targets: readonly ReturnType<typeof scheduledTarget>[]) {
  return new Map(targets.flatMap((t) => (t.facts ? [[t.id, { url: t.websiteUrl, facts: t.facts }] as const] : [])));
}

export function dateBatch(plan: RefreshRow[], limit: number, retriesOnly = false) {
  return plan
    .filter((r) => (r.watch.due || r.watch.observeDue) && (!retriesOnly || (r.watch.retry && !r.watch.requiresRender)))
    .sort(
      (a, b) =>
        Number(b.watch.announced) - Number(a.watch.announced) ||
        Number(b.urgent) - Number(a.urgent) ||
        Number(b.watch.release.within) - Number(a.watch.release.within) ||
        Number(!!a.watch.checked) - Number(!!b.watch.checked) ||
        (a.watch.next ?? 0) - (b.watch.next ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, limit);
}
