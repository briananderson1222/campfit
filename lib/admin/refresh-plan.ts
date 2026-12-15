import { discoveryRoot, unrelatedSchedule } from '@/lib/ingestion/date-links';
import { programReader } from '@/lib/ingestion/date-programs';
import { sectionReader, venueReader } from '@/lib/ingestion/program-headings';
import { sourceReadPattern, type SourceAttempt } from '@/lib/ingestion/lookout-sources';
import type { DatePage } from '@/lib/ingestion/date-discovery';
import { announcedRefresh, canObserveFields, refreshWindow } from '@kontourai/directory';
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
} from './crawl-queue';
import { SUPERSEDED_FIELDS_SQL, PAST_REGISTRATION_SQL } from './review-conflicts';
import { asCrawlSchemaError } from './crawl-repository';
import type { CrawlSchedule } from './schedule-repository';

const day = 86400000;
interface Source {
  slug?: string;
  providerSite?: string | null;
  requiresRender?: boolean;
  city?: string;
  address?: string;
  binding?: string;
  version?: string;
  fields?: string[][] | null;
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
  draft: boolean;
  visible: boolean;
  named: boolean;
  valid: boolean;
  eligible: boolean;
  changed: boolean;
  dates: boolean;
  interest: boolean;
  pending: boolean;
  conflict: boolean;
  error: string | null;
  lastRead?: { model: string; partial: boolean } | null;
  attempts?: SourceAttempt[] | null;
  opens: Date | null;
  openingDate?: string | null;
  openingTime?: string | null;
  completed: Date | null;
  tried: Date | null;
}

function limitedRead(read: Source['lastRead']) {
  if (!read) return null;
  if (read.partial) return 'Only part of the page was read';
  if (read.model === 'traverse:' + programReader) return 'Program heading and 2027 dates only';
  if (read.model === 'traverse:' + sectionReader) return 'Program headings and ages only';
  if (read.model === 'traverse:' + venueReader) return 'Venue, ages, dates, hours and weekly rate only';
  return null;
}

