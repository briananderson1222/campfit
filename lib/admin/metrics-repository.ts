import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { getPool } from '@/lib/db';
import { campfitVocabulary } from '@/lib/trust-vocabulary';
import { communityScopeSql } from './community-access';
import type { FieldDiff, LLMExtractionResult, ProposedChanges } from './types';

export interface VerifiedCoverageMetric {
  /** Total public camps in scope. */
  total: number;
  /** Camps whose `dataConfidence` is `VERIFIED`. */
  verified: number;
  /** Integer percent (0–100) of camps fully verified; 0 when total is 0. */
  pct: number;
}

/**
 * Site-wide roll-up of the per-camp CoverageMeter: the count and % of camps
 * whose data is fully verified — the user-acquisition gate metric (R3/AC3).
 *
 * Verification-authority cutover (docs/verification-authority.md): this used
 * to recompute the deleted `lib/admin/verification.ts`'s `isFullyVerified`
 * rule itself, in SQL, over `Camp.fieldSources` (every `REQUIRED_FOR_VERIFIED`
 * field's `approvedAt`). It now just counts `Camp."dataConfidence" =
 * 'VERIFIED'` instead of re-deriving coverage, for two reasons:
 *
 *   1. `dataConfidence` is now the SOLE, already-computed output of
 *      `lib/admin/verification-authority.ts`'s `refreshCampVerificationCache`
 *      (verification-authority.md: "a repo-wide grep for `dataConfidence" =`
 *      outside this module returns no matches") — it is derived from the full
 *      Claim ledger, which covers all 8 `VERIFIED_CAMP_FIELDS`
 *      (verification-policy.ts) PLUS the `sessions-verified` rollup over every
 *      non-archived Session's own Verified Session Claim Set
 *      (`buildVerifiedCampClaimGroup`'s 9 requirements, all-required).
 *      `Camp.fieldSources` has no slot for Session-level verification at all
 *      — re-deriving "verified" from it (even with the new 8-field list)
 *      would silently call a camp with unverified Sessions "fully verified".
 *   2. `fieldSources` is now legacy/dual-written (kept only for the `/attest`
 *      route's audit trail — see `entity-admin-repository.ts`'s
 *      `recordCampAttestationEvidence` comment, "KEPT (legacy, rollback path)")
 *      alongside the real Claim ledger, not guaranteed to reflect every write
 *      path that can change verification, so it is no longer a trustworthy
 *      independent "coverage" source either.
 *
 * This makes the metric read the EXACT SAME column `lib/trust.ts`'s
 * `isCampVerified`/`TrustBadge`/`rankByTrust` read — "one definition of
 * verified" (lib/trust.ts's header comment) by construction, not by keeping
 * two independent implementations of the rule in lock-step.
 *
 * Pass a moderator's community slugs to scope the figure; omit for the
 * site-wide (admin) number.
 */
