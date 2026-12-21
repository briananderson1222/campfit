import { sourceDecision } from '@kontourai/directory';
import { dateProgram } from '@/lib/ingestion/date-programs';
import { retryReviewedRoute } from '@/lib/ingestion/schedule-route';
import { manualDateRetryProgram } from './date-retry';
import { boulderSchedule } from '@/lib/ingestion/boulder-schedule';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { areaName } from '@/lib/communities';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { formatCampDate } from '@/lib/date-format';
import { summerYear } from '@/lib/types';
import { formatCurrency, getAgeRangeSummary, priceUnit } from '@/lib/utils';
import { looksLikeArtifactName } from '@/lib/ingestion/content-guards';
import { getAdminCampDetail, programHeadingInput, updateLockedCampFields } from './camp-repository';
import { classifyError, crawlResultLabels } from './crawl-error-kind';
import { PRIOR_HEADING_SQL, OPEN_CRAWL_ISSUE_SQL, PENDING_SQL, RECENT_CRAWL_ISSUES_SQL } from './crawl-queue';
import { holdPublishedCamp } from './directory-actions';
import { isValidHttpUrl } from './onboarding-validation';
import { priorHeadingIssue, programMatchIssue, scheduleIssue } from './program-match-issue';
import { lockCampForClaimWrites } from './unreviewed-change';

type Db = Pick<PoolClient, 'query'>;
type Issue = {
  id: string;
  slug: string;
  hasSeasonDates: boolean;
  area: string;
  requiresRender: boolean;
  priorHeading?: string | null;
  name: string;
  provider: string | null;
  website: string | null;
  city: string | null;
  revision: string;
  run: string;
  attempted: string;
  error: string | null;
  previous: string | null;
  url: string | null;
  due: boolean;
  note: string | null;
};

// A reminder can outlive the diagnostics window. A successful read supersedes
// the original question. Preserve the original attempt time at SQL precision.
export async function sourceIssues(scope?: string[], id?: string, db: Db = getPool()) {
  const { rows } = await db.query<Issue>(
    `
 SELECT c.id,c.name,c.slug,c.city,
   EXISTS (SELECT FROM "CampSchedule" s WHERE s."campId"=c.id AND s."archivedAt" IS NULL
     AND s."endDate">=make_date($3,1,1) AND s."startDate"<make_date($3+1,1,1)) AS "hasSeasonDates",
   c."websiteUrl" AS website,c."communitySlug" AS area,c.xmin::text AS revision,
   coalesce(nullif(trim(c."organizationName"),''),CASE WHEN p."communitySlug"=c."communitySlug" THEN p.name END) AS provider,
   COALESCE(p."requiresRender",false) AS "requiresRender", ${PRIOR_HEADING_SQL} AS "priorHeading",
   coalesce(issue.run_id,d.run) AS run, coalesce(issue."startedAt",d.attempted)::text AS attempted,
   issue.error,issue.url,d.id AS previous,d.revisit IS NOT NULL AS due, d.note
 FROM "Camp" c LEFT JOIN "Provider" p ON p.id=c."providerId"
 LEFT JOIN (${RECENT_CRAWL_ISSUES_SQL}) issue ON ${OPEN_CRAWL_ISSUE_SQL}
 LEFT JOIN LATERAL (SELECT * FROM "CampSourceDecision"
   WHERE camp=c.id AND area=c."communitySlug" ORDER BY decided DESC,id DESC LIMIT 1) d ON true
 WHERE ${PUBLIC_CAMP_SQL} AND NOT ${PENDING_SQL}
 AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
 AND ($2::text IS NULL OR c.id=$2)
 AND (d.revisit IS NULL OR d.revisit<=now())
 AND ((issue.run_id IS NOT NULL AND NOT issue.preserved AND issue.run_id IS DISTINCT FROM d.run)
   OR (d.revisit IS NOT NULL AND NOT coalesce(issue.preserved,false)
     AND d.attempted > coalesce(c."lastCrawledAt",'-infinity')))
 ORDER BY d.revisit ASC NULLS LAST, "hasSeasonDates",
   issue."startedAt" DESC,c.name,c.id`,
    [scope ?? null, id ?? null, summerYear(new Date())],
  );
  return rows.filter(
    (row) =>
      row.due ||
      (row.error && manualDateRetryProgram({
        requiresRender: row.requiresRender, pendingReview: false, hasSeasonDates: row.hasSeasonDates,
        hasWebsite: !!row.website && isValidHttpUrl(row.website), websiteUrl: row.website, latestUrl: row.url,
        latestError: row.error, communitySlug: row.area, campSlug: row.slug, campName: row.name,
      }, summerYear(new Date()))) ||
      ['AMBIGUOUS_MATCH', 'PROGRAM_MISMATCH', 'NO_ITEMS', 'MISSING_PAGE', 'INVALID_URL'].includes(
        classifyError(row.error ?? ''),
      ),
  );
}

