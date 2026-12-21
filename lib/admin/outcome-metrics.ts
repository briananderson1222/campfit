import { outcomeRate } from '@kontourai/directory';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { summerYear } from '@/lib/types';
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { classifyError, crawlResultLabels, failureReason } from './crawl-error-kind';

type Db = Pick<PoolClient, 'query'>;

export const OUTCOME_DAYS = 30;
// Reviewer corrections were first recorded separately from acceptances in
// #182. Earlier corrections are indistinguishable and are never counted.
export const CORRECTIONS_RECORDED_FROM = new Date('2026-12-12T00:00:00-07:00');

// Each attempt from the crawl log, once. Preserved reviews are protected
// decisions, not failures. Scope applies to each listing, not the run.
const LOG_SQL = `
  log AS (
    SELECT r.id AS run, r."startedAt" AS at, r.trigger, e->>'campId' AS camp, e->>'status' AS status,
      coalesce(e->>'error','') AS error, e->>'url' AS url, e->'budget' AS budget, x.pos
    FROM "CrawlRun" r CROSS JOIN LATERAL jsonb_array_elements(r."campLog") WITH ORDINALITY x(e, pos)
    JOIN "Camp" c ON c.id = e->>'campId'
    WHERE r."startedAt" >= now() - make_interval(days => $2)
      AND e->>'status' IN ('ok','no_changes','error','review_preserved')
      AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
  ), attempts AS (
    SELECT * FROM log WHERE status<>'review_preserved' AND error NOT ILIKE 'review-preserved:%'
  )`;

export type RecoveryMetric = {
  failing: number;
  auto: number;
  staff: number;
  open: number;
  since: Date | null;
};

/**
 * Listings whose crawl failed in the period, by what happened next. Each
 * listing counts once, from its first failure in the period. Staff stepped in
 * when a source decision, a manual crawl including the listing, or a website
 * or name edit came before any later success.
 */
export async function recoveryMetric(scope?: string[], days = OUTCOME_DAYS, db: Db = getPool()) {
  const { rows } = await db.query<RecoveryMetric>(
    `WITH ${LOG_SQL}, first AS (
       SELECT DISTINCT ON (camp) camp, run, at, pos FROM attempts WHERE status='error' ORDER BY camp, at, pos
     ), episodes AS (
       SELECT f.camp,
         (SELECT min(s.at) FROM attempts s WHERE s.camp=f.camp AND s.status<>'error'
           AND (s.at > f.at OR (s.run=f.run AND s.pos > f.pos))) AS recovered,
         (SELECT min(t) FROM (
            SELECT d.decided AS t FROM "CampSourceDecision" d WHERE d.camp=f.camp AND d.decided > f.at
            UNION ALL SELECT s.at FROM attempts s WHERE s.camp=f.camp AND s.trigger='MANUAL' AND s.at > f.at
            UNION ALL SELECT l."changedAt" FROM "CampChangeLog" l WHERE l."campId"=f.camp
              AND l."fieldName" IN ('websiteUrl','name','programHeading','morePages') AND l."changedAt" > f.at) staff) AS staff
       FROM first f
     )
     SELECT count(*)::int AS failing,
       count(*) FILTER (WHERE recovered IS NOT NULL AND (staff IS NULL OR staff > recovered))::int AS auto,
       count(*) FILTER (WHERE staff IS NOT NULL AND (recovered IS NULL OR staff <= recovered))::int AS staff,
       count(*) FILTER (WHERE recovered IS NULL AND staff IS NULL)::int AS open,
       (SELECT min(at) FROM log) AS since
     FROM episodes`,
    [scope ?? null, days],
  );
  return rows[0];
}

export type ProviderFailure = {
  key: string;
  name: string;
  provider: string | null;
  checks: number;
  failed: number;
  listings: number;
  failing: boolean;
  error: string;
};

/**
 * Failed checks per provider, or per website when a listing has no provider
 * in its own community. A repeat is a provider that failed in two or more
 * separate crawl runs. Retries inside one run count once.
 */