export function planSource(row: Source, now: number) {
  const lastAttempt = row.tried?.getTime() ?? null;
  const opens = row.opens?.getTime();
  const issue = row.error === null ? null : classifyError(row.error);
  const problem = issue && issue !== 'REVIEW_PRESERVED' ? issue : null;
  const urgent = opens != null && opens >= now - 1.5 * day && opens <= now + 7 * day;
  const trend = sourceReadPattern(row.websiteUrl, problem, row.attempts ?? []);
  const quiet = !problem && trend.outcome === 'unchanged' && trend.streak >= 3;
  const manual =
    problem &&
    !row.changed &&
    (['ROBOTS_BLOCKED', 'INVALID_URL', 'MISSING_PAGE', 'TOO_MANY_REDIRECTS'].includes(problem) ||
      (trend.outcome === 'error' &&
        trend.repeated &&
        ['BLOCKED', 'AMBIGUOUS_MATCH', 'PROGRAM_MISMATCH', 'NO_ITEMS', 'BROWSER_REQUIRED'].includes(
          problem,
        )));
  const hold = row.conflict
    ? 'Recheck changed or past evidence'
    : row.pending
      ? 'Finish review'
      : !row.named
        ? 'Fix name'
        : !row.valid || manual
          ? 'Check source'
          : null;
  const interval = !row.visible
    ? 30
    : urgent
      ? 1
      : row.interest && !row.dates
        ? 3
        : !row.dates || row.interest
          ? 7
          : quiet
            ? 21
            : 14;
  // The SQL eligibility check is repeated under the pipeline's normal
  // safeguards. A source correction invalidates the old URL's cooldown.
  const timing = refreshWindow({
    now,
    lastAttempt: row.changed ? null : lastAttempt,
    interval: interval * day,
    opening: urgent ? opens : undefined,
    cooldown: 2 * 3600000,
    hold: !!hold,
  });
  // Discovery never goes through createProposal, which replaces pending work.
  // Date holds and the last attempt are independent of a full page extraction.
  const overlap =
    row.pending &&
    (!row.fields?.length ||
      !canObserveFields(['schedules', 'sessionHours'], row.fields, [
        'name',
        'organizationName',
        'providerId',
        'websiteUrl',
        'applicationUrl',
        'address',
        'city',
        'state',
        'zip',
        'communitySlug',
        'campType',
        'campTypes',
      ]));
  const blocked =
    !row.changed &&
    problem &&
    ['ROBOTS_BLOCKED', 'INVALID_URL', 'TOO_MANY_REDIRECTS', 'BLOCKED'].includes(problem);
  const dateHold =
    !row.visible || row.dates || !row.named || !row.valid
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
  // Count only consecutive transient primary failures on the same listing
  // and URL. A failed secondary link never accelerates the primary crawl.
  const errors = [row.proof?.[0]?.error, ...(row.previousErrors ?? [])];
  const end = errors.findIndex((e) => !e || !['network', 'timeout', 'temporary', 'unreadable'].includes(e));
  const failures = end < 0 ? errors.length : end;
  const dateTiming = announcedRefresh({
    now,
    lastAttempt: row.checked?.getTime() ?? null,
    interval: interval * day,
    opening: urgent ? opens : undefined,
    cooldown: failures === 1 ? 15 * 60000 : 7200000,
    retry: { failures, delays: [15 * 60000, day] },
    hold: !!dateHold,
    revisit: row.revisit?.getTime(),
  });
  const waiting = dateTiming.announced && !dateTiming.due && !urgent;
  const due = row.eligible && timing.due && !waiting;
  const reason =
    hold ??
    (waiting
      ? 'Waiting for schedule release'
      : row.changed
        ? 'Updated source'
        : urgent
          ? 'Registration opening'
          : !row.tried
            ? 'First attempt'
            : !row.visible
              ? 'Unpublished'
              : !row.dates
                ? 'Waiting for dates'
                : quiet && !row.interest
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
    conflict: row.conflict,
    recent: !!row.completed && row.completed.getTime() >= now - 30 * day,
    limited: row.completed ? limitedRead(row.lastRead) : null,
    completed: row.completed,
    tried: row.tried,
    problem: problem ? (failureReason(row.error!) ?? crawlResultLabels[problem]) : null,
    due,
    hold,
    reason,
    next: waiting && !hold ? dateTiming.next : timing.next,
    watch: {
      slug: row.slug,
      providerSite: row.providerSite,
      requiresRender: row.requiresRender === true,
      city: row.city,
      address: row.address,
      binding: row.binding,
      token: [row.binding, row.version, row.policy, row.checkId, Number(!!row.requiresRender)].join(':'),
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
      retry: failures > 0 && failures <= 2 && !dateTiming.announced && !dateHold,
      revisit: row.revisit && (!row.checked || row.checked < row.revisit) && !row.dates ? row.revisit : null,
    },
    urgent,
    openingDate: row.opens ? row.openingDate : null,
    openingTime: row.openingTime,
    streak: trend.streak,
    interval,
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
      SELECT e->>'campId' AS camp, r.id, e, row_number() OVER
        (PARTITION BY e->>'campId' ORDER BY r."startedAt" DESC, r.id DESC) AS seq
      FROM "CrawlRun" r CROSS JOIN LATERAL jsonb_array_elements(r."campLog") e
      WHERE r."startedAt" >= now() - interval '45 days'
    ), history AS (
      SELECT camp, json_agg(json_build_object('id', id, 'url', e->>'url', 'error', e->>'error',
        'status', e->>'status', 'skipped', e->>'skipped') ORDER BY seq) FILTER (WHERE seq <= 4) AS attempts,
        (array_agg(json_build_object('model', e->>'model', 'partial', e->>'incomplete' IS NOT NULL)
          ORDER BY seq) FILTER (WHERE e->>'status' IN ('ok','no_changes')))[1] AS last_read
      FROM attempts GROUP BY camp
    )
    SELECT provider."websiteUrl" AS "providerSite", provider."requiresRender",
      c.id, c.name, c.slug,c.address,c.city,c.xmin::text AS version,c."communitySlug" AS area, c."websiteUrl",
      subject.binding, rules.id::text AS policy, rules.booking,rules.revisit,
      CASE WHEN review.proof->0->>'result'='no-dates' THEN review.happened END AS reviewed,
      review.actor='campfit-ai-review-2027' AS "reviewedByAI",
      obs.happened AS checked, obs.kind AS outcome, obs.proof,
      ARRAY(SELECT w.proof->0->>'error' FROM "DateWatch" w
        WHERE w.camp=c.id AND w.binding=subject.binding AND w.id<obs.id AND w.kind<>'policy'
        ORDER BY w.id DESC LIMIT 2) AS "previousErrors",obs.id::text AS "checkId",reviews.fields,
      c."directoryStatus"='DRAFT' AS draft, (${PUBLIC_CAMP_SQL}) AS visible, ${NAMED_CAMP_SQL} AS named, ${WEBSITE_SQL} AS valid,
      (${DUE_SQL}) AS eligible, ${SOURCE_CHANGED_SQL} AS changed,
      c."lastCrawledAt" AS completed, greatest(c."lastCrawlAttemptAt", c."lastCrawledAt") AS tried,
      c."registrationOpenDate"::text AS "openingDate", c."registrationOpenTime" AS "openingTime",
      CASE WHEN c."directoryStatus" ='PUBLISHED' AND c."registrationStatus" IN ('COMING_SOON','UNKNOWN','OPEN')
        THEN ${OPENING_INSTANT_SQL} END AS opens,
      EXISTS (SELECT FROM "CampSchedule" s WHERE s."campId"=c.id AND s."archivedAt" IS NULL
        AND s."startDate" BETWEEN make_date($2,1,1) AND make_date($2,12,31)
        AND coalesce(s."endDate",s."startDate") >= greatest(s."startDate",(now() AT TIME ZONE 'America/Denver')::date)) AS dates,
      (EXISTS (SELECT FROM "SavedCamp" s WHERE s."campId"=c.id)
        OR EXISTS (SELECT FROM "DirectoryFollow" f WHERE f."communitySlug"=c."communitySlug"
          AND f.filters->>'campId'=c.id AND f.filters->>'sessionYear'=$2::int::text)) AS interest,
      issue.error, history.attempts, history.last_read AS "lastRead",
      reviews.pending, coalesce(reviews.conflict,false) AS conflict
    FROM "Camp" c LEFT JOIN (${RECENT_CRAWL_ISSUES_SQL}) issue ON ${OPEN_CRAWL_ISSUE_SQL}
    LEFT JOIN "Provider" provider ON provider.id=c."providerId" AND provider."communitySlug"=c."communitySlug"
    LEFT JOIN history ON history.camp = c.id
    CROSS JOIN LATERAL (SELECT md5(jsonb_build_array(c."communitySlug",c."providerId",c.name,c.city,c.address,c."websiteUrl")::text) binding) subject
    LEFT JOIN LATERAL (SELECT * FROM "DateWatch" w WHERE w.camp=c.id AND w.binding=subject.binding AND w.kind='policy' ORDER BY w.id DESC LIMIT 1) rules ON true
    LEFT JOIN LATERAL (SELECT * FROM "DateWatch" w WHERE w.camp=c.id AND w.binding=subject.binding AND w.kind<>'policy' ORDER BY w.id DESC LIMIT 1) obs ON true
    LEFT JOIN LATERAL (SELECT w.happened,w.actor,w.proof FROM "DateWatch" w
      WHERE w.camp=c.id AND w.binding=subject.binding AND w.kind='policy' AND w.id>obs.id
        AND w.proof->0->>'observation'=obs.id::text ORDER BY w.id DESC LIMIT 1) review ON true
    CROSS JOIN LATERAL (SELECT count(*)>0 AS pending,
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
  return rows
    .map((row) => planSource(row, now.getTime()))
    .sort(
      (a, b) =>
        Number(b.due) - Number(a.due) ||
        Number(b.urgent) - Number(a.urgent) ||
        (a.next ?? Infinity) - (b.next ?? Infinity) ||
        a.interval - b.interval ||
        a.id.localeCompare(b.id),
    );
}

export function dailyBatch(plan: RefreshRow[], schedule: Pick<CrawlSchedule, 'priority' | 'batchSize'>) {
  if (![5, 10].includes(schedule.batchSize) || !['stale', 'never_crawled'].includes(schedule.priority)) {
    throw new Error('Invalid daily crawl settings');
  }
  return plan
    .filter((r) => r.due && (schedule.priority === 'stale' || !r.completed))
    .slice(0, schedule.batchSize);
}

export function coverageSummary(plan: RefreshRow[]) {
  const live = plan.filter((r) => r.visible);
  return {
    public: live.length,
    recent: live.filter((r) => r.recent).length,
    limited: live.filter((r) => r.recent && r.limited).length,
    never: live.filter((r) => !r.completed).length,
    dated: live.filter((r) => r.dates).length,
    pending: live.filter((r) => r.pending).length,
    failed: live.filter((r) => r.problem).length,
    held: live.filter((r) => r.hold).length,
    due: live.filter((r) => r.due).length,
  };
}

export async function scheduledTargets(settings: Pick<CrawlSchedule, 'priority' | 'batchSize'>) {
  return dailyBatch(await refreshPlan(), settings).map((row) => ({
    id: row.id,
    websiteUrl: row.websiteUrl!,
  }));
}

export function dateBatch(plan: RefreshRow[], limit: number, retriesOnly = false) {
  return plan
    .filter((r) => r.watch.due && (!retriesOnly || (r.watch.retry && !r.watch.requiresRender)))
    .sort(
      (a, b) =>
        Number(b.watch.announced) - Number(a.watch.announced) ||
        Number(b.urgent) - Number(a.urgent) ||
        Number(!!a.watch.checked) - Number(!!b.watch.checked) ||
        (a.watch.next ?? 0) - (b.watch.next ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, limit);
}