export async function sourceReviewIds(scope?: string[]) {
  return (await sourceIssues(scope)).map((row) => row.id);
}

function finding(row: Issue, website: string | null) {
  const kind = classifyError(row.error ?? '');
  if (!website || !isValidHttpUrl(website))
    return {
      title: 'Where is this camp listed?',
      label: 'Provider link needed',
      detail: 'Find the current program on the provider’s website and save its page here.',
    };
  if (row.url && row.url !== website)
    return {
      title: 'Does the new link show this camp?',
      label: 'Link changed',
      detail: 'The earlier check used a different page. Check the saved link for this program and location.',
    };
  const prior = priorHeadingIssue(row.priorHeading, summerYear(new Date()));
  if (prior) return prior;
  if (kind === 'AMBIGUOUS_MATCH') {
    const match = programMatchIssue(row.error!);
    return {
      ...match,
      title:
        match.label === 'No name match'
          ? 'Is this camp still offered?'
          : match.label === 'Age range unclear'
            ? 'Which ages belong to this camp?'
            : 'Which program matches this listing?',
    };
  }
  if (kind === 'MISSING_PAGE' || kind === 'INVALID_URL')
    return {
      title: 'Did the program page move?',
      label: crawlResultLabels[kind],
      detail: 'Look for a new link on the provider’s site. A broken link alone doesn’t mean the camp closed.',
    };
  if (kind === 'EXTRACTION_FAILED')
    return {
      title: 'Do the saved dates still match?',
      label: 'Schedule unreadable',
      detail: 'The full read failed. Compare the schedule separately or open the provider page.',
    };
  if (kind === 'NO_ITEMS')
    return {
      title: 'Is this camp still offered?',
      label: 'No programs extracted',
      detail: 'Check for a different name or a new season page. The crawler couldn’t read any programs.',
    };
  if (row.url === website && retryReviewedRoute(website, row.error ?? '')) {
    return {
      title: 'Do the dates match on the new page?',
      label: 'Provider redirect',
      detail: 'The earlier check stopped when the page moved. Compare the saved dates on the new page.',
    };
  }
  const delta = scheduleIssue(row.error ?? '');
  if (delta) return delta;
  if (kind === 'PROGRAM_MISMATCH')
    return {
      title: 'Is this the right program and season?',
      label: 'Possible mismatch',
      detail: 'Compare the program name, location and year before changing the listing.',
    };
  return {
    title: 'Has the provider posted an update?',
    label: 'Scheduled follow-up',
    detail: 'Check the current listing against the provider’s page.',
  };
}

// Project only what the compact list displays. Never send logs, internal notes or versions with it.
export function listingSummary(row: Issue) {
  const area = areaName(row.area);
  return {
    id: row.id,
    name: row.name,
    area,
    place: [row.provider !== row.name && row.provider, row.city || area].filter(Boolean).join(' · '),
    reason: finding(row, row.website).label,
    due: row.due,
  };
}