export async function getVerifiedCoverageMetric(
  communitySlugs?: string[],
): Promise<VerifiedCoverageMetric> {
  const pool = getPool();
  const scope = communityScopeSql(communitySlugs, 'c."communitySlug"', 1);

  const { rows } = await pool.query<{ total: number; verified: number }>(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE c."dataConfidence" = 'VERIFIED' AND c."lastVerifiedAt" IS NOT NULL)::int AS verified
     FROM "Camp" c
     WHERE ${PUBLIC_CAMP_SQL}${scope.clause}`,
    scope.values as unknown[],
  );

  const total = Number(rows[0]?.total ?? 0);
  const verified = Number(rows[0]?.verified ?? 0);
  return {
    total,
    verified,
    pct: total > 0 ? Math.round((verified / total) * 100) : 0,
  };
}

export interface ExtractionMetricRow {
  name: string;
  value: number;
  dims: Record<string, string>;
}

/**
 * Pure builder for the per-extraction metric rows `recordExtractionMetrics`
 * writes to `CrawlMetric` — split out (network-free, no `getPool()` call)
 * so tests can assert the metric-name/value shape directly without a DB.
 *
 * `provider_calls` (traverse 0.8.0's `ExtractionResult.providerCalls`,
 * threaded via `LLMExtractionResult.providerCalls` — see
 * `lib/ingestion/crawl-pipeline.ts`'s `toLegacyMetricsResult` /
 * `lib/ingestion/traverse-pipeline.ts`) is recorded alongside `tokens_used`
 * with the same `{ campId }` dims, following that metric's convention: one
 * row per extraction call, campId-scoped, no siteHost dim (unlike the
 * site-level metrics above it).
 */
export function buildExtractionMetricRows(opts: {
  campId: string;
  siteHost: string;
  result: LLMExtractionResult;
  changesFound: number;
  durationMs: number;
}): ExtractionMetricRow[] {
  const { campId, siteHost, result, changesFound, durationMs } = opts;

  const metrics: ExtractionMetricRow[] = [
    { name: 'extraction_confidence', value: result.overallConfidence, dims: { campId, siteHost } },
    { name: 'extraction_duration_ms', value: durationMs, dims: { campId, siteHost } },
    { name: 'changes_found', value: changesFound, dims: { campId } },
    { name: 'site_fetch_success', value: result.error ? 0 : 1, dims: { siteHost } },
    { name: 'tokens_used', value: result.tokensUsed, dims: { campId } },
    { name: 'provider_calls', value: result.providerCalls, dims: { campId } },
  ];

  // Per-field confidence
  for (const [field, conf] of Object.entries(result.confidence)) {
    metrics.push({ name: 'field_confidence', value: conf, dims: { campId, field, siteHost } });
  }

  return metrics;
}

export async function recordExtractionMetrics(opts: {
  runId: string;
  campId: string;
  siteHost: string;
  result: LLMExtractionResult;
  changesFound: number;
  durationMs: number;
}): Promise<void> {
  const pool = getPool();
  const { runId } = opts;
  const metrics = buildExtractionMetricRows(opts);

  for (const m of metrics) {
    await pool.query(
      `INSERT INTO "CrawlMetric" ("crawlRunId", "metricName", "metricValue", dimensions)
       VALUES ($1, $2, $3, $4)`,
      [runId, m.name, m.value, JSON.stringify(m.dims)]
    );
  }
}

export async function recordReviewDecision(opts: {
  proposalId: string;
  runId: string | null;
  approvedFields: string[];
  rejectedFields: string[];
  proposedChanges?: ProposedChanges;
  reviewerNotes?: string | null;
  feedbackTags?: string[];
  extractionModel?: string;
  overallConfidence?: number;
  finalDecision?: boolean;
}): Promise<void> {
  const pool = getPool();
  const allFields = [
    ...opts.approvedFields.map(f => ({ field: f, approved: true })),
    ...opts.rejectedFields.map(f => ({ field: f, approved: false })),
  ];
  for (const { field, approved } of allFields) {
    await pool.query(
      `INSERT INTO "CrawlMetric" ("crawlRunId", "metricName", "metricValue", dimensions)
       VALUES ($1, $2, 1, $3)`,
      [
        opts.runId,
        approved ? 'field_approved' : 'field_rejected',
        JSON.stringify({ field, proposalId: opts.proposalId }),
      ]
    );
  }

  if (opts.finalDecision && opts.proposedChanges) {
    for (const field of opts.rejectedFields) {
      const diff = opts.proposedChanges[field];
      if (!diff) continue;

      await pool.query(
        `INSERT INTO "CrawlMetric" ("crawlRunId", "metricName", "metricValue", dimensions)
         VALUES ($1, 'field_rejection_learning_signal', 1, $2)`,
        [
          opts.runId,
          JSON.stringify(buildRejectedProposalLearningDimensions({
            proposalId: opts.proposalId,
            field,
            diff,
            reviewerNotes: opts.reviewerNotes,
            feedbackTags: opts.feedbackTags,
            extractionModel: opts.extractionModel,
            overallConfidence: opts.overallConfidence,
          })),
        ],
      );
    }
  }
}

// SKIP decision (survey 1.x adoption): NOT adopting Survey's
// buildSurveyLearningProjections here. That helper produces an in-memory
// LearningProjection[] audit trail from a SurveyInput; this field_rejection_learning_signal
// is a persisted SQL row in the shared CrawlMetric table, aggregated by
// getDashboardMetrics()'s GROUP BY/time-window queries — a different consumption
// shape with no shipped BI/dashboard equivalent. Forcing adoption would mean a
// dual write with no consumer, or rewriting the SQL aggregation layer (out of
// scope for a dependency bump). See docs/survey-1.x-migration.md.
export function buildRejectedProposalLearningDimensions(opts: {
  proposalId: string;
  field: string;
  diff: FieldDiff;
  reviewerNotes?: string | null;
  feedbackTags?: string[];
  extractionModel?: string;
  overallConfidence?: number;
}): Record<string, string> {
  return compactStringRecord({
    proposalId: opts.proposalId,
    field: opts.field,
    decisionEffect: campfitVocabulary.decisionEffects.keptCurrentValue,
    sourceUrl: opts.diff.sourceUrl,
    excerpt: opts.diff.excerpt,
    proposedValue: summarizeMetricValue(opts.diff.new),
    currentValue: summarizeMetricValue(opts.diff.old),
    confidence: opts.diff.confidence === undefined ? undefined : String(opts.diff.confidence),
    mode: opts.diff.mode,
    reviewerNotes: opts.reviewerNotes ?? undefined,
    feedbackTags: opts.feedbackTags?.join(','),
    extractionModel: opts.extractionModel,
    overallConfidence: opts.overallConfidence === undefined ? undefined : String(opts.overallConfidence),
  });
}

function compactStringRecord(input: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(input).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== ''),
  );
}

function summarizeMetricValue(value: unknown): string {
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  if (raw === undefined) return 'undefined';
  return raw.length > 500 ? `${raw.slice(0, 497)}...` : raw;
}

export async function getDashboardMetrics(): Promise<{
  approvalRate: number|null;
  avgConfidence: number|null;
  siteFailureRates: { host: string; failureRate: number; total: number }[];
  fieldRejectionRates: { field: string; rejectionRate: number; total: number }[];
}> {
  const pool = getPool();

  const [approvalResult, confidenceResult, siteResult, fieldResult] = await Promise.all([
    pool.query(`
      SELECT
        SUM(CASE WHEN "metricName" = 'field_approved' THEN "metricValue" ELSE 0 END) AS approved,
        SUM(CASE WHEN "metricName" = 'field_rejected' THEN "metricValue" ELSE 0 END) AS rejected
      FROM "CrawlMetric"
      WHERE "metricName" IN ('field_approved', 'field_rejected')
        AND "recordedAt" > now() - interval '30 days'
    `),
    pool.query(`
      SELECT AVG("metricValue") AS avg
      FROM "CrawlMetric"
      WHERE "metricName" = 'extraction_confidence'
        AND "recordedAt" > now() - interval '30 days'
    `),
    pool.query(`
      SELECT
        dimensions->>'siteHost' AS host,
        COUNT(*) AS total,
        SUM(CASE WHEN "metricValue" = 0 THEN 1 ELSE 0 END) AS failures
      FROM "CrawlMetric"
      WHERE "metricName" = 'site_fetch_success'
        AND "recordedAt" > now() - interval '30 days'
        AND dimensions->>'siteHost' IS NOT NULL
      GROUP BY host
      ORDER BY failures DESC
      LIMIT 10
    `),
    pool.query(`
      SELECT
        dimensions->>'field' AS field,
        COUNT(*) AS total,
        SUM(CASE WHEN "metricName" = 'field_rejected' THEN 1 ELSE 0 END) AS rejections
      FROM "CrawlMetric"
      WHERE "metricName" IN ('field_approved', 'field_rejected')
        AND "recordedAt" > now() - interval '30 days'
        AND dimensions->>'field' IS NOT NULL
      GROUP BY field
      ORDER BY rejections DESC
      LIMIT 10
    `),
  ]);

  const { approved = 0, rejected = 0 } = approvalResult.rows[0] ?? {};
  const total = Number(approved) + Number(rejected);

  return {
    approvalRate: total > 0 ? Math.round((Number(approved) / total) * 100) / 100 : null,
    avgConfidence: confidenceResult.rows[0]?.avg == null ? null : Math.round(Number(confidenceResult.rows[0].avg) * 100) / 100,
    siteFailureRates: siteResult.rows.map(r => ({
      host: r.host,
      total: Number(r.total),
      failureRate: Math.round((Number(r.failures) / Number(r.total)) * 100) / 100,
    })),
    fieldRejectionRates: fieldResult.rows.map(r => ({
      field: r.field,
      total: Number(r.total),
      rejectionRate: Math.round((Number(r.rejections) / Number(r.total)) * 100) / 100,
    })),
  };
}

/** Snapshot of retained actions. Never return identities or filter values. */
export async function getParentActivity() {
  const { rows: [activity] } = await getPool().query<{
    feedbackParents: number; feedbackCamps: number;
    planners: number; subscribers: number; delivered: number; unconfirmed: number;
    requests: number; plans: number; savers: number; recent: number; followers: number; follows: number; watches: number; links: number; referrals: number; qualified: number;
  }>(`
    SELECT ((SELECT count(*) FROM "PrivateRequest" WHERE "createdAt" >= now() - interval '30 days')
        + (SELECT count(*) FROM "ListingAccess" WHERE closed IS NULL AND approved IS NULL AND requested>now()-interval '30 days'))::int requests,
      (SELECT count(*) FROM "FamilyPlan" WHERE partner IS NOT NULL AND "guestCode" IS NULL)::int plans,
      (SELECT count(DISTINCT save."userId")::int FROM "SavedSession" ss JOIN "SavedCamp" save ON save.id=ss.save) planners,
      (SELECT count(DISTINCT "userId")::int FROM "ParentFeedback" WHERE "updatedAt" >= now()-interval '30 days') AS "feedbackParents",
      (SELECT count(DISTINCT "campId")::int FROM "ParentFeedback" WHERE "updatedAt" >= now()-interval '30 days') AS "feedbackCamps",
      (SELECT count(*)::int FROM "WeeklyDigest") subscribers,
      (SELECT count(*)::int FROM "WeeklyDigest" WHERE accepted >= now()-interval '7 days') delivered,
      (SELECT count(*)::int FROM "WeeklyDigest" WHERE accepted IS NULL AND attempt >= now()-interval '7 days') unconfirmed,
      count(DISTINCT sc."userId")::int savers,
      count(*) FILTER (WHERE sc."savedAt" >= (now() AT TIME ZONE 'UTC') - interval '30 days')::int recent,
      (SELECT count(DISTINCT "userId")::int FROM "DirectoryFollow") followers,
      (SELECT count(*)::int FROM "DirectoryFollow" WHERE NOT (filters ? 'campId')) follows,
      (SELECT count(*)::int FROM "DirectoryFollow" WHERE filters ? 'campId') watches,
      (SELECT count(*)::int FROM "ParentInvite") links,
      (SELECT count(*)::int FROM "ParentReferral") referrals,
      (SELECT count(*)::int FROM "ParentReferral" WHERE "qualifiedAt" IS NOT NULL) qualified
    FROM "SavedCamp" sc JOIN "Camp" c ON sc."campId"=c.id WHERE ${PUBLIC_CAMP_SQL}
  `);
  return activity;
}

export async function publicActivity(days: 1 | 7 | 30 = 30) {
  const { rows } = await getPool().query<{ event: string; total: number }>(`
    SELECT event,sum(total)::int AS total FROM "PublicActivity"
    WHERE day BETWEEN (now() AT TIME ZONE 'America/Denver')::date - $1::int AND (now() AT TIME ZONE 'America/Denver')::date
    GROUP BY event`, [days - 1]);
  return Object.fromEntries(rows.map(row => [row.event,row.total]));
}

/** Current public listings and retained saves grouped by camp location.
 * No search location, family profile or user identifier leaves this query. */
export async function listingGeography() {
  const { rows } = await getPool().query<{ area: string; city: string; state: string | null; camps: number; saves: number }>(`
    WITH saved AS (SELECT "campId", count(*) AS n FROM "SavedCamp" GROUP BY 1)
    SELECT c."communitySlug" AS area, coalesce(nullif(trim(c.city),''),'City unavailable') AS city,
      nullif(upper(trim(c.state)), '') AS state, count(*)::int AS camps, coalesce(sum(s.n),0)::int AS saves
    FROM "Camp" c LEFT JOIN saved s ON s."campId"=c.id
    WHERE ${PUBLIC_CAMP_SQL}
    GROUP BY 1,2,3`);
  return rows;
}