export async function providerFailures(scope?: string[], days = OUTCOME_DAYS, db: Db = getPool()) {
  const { rows } = await db.query<ProviderFailure>(
    `WITH ${LOG_SQL}, keyed AS (
       SELECT a.*, coalesce(p.id, 'site:' || h.host) AS key, coalesce(p.name, h.host) AS name, p.id AS provider
       FROM attempts a JOIN "Camp" c ON c.id=a.camp
       LEFT JOIN "Provider" p ON p.id=c."providerId" AND p."communitySlug"=c."communitySlug"
       CROSS JOIN LATERAL (SELECT lower(substring(coalesce(a.url, c."websiteUrl")
         from '^[A-Za-z][A-Za-z0-9+.-]*://(?:www[.])?([^/:?#@]+)')) AS host) h
     )
     SELECT key, name, provider, count(DISTINCT run)::int AS checks,
       count(DISTINCT run) FILTER (WHERE status='error')::int AS failed,
       count(DISTINCT camp) FILTER (WHERE status='error')::int AS listings,
       (array_agg(status ORDER BY at DESC, pos DESC))[1]='error' AS failing,
       (array_agg(error ORDER BY at DESC, pos DESC) FILTER (WHERE status='error'))[1] AS error
     FROM keyed WHERE key IS NOT NULL
     GROUP BY key, name, provider HAVING count(*) FILTER (WHERE status='error') > 0
     ORDER BY failed DESC, listings DESC, name, key`,
    [scope ?? null, days],
  );
  const repeated = rows.filter((row) => row.failed >= 2);
  return {
    providers: rows.length,
    repeated: repeated.length,
    stillFailing: repeated.filter((row) => row.failing).length,
    top: repeated.slice(0, 5).map((row) => ({ ...row, reason: errorLabel(row.error) })),
  };
}

export function errorLabel(error: string) {
  const kind = classifyError(error);
  return failureReason(error) ?? crawlResultLabels[kind] ?? 'Crawl failed';
}

export type ExtractionCost = {
  successes: number;
  modelSuccesses: number;
  attempts: number;
  calls: number;
  reported: number;
  tokens: number;
  since: Date | null;
};

/**
 * Measured output tokens per successful AI extraction. Every metered attempt
 * counts toward the cost, including failures and preserved reviews. Model
 * pricing is not configured, so no currency is shown. Input tokens are not
 * metered. Calls without a usage report add nothing, so the figure is a floor.
 */
export async function extractionCost(days = OUTCOME_DAYS, db: Db = getPool()) {
  const { rows } = await db.query<ExtractionCost>(
    `WITH ${LOG_SQL}, metered AS (
       SELECT status, error, at,
         CASE WHEN budget->>'calls' ~ '^[0-9]{1,7}$' THEN (budget->>'calls')::int END AS calls,
         CASE WHEN budget->>'reported' ~ '^[0-9]{1,7}$' THEN (budget->>'reported')::int END AS reported,
         CASE WHEN budget->>'tokens' ~ '^[0-9]{1,9}$' THEN (budget->>'tokens')::bigint END AS tokens
       FROM log
     ), telemetry AS (SELECT min(at) FILTER (WHERE calls > 0) AS start FROM metered)
     SELECT count(*) FILTER (WHERE status IN ('ok','no_changes') AND metered.at >= telemetry.start)::int AS successes,
       count(*) FILTER (WHERE status IN ('ok','no_changes') AND calls > 0)::int AS "modelSuccesses",
       count(*) FILTER (WHERE calls > 0)::int AS attempts,
       coalesce(sum(calls),0)::int AS calls, coalesce(sum(reported),0)::int AS reported,
       coalesce(sum(tokens) FILTER (WHERE calls > 0),0)::float8 AS tokens, telemetry.start AS since
     FROM metered, telemetry GROUP BY telemetry.start`,
    [null, days],
  );
  return rows[0] ?? { successes: 0, modelSuccesses: 0, attempts: 0, calls: 0, reported: 0, tokens: 0, since: null };
}

export type CorrectionMetric = {
  decided: number;
  accepted: number;
  corrected: number;
  rejected: number;
  since: Date;
};

/**
 * Reviewer decisions on fields suggested by crawls and the assistant. A
 * correction is an approval where the reviewer replaced the suggested value.
 * Each field counts once per proposal, at its latest decision.
 */