export async function sourceReview(id: string, scope?: string[], db: Db = getPool()) {
  const [row] = await sourceIssues(scope, id, db);
  return row ? reviewForIssue(row, db) : null;
}

// Keep provider evidence accessible when an actual difference blocks automatic retries.
function scheduleLinks(program: ReturnType<typeof dateProgram>) {
  if (program?.reader === 'venues') return program.venues.map(({ label, url }) => ({ label, url }));
  if (program?.reader === 'cu') return [{ label: '2027 schedule', url: boulderSchedule(program.ages).url }];
  if (program?.reader === 'calendar') return [{ label: '2027 schedule', url: program.documentUrl }];
  return [];
}

export async function reviewForIssue(row: Issue, db: Db = getPool()) {
  const { id } = row;
  const camp = await getAdminCampDetail(id, db);
  if (!camp || camp.communitySlug !== row.area) return null;
  const { name, websiteUrl, ageGroups, pricing, schedules, provider } = camp;
  const heading = camp.programHeading ?? null;
  const year = summerYear(new Date());
  const version = createHash('sha256')
    .update(JSON.stringify([year, row, name, websiteUrl, ageGroups, pricing, schedules, provider, heading]))
    .digest('hex');
  const dates = schedules.filter(
    (s) => (s.endDate || s.startDate) >= year + '-01-01' && s.startDate < year + 1 + '-01-01',
  );
  // The query already excludes open reviews. The retry route checks again on submit.
  const dateCheck = row.error && manualDateRetryProgram({
    requiresRender: row.requiresRender, pendingReview: false, hasSeasonDates: dates.length > 0,
    hasWebsite: !!websiteUrl && isValidHttpUrl(websiteUrl), websiteUrl, latestUrl: row.url,
    latestError: row.error, communitySlug: row.area, campSlug: camp.slug, campName: name,
  }, year);
  const rate = pricing.find(
    (p) => p.amount != null && (!p.scheduleId || dates.some((s) => s.id === p.scheduleId)),
  );
  return {
    id,
    version,
    name,
    websiteUrl,
    heading,
    area: row.area,
    run: row.run,
    canCheckDates: !!dateCheck,
    scheduleLinks: year === 2027 && websiteUrl && websiteUrl === row.url
      ? scheduleLinks(dateProgram(websiteUrl, row.area, camp.slug, name))
      : [],
    canRetry:
      !!row.error &&
      !!websiteUrl &&
      isValidHttpUrl(websiteUrl) &&
      !row.requiresRender &&
      (!!dateCheck || ['AMBIGUOUS_MATCH', 'NO_ITEMS', 'PROGRAM_MISMATCH'].includes(classifyError(row.error)) ||
        (!!row.url && row.url !== websiteUrl)),
    attempted: row.attempted,
    location: [camp.organizationName || provider?.name, camp.city].filter(Boolean).join(' · '),
    finding: finding(row, websiteUrl),
    reminder: row.due ? row.note : null,
    dates: dates.map((s) => [s.startDate, s.endDate] as const),
    year,
    ages: getAgeRangeSummary(ageGroups),
    price: rate
      ? (pricing.length > 1 ? 'From ' : '') + formatCurrency(Number(rate.amount)) + priceUnit[rate.unit]
      : 'Price not listed',
  };
}
export type SourceReview = NonNullable<Awaited<ReturnType<typeof sourceReview>>>;

export async function sourceHistory(scope?: string[]) {
  const { rows } = await getPool().query<{
    id: string;
    name: string;
    outcome: string;
    note: string;
    actor: string;
    decided: Date;
    revisit: Date | null;
  }>(
    `
 SELECT d.id,c.name,d.outcome,d.note,d.actor,d.decided,d.revisit
 FROM "CampSourceDecision" d JOIN "Camp" c ON c.id=d.camp AND c."communitySlug"=d.area
 WHERE $1::text[] IS NULL OR d.area=ANY($1)
 ORDER BY d.decided DESC LIMIT 20`,
    [scope ?? null],
  );
  return rows;
}

export class DecisionError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export async function decideSource(input: Record<string, unknown>, actor: string, scope?: string[]) {
  const { id, version, outcome, confirmed, delay } = input;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  if (typeof id !== 'string' || !id || typeof version !== 'string' || !version)
    throw new DecisionError('Choose a current listing.');
  const note = text(input.note);
  if (note.length > 500) throw new DecisionError('Use up to 500 characters.');
  let reason: string;
  switch (outcome) {
    case 'later':
      if (delay !== 7 && delay !== 14 && delay !== 30) throw new DecisionError('Choose a recheck date.');
      reason = note || 'Check the provider page again.';
      break;
    case 'checked':
      if (confirmed !== true) throw new DecisionError('Confirm the program, location and season first.');
      reason = note || 'Checked program, location and season on the provider site.';
      break;
    case 'hidden':
      if (!note || confirmed !== true)
        throw new DecisionError('Confirm the camp was discontinued and include the evidence.');
      reason = note;
      break;
    case 'corrected':
      reason = 'Corrected listing';
      break;
    default:
      throw new DecisionError('Choose a review outcome.');
  }
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await lockCampForClaimWrites(client, id);
    const locked = await client.query(
      'SELECT id FROM "Camp" WHERE id=$1 AND ($2::text[] IS NULL OR "communitySlug"=ANY($2)) FOR UPDATE',
      [id, scope ?? null],
    );
    const camp = locked.rowCount ? await sourceReview(id, scope, client) : null;
    const event = sourceDecision(camp && { id: camp.id, revision: camp.version },
      { id, revision: version, decision: outcome },
      { actor, allowed: ['checked', 'hidden', 'corrected', 'later'] as const, now: Date.now() });
    if (!camp || !event)
      throw new DecisionError('This review changed. Reload before deciding.', 409);
    if (outcome === 'hidden') await holdPublishedCamp(client, id, actor, reason);
    if (outcome === 'corrected') {
      const name = text(input.name),
        website = text(input.websiteUrl);
      if (!name || looksLikeArtifactName(name))
        throw new DecisionError('Enter the program name as shown by the provider.');
      if (!website || !isValidHttpUrl(website)) throw new DecisionError('Enter one valid provider website.');
      // An older form sends no heading. Leave the saved one alone.
      const heading = input.heading === undefined ? camp.heading : programHeadingInput(input.heading);
      if (heading === undefined)
        throw new DecisionError('Copy one heading from the provider’s page, up to 120 characters.');
      const changes: Array<[string, string | null]> = [];
      if (name !== camp.name) changes.push(['name', name]);
      if (website !== camp.websiteUrl) changes.push(['websiteUrl', website]);
      if (heading !== camp.heading) changes.push(['programHeading', heading]);
      if (!changes.length) throw new DecisionError('Change the name, link or page heading first.');
      const labels: Record<string, string> = {
        name: 'program name', websiteUrl: 'provider link', programHeading: 'page heading',
      };
      reason = 'Updated ' + changes.map(([field]) => labels[field]).join(', ') + '.';
      await updateLockedCampFields(client, id, changes, actor);
    }
    const { rows } = await client.query<{ revisit: Date | null }>(
      `
    INSERT INTO "CampSourceDecision" (camp,run,area,website,attempted,outcome,actor,note,revisit)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,((now() AT TIME ZONE 'America/Denver')::date+$9::int)::timestamp AT TIME ZONE 'America/Denver')
    RETURNING revisit`,
      [
        id,
        camp.run,
        camp.area,
        camp.websiteUrl,
        camp.attempted,
        event.decision,
        event.actor,
        reason,
        outcome === 'later' ? delay : null,
      ],
    );
    await client.query('COMMIT');
    return {
      message: rows[0].revisit
        ? 'Review on ' + formatCampDate(rows[0].revisit)
        : outcome === 'hidden'
          ? 'Returned to drafts'
          : outcome === 'checked'
            ? 'Source checked'
            : 'Listing updated',
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