export async function reviewerCorrections(scope?: string[], days = OUTCOME_DAYS, db: Db = getPool()) {
  const start = new Date(Math.max(Date.now() - days * 86400000, CORRECTIONS_RECORDED_FROM.getTime()));
  const { rows } = await db.query<Omit<CorrectionMetric, 'since'>>(
    `WITH decisions AS (
       SELECT DISTINCT ON (m.dimensions->>'proposalId', m.dimensions->>'field')
         m.dimensions->>'proposalId' AS proposal, m.dimensions->>'field' AS field, m."metricName" AS name
       FROM "CrawlMetric" m
       WHERE m."metricName" IN ('field_approved','field_rejected') AND m."recordedAt" >= $2
         AND m.dimensions ? 'proposalId' AND m.dimensions ? 'field'
       ORDER BY m.dimensions->>'proposalId', m.dimensions->>'field', m."recordedAt" DESC, m.id DESC
     ), scoped AS (
       SELECT d.* FROM decisions d JOIN "CampChangeProposal" p ON p.id=d.proposal JOIN "Camp" c ON c.id=p."campId"
       WHERE ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
     ), corrections AS (
       SELECT DISTINCT e.metadata->>'proposalId' AS proposal, substring(e."sourceLocator" from ':field:(.+)$') AS field
       FROM "SurfaceEvidence" e WHERE e.metadata->>'reviewKind'='reviewer-correction'
     )
     SELECT count(*)::int AS decided,
       count(*) FILTER (WHERE s.name='field_rejected')::int AS rejected,
       count(*) FILTER (WHERE s.name='field_approved' AND k.proposal IS NOT NULL)::int AS corrected,
       count(*) FILTER (WHERE s.name='field_approved' AND k.proposal IS NULL)::int AS accepted
     FROM scoped s LEFT JOIN corrections k ON k.proposal=s.proposal AND k.field=s.field`,
    [scope ?? null, start],
  );
  return { ...rows[0], since: start };
}

// Cohort by opening time, not by close time. Multiple reports for the
// same listing count separately for resolution, once for current coverage.
export async function reviewCoverage(scope?: string[], days = OUTCOME_DAYS, db: Db = getPool()) {
  const { rows } = await db.query<{
    reports: number; closed: number; reviewed: number; dated: number;
  }>(`WITH reports AS (
       SELECT r.status, r."campId" FROM "CampReport" r JOIN "Camp" c ON c.id=r."campId"
       WHERE r."createdAt" BETWEEN now()-make_interval(days=>$2) AND now()
         AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
     ), reviewed AS (
       SELECT c.id, (${PUBLIC_CAMP_SQL}) AND EXISTS (
         SELECT FROM "CampSchedule" s WHERE s."campId"=c.id AND s."archivedAt" IS NULL
           AND s."startDate" BETWEEN make_date($3,1,1) AND make_date($3,12,31)
           AND coalesce(s."endDate",s."startDate") >= greatest(s."startDate",(now() AT TIME ZONE 'America/Denver')::date)
       ) AS dated FROM "Camp" c WHERE c.id IN (SELECT "campId" FROM reports WHERE status='REVIEWED')
     )
     SELECT count(*)::int reports, count(*) FILTER (WHERE status IN ('REVIEWED','DISMISSED'))::int closed,
       (SELECT count(*)::int FROM reviewed) reviewed, (SELECT count(*)::int FROM reviewed WHERE dated) dated
     FROM reports`, [scope ?? null, days, summerYear(new Date())]);
  return rows[0];
}

export async function outcomeMetrics(scope: string[] | undefined, db: Db = getPool()) {
  const [recovery, providers, cost, corrections, coverage] = await Promise.all([
    recoveryMetric(scope, OUTCOME_DAYS, db),
    providerFailures(scope, OUTCOME_DAYS, db),
    // Model usage is site-wide. Moderators never see it.
    scope ? null : extractionCost(OUTCOME_DAYS, db),
    reviewerCorrections(scope, OUTCOME_DAYS, db),
    reviewCoverage(scope, OUTCOME_DAYS, db),
  ]);
  return { days: OUTCOME_DAYS, recovery, providers, cost, corrections, coverage };
}

export type OutcomeMetrics = Awaited<ReturnType<typeof outcomeMetrics>>;

/** A share only when the denominator exists. Missing data is never zero. */
export function share(part: number, whole: number) {
  return outcomeRate(part, whole);
}

export function tokensPerSuccess(cost: ExtractionCost) {
  return cost.modelSuccesses > 0 && cost.reported > 0 ? Math.round(cost.tokens / cost.modelSuccesses) : null;
}
