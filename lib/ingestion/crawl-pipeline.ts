import { publisherRulesProblem } from './publisher-rules';
import { sourcePaused } from '@/lib/security/source-holds';
import { providerCooldown, sourceWorkers } from '@kontourai/directory';
/**
 * crawl-pipeline.ts — THE ONE orchestration seam (campfit#85, WS11 Slice 4).
 *
 * `runCrawlPipeline` is the single exported entry point every crawl trigger
 * funnels through: the five admin re-crawl routes (`camps/[campId]/crawl`,
 * `providers/[providerId]/crawl`, `crawl/start`, `crawl/onboard-url`,
 * `assistant`'s `trigger_camp_crawl`/`trigger_provider_crawl`), the CLI
 * scripts (`scripts/run-crawl.ts`, `scripts/harvest-aggregator.ts`), and — as
 * of Wave 3 below — the source-sweep ingestion path (`scripts/scrape.ts`,
 * `app/api/admin/scrape/route.ts`'s scheduled sweep). Whichever strategy a
 * caller selects, the run-record bookkeeping (CrawlRun creation, live
 * progress/campLog/errorLog writes, final status derivation) goes through
 * ONE shared tracker (`lib/ingestion/crawl-run-tracker.ts`'s `startRun`) —
 * see that module's file doc for the tracker's own contract.
 *
 * Two strategies, one seam:
 *  - **camp strategy** (`CrawlOptions.campIds`/`providerIds`, the original
 *    path): re-crawls known `Camp` rows one at a time, per-domain grouped for
 *    politeness, via `traverse-recrawl-adapter.ts`'s per-camp adapter.
 *  - **sources strategy** (`CrawlOptions.sources`, additive — Wave 3): sweeps
 *    a list of `IngestionSourceConfig` entries (`lib/ingestion/sources.ts`)
 *    via `traverse-pipeline.ts`'s per-source path, anchoring each routed item
 *    to a `Camp` row (mirroring `scripts/scrape.ts`'s prior `ensureAnchorCamp`
 *    convention) and recording its outcome through the SAME tracker the camp
 *    strategy uses — so a source-sweep run gets identical live progress
 *    increments, campLog shape, and FAILED/COMPLETED status derivation, and
 *    never writes the unjoinable `campId: ""` errorLog placeholder the
 *    pre-convergence ad hoc `scrape.ts`/`route.ts` bookkeeping did. The two
 *    strategies are mutually exclusive on one call (fails loudly if both
 *    `sources` and `campIds`/`providerIds` are set) — this is what #92
 *    (scheduled crawls) is expected to call with its own stale/never-crawled
 *    selection layered on top of `campIds`/`providerIds`/`limit`, or with a
 *    curated `sources` batch; #92 does not need a new seam, just this one.
 */
import { CRAWLABLE_SQL, DUE_SQL, PENDING_SQL, REGISTRATION_ENDED_SQL, STALE_REVIEW_SQL } from '@/lib/admin/crawl-queue';
import { getPool } from '@/lib/db';
import type { ExtractionProvider } from '@kontourai/traverse';
import type { FetchSourceOptions, SnapshotStore } from '@kontourai/traverse/fetch';
import { OUT_OF_ANSWER_TIME, runTraverseRecrawlForCamp } from './traverse-recrawl-adapter';
import { runLookoutRecrawlForCamp } from './lookout-check-adapter';
import { canCheckProviderPage, checkProviderPage } from './provider-drift';
import type { TraverseRecrawlResult } from './traverse-recrawl-adapter';
import { budgetHistory } from '@/lib/admin/budget-history';
import { largestLimit, partsFor, readInPartsTimeMs, readTimeMs, responseLimit, smallerPartSize, type Attempt, type Sample } from './response-budget';
import { usage } from './meter-extraction';
import { resolveExtractionProvider } from './resolve-extraction-provider';
import { crawlStore, crawlModel, crawlSettings } from './crawl-setup';
import { summarizeCoverage } from './extraction-completeness';
import { startRun } from './crawl-run-tracker';
import { looksLikeArtifactName } from './content-guards';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';
import { createProposal, type ReviewVersion } from '@/lib/admin/review-repository';
import { asCrawlSchemaError, CrawlSchemaOutdatedError, recordUnstartedCrawlFailure } from '@/lib/admin/crawl-repository';
import { recordCrawlAttempt, recordProgramDateMatch, recordRecrawlFreshness } from './recrawl-freshness';
import { confirmSeenRegistration } from '@/lib/admin/registration-confirm';
import { pageReach, type PageReach } from './page-reach';
import { syncHolidaySessions } from '../admin/holiday-sync';
import { recordExtractionMetrics } from '@/lib/admin/metrics-repository';
import { buildDiscoveryFieldSources, discoverCampsFromUrl } from './llm-discovery';
import { runLookoutListingDiscovery } from './lookout-discovery';
import { createDiscoveryPlaceholderRepository, insertDiscoveryDraft } from './lookout-discovery-repository';

// Process-boundary flag: captured once on module initialization. Default OFF
// until the owner accepts the complete DB-backed parity corpus.
export const LOOKOUT_RECRAWL_ENABLED = process.env.LOOKOUT_RECRAWL === '1';
import type { CrawlProgressEvent, CrawlRun, LLMExtractionResult } from '@/lib/admin/types';
import { summerYear, type Camp, type RegistrationStatus } from '@/lib/types';
import { runTraversePipelineForSource } from './traverse-pipeline';
import type { TraverseProposalSink, TraversePipelineDeps, TraversePipelineSourceResult } from './traverse-pipeline';
import type { IngestionSourceConfig } from './sources';
import { slugify } from './slug';

/** Production review-sink gate shared by ordinary changes and Lookout's
 * unchanged-first-enablement DB-current projection. */
export async function deliverRecrawlReview(
  result: TraverseRecrawlResult,
  sink: () => Promise<string>,
): Promise<string | null> {
  if (!result.ok || Object.keys(result.proposedChanges).length === 0) return null;
  return sink();
}

/** Narrow, injectable seam for proving the process-boundary cutover flag
 * selects exactly one production recrawl coordinator. */
export async function dispatchKnownCampRecrawl(
  options: Parameters<typeof runTraverseRecrawlForCamp>[0],
  deps: {
    legacy?: typeof runTraverseRecrawlForCamp;
    lookout?: typeof runLookoutRecrawlForCamp;
    enabled?: boolean;
  } = {},
): Promise<TraverseRecrawlResult> {
  const legacy = deps.legacy ?? runTraverseRecrawlForCamp;
  const lookout = deps.lookout ?? runLookoutRecrawlForCamp;
  // Lookout watches one address per listing. A listing read from several
  // pages (source-pages.ts) keeps the coordinator that reads them together.
  return (deps.enabled ?? LOOKOUT_RECRAWL_ENABLED) && !options.morePages?.length ? lookout(options) : legacy(options);
}

import { reviewEvidence } from '@/lib/admin/review-evidence';
import { dateProgram, programReader } from './date-programs';
import { specialReader, supportedFacts } from './fact-scope';
import { createGuardedTraverseFetchOptions } from '@/lib/security/egress-url-policy';
import { checkProgram, type DateCaptures } from './program-date-check';
import { matchCampProvider } from './discovery/match-camp-provider';

// ── Source-sweep sink helpers (campfit#85 Wave 3 additive strategy) ────────
//
// A rejected item cannot become a draft or update an existing listing.
// Keep reasons separate without copying extracted names into the error log.
async function ensureAnchorCamp(
  pool: import('pg').Pool,
  itemName: string,
  sourceUrl: string
): Promise<{ id: string } | { issue: string }> {
  const slug = slugify(itemName);
  if (!slug || /^untitled item [0-9]+$/i.test(itemName.trim())) return { issue: 'Missing program name.' };
  if (looksLikeArtifactName(itemName)) return { issue: 'Not a program heading.' };

  const existing = await pool.query<{ id: string; sameSource: boolean }>(
    `SELECT c.id, (${ACTIVE_CAMP_SQL} AND (c."websiteUrl" = $2 OR c."sourceUrl" = $2)) AS "sameSource"
     FROM "Camp" c WHERE c.slug = $1`, [slug, sourceUrl]);
  if (existing.rows.length) return existing.rows[0].sameSource
    ? { id: existing.rows[0].id } : { issue: 'Listing inactive or source differs.' };

  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO "Camp" ("directoryStatus",
       id, slug, name, description, notes, "campType", category, "websiteUrl",
       "interestingDetails", city, neighborhood, address, "lunchIncluded",
       "registrationStatus", "sourceType", "sourceUrl", "dataConfidence", "lastVerifiedAt"
     ) VALUES ('DRAFT',
       gen_random_uuid()::text, $1, $2, '', NULL, 'SUMMER_DAY'::"CampType",
       'OTHER'::"CampCategory", $3, NULL, '', '', '', false,
       'UNKNOWN'::"RegistrationStatus", 'SCRAPER'::"SourceType", $3,
       'PLACEHOLDER'::"DataConfidence", NULL
     )
     RETURNING id`,
    [slug, itemName, sourceUrl]
  );
  return { id: inserted.rows[0].id };
}

/**
 * Well-defined, non-blank identifier used for a source-sweep run-record entry
 * recorded BEFORE any campId could be resolved — a whole-source fetch/
 * extraction failure (no item was ever grouped to anchor a camp for), a
 * source page that grouped zero items, or a provider-init failure. Replaces
 * the pre-convergence `campId: ""` placeholder (`scripts/scrape.ts`/
 * `app/api/admin/scrape/route.ts`'s prior inline `errorLog` mapping) — never
 * blank, always traceable back to the source key that produced it.
 *
 * campfit#85 Wave 5 decision (recorded here, not just in the deliver
 * artifact): this identifier is INTENTIONALLY never made joinable to a real
 * `Camp` row — manufacturing a placeholder `Camp` for a source that failed
 * before any item existed would violate `scripts/scrape.ts`'s pre-existing
 * "don't create camps you're not going to route items to" discipline (the
 * plan's option (a)). Instead this is option (b): `getUncrawlableCamps`
 * (`lib/admin/crawl-failure-repository.ts`) keeps its existing `JOIN "Camp"`
 * unchanged (a `source:<sourceKey>` value simply never matches any Camp row,
 * by design) and a SEPARATE, explicitly-labeled query —
 * `getUnassignedSourceFailures`, same file — surfaces exactly this family of
 * errorLog entries instead, so a source-sweep failure is documented and
 * queryable, never silently dropped the way the pre-convergence `campId: ""`
 * placeholder made it (verified by
 * `tests/integration/crawl-orchestrator-run-records.test.ts`).
 */
function sourceFailureCampId(sourceKey: string): string {
  return `source:${sourceKey}`;
}

// ── Traverse extraction shape adapters (Wave 2 rewire) ─────────────────────────
//
// `runTraverseRecrawlForCamp` (traverse-recrawl-adapter.ts) already runs
// `computeDiff` internally and hands back `ProposedChanges` directly — see
// that module's `TraverseRecrawlResult` doc for the shape-adapter contract
// this consumes (skip the old inline `computeDiff`/`JSON.parse` steps; use
// `result.proposedChanges`/`result.rawExtraction` as-is).

/**
 * `recordExtractionMetrics` (lib/admin/metrics-repository.ts) is typed to the
 * legacy `LLMExtractionResult` shape — kept as-is per plan scope (the metrics
 * table/dashboard is unchanged). This adapts one `TraverseRecrawlResult` into
 * just enough of that shape for the metrics it actually reads
 * (`confidence`, `overallConfidence`, `error`, `tokensUsed`, `providerCalls`)
 * — `extracted`/`excerpts`/`rawResponse`/`extractedAt` are not read by
 * `recordExtractionMetrics` and are filled with inert placeholders.
 * `tokensUsed`/`providerCalls` are traverse 0.8.0's
 * `totalTokensUsed`/`providerCalls` (already summed/counted across every
 * chunk's provider call by `runTraverseRecrawlForCamp` — see
 * `TraverseRecrawlResult`'s doc), passed straight through, never re-derived
 * here. `warnings` is likewise passed straight through (non-empty only) so a
 * cost-guard ceiling stop is no longer silently dropped on this shape
 * (campfit#71 code review) — no consumer of `LLMExtractionResult` reads it
 * today, but it now rides along wherever this result is persisted/read
 * instead of being discarded at this adapter boundary. Exported (not just
 * used internally) so `scripts/test-traverse-cost-guards.ts` can assert this
 * shim's shape directly, network-free.
 */
export function toLegacyMetricsResult(result: TraverseRecrawlResult): LLMExtractionResult {
  const confidence: Record<string, number> = {};
  for (const [field, diff] of Object.entries(result.proposedChanges)) {
    if (diff.confidence !== undefined) confidence[field] = diff.confidence;
  }
  return {
    extracted: {},
    confidence,
    excerpts: {},
    overallConfidence: result.overallConfidence,
    rawResponse: '',
    model: result.model,
    tokensUsed: result.tokensUsed ?? 0,
    providerCalls: result.providerCalls,
    extractedAt: new Date().toISOString(),
    ...(result.error ? { error: result.error } : {}),
    ...(result.warnings.length > 0 ? { warnings: result.warnings } : {}),
  };
}

/**
 * Provider/model-choice decision (traverse-recrawl-cutover plan, AC8; Task
 * 1.4's `models/route.ts`/`crawl-modal.tsx` rewrite already scopes the admin
 * model picker to datum-registered models). `CrawlOptions.model` — the
 * per-run override `crawl-modal.tsx`/the five routes post — is NOT expressible
 * against `resolveExtractionProvider()` as written (it resolves a single
 * process-level provider from `TRAVERSE_ROLE`/datum config, with no per-call
 * ref parameter). Rather than silently dropping the override, this is
 * recorded in the run's `campLog` (see `withModelOverrideNote` below) and
 * logged once here for operators. Discovery uses the same resolved traverse
 * provider, so the retired per-call discovery model override is not revived.
 */
function warnModelOverrideIgnored(model: string | undefined): void {
  if (!model) return;
  console.warn(
    `[crawl] model override '${model}' requested but traverse-backed extraction and discovery resolve their provider from datum (.datum/config.json via resolve-extraction-provider.ts), not a per-run override — the override is NOT applied. Recorded on each camp's crawl-log entry.`
  );
}

/** Appends a note to a camp-log-display model string when a per-run override was requested but couldn't be honored (see `warnModelOverrideIgnored`). Only decorates the human-readable `campLog` display field — `extractionModel` written to `CampChangeProposal` stays the real, undecorated model id. */
function withModelOverrideNote(model: string, requestedOverride: string | undefined): string {
  if (!requestedOverride) return model;
  return `${model} [requested override "${requestedOverride}" not applied — traverse extraction resolves its provider via datum, not a per-run override]`;
}

// ─────────────────────────────────────────────────────────────────────────────

/** A listing is not started with less than this left of a run's time: a read needs it to fetch, ask and save. */
const TIME_TO_START_MS = 45_000;
/** Another pass over a page is not started with less than this left. */
const TIME_TO_RETRY_MS = 120_000;
/** What a listing the run did not reach is logged with. */
export const OUT_OF_TIME = 'not-attempted: this crawl ran out of time before reading this listing. Crawl it again.';

export interface CrawlOptions {
  /**
   * When the run must be done, as epoch milliseconds. The website's routes
   * are stopped at their time limit wherever they are, which left a run
   * "running" for good and its last listings unexplained. With this set, no
   * new listing or further pass is started without time to finish, a read's
   * own deadline is cut to fit, and each listing not reached is logged.
   */
  finishBy?: number;
  triggeredBy: string;
  trigger?: 'MANUAL' | 'SCHEDULED';
  campIds?: string[];
  dueOnly?: boolean;
  staleReviewsOnly?: boolean;
  staleReviewUrls?: ReadonlyMap<string, string>;
  replaceReview?: ReviewVersion;
  /** Limit retries to the saved URLs shown in the failure queue, with no open reviews. */
  retryUrls?: ReadonlyMap<string, string>;
  retryExtraction?: boolean;
  /** Explicit match retries only. One snapshot per page per job. */
  dateChecks?: { ids: ReadonlySet<string>; captures: DateCaptures; stageAdditions?: boolean };
  pageCache?: Map<string, import('./traverse-pipeline').TraverseCampFetchResult>;
  /**
   * Scheduled early rechecks: ask only for these facts on the URL the plan
   * evaluated. A listing whose URL has since changed is left for its own
   * ordinary read. See lib/admin/fact-rechecks.ts.
   */
  factRechecks?: ReadonlyMap<string, { url: string; facts: readonly string[] }>;
  providerIds?: string[];  // crawl all camps for these providers
  providerDiscoveryRoots?: Record<string, string>;
  limit?: number;
  model?: string;
  concurrency?: number;  // max simultaneous domains being crawled (default 3)
  discover?: boolean;    // run discovery pre-pass on listing pages
  onProgress?: (event: CrawlProgressEvent) => void | Promise<void>;
  /**
   * Additive source-sweep strategy (campfit#85 Wave 3) — mutually exclusive
   * with `campIds`/`providerIds` on one call (fails loudly if both are set,
   * per standing directive 1: no silent "one wins" fallback). When set,
   * `runCrawlPipeline` sweeps every configured `IngestionSourceConfig`
   * (`lib/ingestion/sources.ts`) through `traverse-pipeline.ts`'s per-source
   * path instead of re-crawling known camps, routing each extracted item to
   * an anchor `Camp` row through the SAME tracker the camp strategy uses.
   * This is the seam `scripts/scrape.ts`/`app/api/admin/scrape/route.ts` are
   * converged onto in Wave 4 — see the file doc above.
   */
  sources?: IngestionSourceConfig[];
  /**
   * Camp strategy: always extract, even when the page text matches the last
   * complete extraction. For a recrawl a person asked for.
   */
  forceExtract?: boolean;

  /**
   * Per-source current-value resolver, forwarded as-is to
   * `traverse-pipeline.ts`'s `TraversePipelineDeps.currentByItemNames` for
   * the sources strategy's scalar populate-vs-update diffing (mirrors
   * `scripts/scrape.ts`'s prior `lookupCurrentBySlug` wiring). Ignored by the
   * camp strategy.
   */
  currentByItemNames?: TraversePipelineDeps['currentByItemNames'];
  /**
   * Optional per-source raw-result observer for the `sources` strategy
   * (campfit#85 Wave 4) — invoked once per source immediately after
   * `traverse-pipeline.ts`'s `runTraversePipelineForSource` resolves (before
   * this function evaluates that result for the shared tracker). Exists so a
   * caller that needs the full `TraversePipelineSourceResult` shape (e.g.
   * `scripts/scrape.ts`'s pre-existing per-source ingestion report —
   * `toIngestionReportEntry`/`summarizeReport`/`printReport` in
   * `lib/ingestion/ingestion-runner.ts` — or `app/api/admin/scrape/route.ts`'s
   * response body) can still build one without `runCrawlPipeline` itself
   * returning the raw array (its return type stays `Promise<CrawlRun>` for
   * both strategies — see the file doc's "one seam" framing). Ignored by the
   * camp strategy. Setup failures abort before any source is attempted.
   */
  onSourceResult?: (result: TraversePipelineSourceResult) => void | Promise<void>;
  /** Optional fetch dependencies for both strategies. The Actions scripts
   * provide a renderer. Web routes omit it and fail closed when required. */
  fetchOptions?: FetchSourceOptions;
  /**
   * On a single plain provider page, skip a 304 only against a capture
   * that was processed successfully. Rendered and linked pages still run.
   * The known-camp path uses its own observation history.
   */
  driftGate?: boolean;
}

export async function runCrawlPipeline(options: CrawlOptions): Promise<CrawlRun> {
  if (options.sources?.length) {
    if (options.campIds?.length || options.providerIds?.length) {
      throw new Error(
        '[crawl] CrawlOptions.sources is mutually exclusive with campIds/providerIds on one runCrawlPipeline call — pass exactly one crawl strategy.'
      );
    }
    const active = options.sources.filter(source => !sourcePaused(source.url));
    if (!active.length) throw new Error('Selected sources are paused.');
    return runSourceSweepStrategy(active, options);
  }

  const pool = getPool();

  // Resolve campIds from providerIds if provided
  let resolvedCampIds = options.campIds;
  if (resolvedCampIds === undefined && options.providerIds !== undefined) {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM "Camp" WHERE "providerId" = ANY($1) AND "archivedAt" IS NULL AND "websiteUrl" IS NOT NULL AND "websiteUrl" != ''`,
      [options.providerIds]
    );
    resolvedCampIds = rows.map(r => r.id);
  }

  // Keep explicit camp order so a deadline spends the budget on the requested priorities first.
  // Fetch camps and all current relations in one set-based query. Correlated
  // aggregates preserve the stored ids for persistence while normalizing the
  // domain values consumed by the recrawl diff.
  // LEFT JOINs Provider so each camp carries its provider's `requiresRender`
  // flag (migration 019, campfit#53 spa-ingestion) — threaded into
  // `runTraverseRecrawlForCamp`'s `TraverseRecrawlOptions.requiresRender`
  // below (AC6). COALESCE to `false` for a camp with no linked provider
  // (never requires render) — mirrors this query's own `fieldSources`
  // COALESCE idiom.
  const campsResult = await pool.query<KnownCampRow>(
    resolvedCampIds !== undefined
      ? `SELECT c.id, c.name, c.slug, c."websiteUrl", c."communitySlug", c.neighborhood, c.city, c.description,
               c."campType", c.category, c."campTypes", c."categories", c.state, c.zip,
               ${SEASON_REGISTRATION_SQL}, c."lunchIncluded",
               c.address, c."applicationUrl", c."contactEmail", c."contactPhone", c."socialLinks",
               c."interestingDetails", c."paymentTerms", c."providerId", c."organizationName", c."programHeading",
               COALESCE((SELECT json_agg(jsonb_build_object(
                 'id', ag.id, 'label', ag.label, 'minAge', ag."minAge", 'maxAge', ag."maxAge",
                 'minGrade', ag."minGrade", 'maxGrade', ag."maxGrade"
               ) ORDER BY ag."minAge" ASC NULLS LAST, ag.label ASC, ag.id ASC)
                 FROM "CampAgeGroup" ag WHERE ag."campId" = c.id), '[]') AS "ageGroups",
               COALESCE((SELECT json_agg(jsonb_build_object(
                 'id', s.id, 'label', s.label, 'startDate', s."startDate"::text, 'endDate', s."endDate"::text,
                 'startTime', s."startTime", 'endTime', s."endTime", 'earlyDropOff', s."earlyDropOff", 'latePickup', s."latePickup"
               ) || jsonb_strip_nulls(jsonb_build_object('minGrade', s."minGrade", 'maxGrade', s."maxGrade", 'minAge', s."minAge", 'maxAge', s."maxAge"))
                 ORDER BY s."startDate" ASC NULLS LAST, s.label ASC, s.id ASC)
                 FROM "CampSchedule" s WHERE s."campId" = c.id AND s."archivedAt" IS NULL), '[]') AS "schedules",
               COALESCE((SELECT json_agg(jsonb_build_object(
                 'id', pr.id, 'label', pr.label, 'amount', pr.amount::float, 'unit', pr.unit,
                 'durationWeeks', pr."durationWeeks", 'ageQualifier', pr."ageQualifier", 'discountNotes', pr."discountNotes",
                 'scheduleId', pr."scheduleId"
               ) ORDER BY pr.amount ASC NULLS LAST, pr.label ASC, pr.id ASC)
                 FROM "CampPricing" pr WHERE pr."campId" = c.id), '[]') AS "pricing",
               COALESCE(c."fieldSources", '{}') AS "fieldSources",
               c."reviewKept",
               ${SHARED_PAGE_SQL} AS "sharedPage",
               ${FURTHER_PAGES_SQL} AS "furtherPages",
               c."lastExtractedContentDigest",
               (SELECT cp.status FROM "CampChangeProposal" cp WHERE cp."campId" = c.id ORDER BY cp."createdAt" DESC, cp.id DESC LIMIT 1) AS "latestProposalStatus",
               (SELECT c."lastCrawledAt" IS NULL OR COALESCE(cp."reviewedAt", cp."createdAt") > c."lastCrawledAt"
                  FROM "CampChangeProposal" cp WHERE cp."campId" = c.id ORDER BY cp."createdAt" DESC, cp.id DESC LIMIT 1) AS "latestProposalDecidedSinceCrawl",
               EXISTS (SELECT 1 FROM "CampChangeLog" cl WHERE cl."campId" = c.id AND c."lastCrawledAt" IS NOT NULL AND cl."changedAt" > c."lastCrawledAt") AS "changedSinceCrawl",
               ${UNDER_READ_SQL} AS "underRead",
               COALESCE(p."requiresRender", false) AS "requiresRender"
         FROM "Camp" c
         LEFT JOIN "Provider" p ON p.id = c."providerId"
         WHERE c.id = ANY($1) AND ${CRAWLABLE_SQL}${options.dueOnly ? ` AND ${DUE_SQL}` : ''}
           ${options.retryUrls || options.retryExtraction ? ` AND NOT ${PENDING_SQL}` : ''}
           ${options.retryExtraction ? ` AND c."lastCrawlAttemptAt" > COALESCE(c."lastCrawledAt", '-infinity')` : ''}
           ${options.staleReviewsOnly ? ` AND ${STALE_REVIEW_SQL}` : ''}
         ORDER BY array_position($1::text[], c.id)`
      : `SELECT c.id, c.name, c.slug, c."websiteUrl", c."communitySlug", c.neighborhood, c.city, c.description,
               c."campType", c.category, c."campTypes", c."categories", c.state, c.zip,
               ${SEASON_REGISTRATION_SQL}, c."lunchIncluded",
               c.address, c."applicationUrl", c."contactEmail", c."contactPhone", c."socialLinks",
               c."interestingDetails", c."paymentTerms", c."providerId", c."organizationName", c."programHeading",
               COALESCE((SELECT json_agg(jsonb_build_object(
                 'id', ag.id, 'label', ag.label, 'minAge', ag."minAge", 'maxAge', ag."maxAge",
                 'minGrade', ag."minGrade", 'maxGrade', ag."maxGrade"
               ) ORDER BY ag."minAge" ASC NULLS LAST, ag.label ASC, ag.id ASC)
                 FROM "CampAgeGroup" ag WHERE ag."campId" = c.id), '[]') AS "ageGroups",
               COALESCE((SELECT json_agg(jsonb_build_object(
                 'id', s.id, 'label', s.label, 'startDate', s."startDate"::text, 'endDate', s."endDate"::text,
                 'startTime', s."startTime", 'endTime', s."endTime", 'earlyDropOff', s."earlyDropOff", 'latePickup', s."latePickup"
               ) || jsonb_strip_nulls(jsonb_build_object('minGrade', s."minGrade", 'maxGrade', s."maxGrade", 'minAge', s."minAge", 'maxAge', s."maxAge"))
                 ORDER BY s."startDate" ASC NULLS LAST, s.label ASC, s.id ASC)
                 FROM "CampSchedule" s WHERE s."campId" = c.id AND s."archivedAt" IS NULL), '[]') AS "schedules",
               COALESCE((SELECT json_agg(jsonb_build_object(
                 'id', pr.id, 'label', pr.label, 'amount', pr.amount::float, 'unit', pr.unit,
                 'durationWeeks', pr."durationWeeks", 'ageQualifier', pr."ageQualifier", 'discountNotes', pr."discountNotes",
                 'scheduleId', pr."scheduleId"
               ) ORDER BY pr.amount ASC NULLS LAST, pr.label ASC, pr.id ASC)
                 FROM "CampPricing" pr WHERE pr."campId" = c.id), '[]') AS "pricing",
               COALESCE(c."fieldSources", '{}') AS "fieldSources",
               c."reviewKept",
               ${SHARED_PAGE_SQL} AS "sharedPage",
               ${FURTHER_PAGES_SQL} AS "furtherPages",
               c."lastExtractedContentDigest",
               (SELECT cp.status FROM "CampChangeProposal" cp WHERE cp."campId" = c.id ORDER BY cp."createdAt" DESC, cp.id DESC LIMIT 1) AS "latestProposalStatus",
               (SELECT c."lastCrawledAt" IS NULL OR COALESCE(cp."reviewedAt", cp."createdAt") > c."lastCrawledAt"
                  FROM "CampChangeProposal" cp WHERE cp."campId" = c.id ORDER BY cp."createdAt" DESC, cp.id DESC LIMIT 1) AS "latestProposalDecidedSinceCrawl",
               EXISTS (SELECT 1 FROM "CampChangeLog" cl WHERE cl."campId" = c.id AND c."lastCrawledAt" IS NOT NULL AND cl."changedAt" > c."lastCrawledAt") AS "changedSinceCrawl",
               ${UNDER_READ_SQL} AS "underRead",
               COALESCE(p."requiresRender", false) AS "requiresRender"
         FROM "Camp" c
         LEFT JOIN "Provider" p ON p.id = c."providerId"
         WHERE ${CRAWLABLE_SQL} ORDER BY c."lastCrawlAttemptAt" ASC NULLS FIRST${options.limit ? ` LIMIT ${options.limit}` : ''}`,
    resolvedCampIds !== undefined ? [resolvedCampIds] : []
  ).catch(async (err: unknown) => {
    const explained = asCrawlSchemaError(err);
    if (explained instanceof CrawlSchemaOutdatedError) {
      // No run exists yet. Leave a FAILED one so the cause is visible.
      await recordUnstartedCrawlFailure({
        triggeredBy: options.triggeredBy, trigger: options.trigger ?? 'MANUAL', campIds: resolvedCampIds, error: explained.message,
      });
      explained.recorded = true;
    }
    throw explained;
  });

  // A directory run can span communities. Never constrain another city's
  // extraction to the first camp's neighborhood list.
  const neighborhoods = new Map<string, string[]>();
  const neighborhoodsResult = await pool.query<{ communitySlug: string; name: string }>(
    `SELECT "communitySlug", name FROM "CommunityNeighborhood" WHERE "communitySlug" = ANY($1::text[]) ORDER BY name ASC`,
    [[...new Set(campsResult.rows.map(c => c.communitySlug ?? 'denver'))]]
  );
  for (const { communitySlug, name } of neighborhoodsResult.rows) {
    const names = neighborhoods.get(communitySlug) ?? [];
    names.push(name);
    neighborhoods.set(communitySlug, names);
  }

  const selectedUrls = options.staleReviewsOnly ? options.staleReviewUrls : options.retryUrls;
  const focus = options.factRechecks;
  const camps = (selectedUrls
    ? campsResult.rows.filter(camp => selectedUrls.get(camp.id) === camp.websiteUrl)
    : campsResult.rows).filter(camp => {
      if (sourcePaused(camp.websiteUrl)) return false;
      // Never bridge a changed source, and never broaden or substitute a
      // reviewed reader. Either way nothing is read now; the next plan
      // decides the listing's ordinary read.
      // Lookout reads the whole schema, so a recheck would become an extra
      // full read; under Lookout the listing keeps its ordinary cadence.
      const scope = focus?.get(camp.id);
      return !scope || (!LOOKOUT_RECRAWL_ENABLED && scope.url === camp.websiteUrl &&
        !specialReader({ websiteUrl: camp.websiteUrl, area: camp.communitySlug, slug: camp.slug, name: camp.name, heading: camp.programHeading }));
    });

  // A configuration failure belongs to the run. No page was requested,
  // so it must not replace a source issue or reset any listing's cooldown.
  const setup = await prepareKnownCrawl(options, camps);
  // Create + track the crawl run record through the shared tracker (campfit#85
  // Wave 2 extraction — see crawl-run-tracker.ts's file doc for the seam this
  // is part of). `tracker.emit` is the resolved `options.onProgress` (or a
  // no-op), exposed for events (like `camp_processing` below) that aren't
  // tied to a persisted campLog entry.
  const tracker = await startRun({
    triggeredBy: options.triggeredBy,
    trigger: options.trigger,
    campIds: resolvedCampIds,
    totalCamps: camps.length,
    onProgress: options.onProgress,
  });
  // Anything below that throws past the per-camp isolation (a failed final
  // write, a rejected task) must still end the run: without this the row
  // stays RUNNING forever.
  try {
    return await runKnownCampStrategy(options, pool, tracker, camps, neighborhoods, setup);
  } catch (err) {
    await tracker.fail(err);
    throw err;
  }
}

// URL fragments are never sent to the server. A section link on a shared
// schedule still needs a positive program match. Keep location query parameters.
const SHARED_PAGE_SQL = `EXISTS (SELECT 1 FROM "Camp" other WHERE other.id <> c.id
  AND other."archivedAt" IS NULL
  AND (split_part(other."websiteUrl", '#', 1) = split_part(c."websiteUrl", '#', 1)
    OR split_part(c."websiteUrl", '#', 1) = ANY(other."morePages")))`;

// The camp's further pages in the order a person listed them (source-pages.ts),
// each with whether another listing reads the same page.
const FURTHER_PAGES_SQL = `COALESCE((SELECT json_agg(jsonb_build_object('url', more.page, 'shared', EXISTS (
    SELECT 1 FROM "Camp" other WHERE other.id <> c.id AND other."archivedAt" IS NULL
      AND (split_part(other."websiteUrl", '#', 1) = more.page OR more.page = ANY(other."morePages")))) ORDER BY more.place)
  FROM unnest(c."morePages") WITH ORDINALITY AS more(page, place)
  WHERE more.page <> split_part(c."websiteUrl", '#', 1)), '[]')`;

// A status saved for a season that is over is unknown for this one. Reading
// it as unknown lets a fresh read propose the current status for review.
const SEASON_REGISTRATION_SQL = `CASE WHEN ${REGISTRATION_ENDED_SQL} THEN 'UNKNOWN' ELSE c."registrationStatus" END AS "registrationStatus",
               CASE WHEN ${REGISTRATION_ENDED_SQL} THEN NULL ELSE c."registrationOpenDate" END AS "registrationOpenDate",
               CASE WHEN ${REGISTRATION_ENDED_SQL} THEN NULL ELSE c."registrationCloseDate" END AS "registrationCloseDate"`;
// Until the afternoon of 17 December 2026 a fact was dropped whenever the
// model quoted the page's words without its formatting. A listing still missing
// coming dates or a price may have lost them that way, so its page is read once
// more even if the text has not changed.
const UNDER_READ_SQL = `(c."lastCrawledAt" < timestamptz '2026-12-17 21:50:00+00' AND (
                 NOT EXISTS (SELECT 1 FROM "CampSchedule" s WHERE s."campId" = c.id AND s."archivedAt" IS NULL
                   AND COALESCE(s."endDate", s."startDate") >= (now() AT TIME ZONE 'America/Denver')::date)
                 OR NOT EXISTS (SELECT 1 FROM "CampPricing" pr WHERE pr."campId" = c.id)))`;
type KnownCampRow = Camp & { underRead?: boolean; sharedPage?: boolean; furtherPages?: { url: string; shared: boolean }[]; id: string; name: string; websiteUrl: string; communitySlug: string; fieldSources: Record<string, { approvedAt?: string }>; requiresRender: boolean; lastExtractedContentDigest?: string | null; latestProposalStatus?: string | null; latestProposalDecidedSinceCrawl?: boolean | null; changedSinceCrawl?: boolean };

/**
 * The fingerprint a crawl may skip extraction on, or null when it must
 * extract. Matching text is not enough: the last extraction's result must be
 * settled. It is not settled when
 *  - the caller forces extraction (a reviewer asked for a recrawl);
 *  - the camp's latest proposal was rejected or skipped since the last
 *    crawl: the page still says what was turned down, so it is read and
 *    proposed again (once; that crawl then becomes the last crawl);
 *  - the camp's data changed after the last crawl (an approval, a manual
 *    edit), so the stored values may now disagree with the same page.
 *  - the listing still lacks coming dates or a price and was last read
 *    while differently formatted quotes were being dropped (`underRead`).
 * A PENDING latest proposal keeps the skip: that proposal already carries
 * this page's reading, and extracting again would only stack a duplicate
 * beside it (or discard a reviewer's partial decisions).
 */
export function skipEligibleFingerprint(
  camp: Pick<KnownCampRow, 'lastExtractedContentDigest' | 'latestProposalStatus' | 'latestProposalDecidedSinceCrawl' | 'changedSinceCrawl' | 'underRead'>,
  forceExtract: boolean,
): string | null {
  if (forceExtract || !camp.lastExtractedContentDigest) return null;
  if ((camp.latestProposalStatus === 'REJECTED' || camp.latestProposalStatus === 'SKIPPED') && camp.latestProposalDecidedSinceCrawl) return null;
  if (camp.latestProposalStatus !== 'PENDING' && (camp.changedSinceCrawl || camp.underRead)) return null;
  return camp.lastExtractedContentDigest;
}

const crawlCooldown = () => providerCooldown({ delayMs: 60_000 });

async function prepareKnownCrawl(options: CrawlOptions, camps: KnownCampRow[]) {
  if (options.dateChecks && (!options.retryUrls || options.retryExtraction)) {
    throw new Error('A date check requires a guarded retry without model extraction.');
  }
  const focus = options.factRechecks;
  if (focus?.size && (options.trigger !== 'SCHEDULED' || !options.dueOnly || options.retryExtraction ||
      options.staleReviewsOnly || options.replaceReview || options.forceExtract || options.discover ||
      [...focus].some(([id, scope]) => !supportedFacts(scope.facts) || options.dateChecks?.ids.has(id)))) {
    throw new Error('A fact recheck is only for a scheduled due read.');
  }
  const dates = options.dateChecks;
  const snapshotStore = crawlStore();
  if (!camps.length || (!options.discover && dates && camps.every(c => dates.ids.has(c.id)))) {
    return { dates, snapshotStore, setting: -1 };
  }
  const schedule = await crawlSettings();
  const retryModel = schedule.retryModel;
  // All answer sizes in this run use the same model and quota.
  const cooldown = crawlCooldown();
  const profile = crawlModel(options.retryExtraction, undefined, retryModel, cooldown);
  return { dates, snapshotStore, profile, retryModel, cooldown, setting: schedule.responseBudget ?? -1 };
}

async function runKnownCampStrategy(
  options: CrawlOptions,
  pool: import('pg').Pool,
  tracker: Awaited<ReturnType<typeof startRun>>,
  camps: KnownCampRow[],
  neighborhoods: Map<string, string[]>,
  setup: Awaited<ReturnType<typeof prepareKnownCrawl>>,
): Promise<CrawlRun> {
  const emit = tracker.emit;
  const runId = tracker.run.id;

  const { snapshotStore, profile, retryModel, setting, dates } = setup;
  const extractionProvider = profile?.provider;
  const providers = new Map<number, ExtractionProvider>();
  if (profile) providers.set(profile.maxTokens ?? 0, profile.provider);
  const history: Sample[] = profile ? await budgetHistory().catch(() => {
    console.warn('[crawl] No recent response history available. Using baseline limits.');
    return [];
  }) : [];
  warnModelOverrideIgnored(options.model);

  // Local count of items processed (camp-path only) — used solely for the
  // discovery-added-camps `totalCamps` fixup below (the tracker owns its own
  // internal processedCamps/errorCount/newProposals counters for progress
  // persistence/final-status derivation).
  let itemsProcessed = 0;

  // Group camps by domain for politeness (same domain → sequential)
  const domainMap = new Map<string, typeof camps>();
  for (const camp of camps) {
    const host = getSiteHost(camp.websiteUrl);
    if (!domainMap.has(host)) domainMap.set(host, []);
    domainMap.get(host)!.push(camp);
  }

  const concurrency = Math.min(options.concurrency ?? 3, 10);
  const semaphore = sourceWorkers(concurrency);

  let globalIndex = 0;

  const providerDiscoveryRoots = options.providerDiscoveryRoots ?? {};
  const pageCache = options.pageCache ?? new Map();
  const domainTasks = Array.from(domainMap.values()).map(domainCamps =>
    semaphore.run(async () => {
      // ── Discovery pre-pass ──────────────────────────────────────────────────
      // Prefer provider-level discovery roots so discovery can start from the site root/listing
      // instead of only from a downstream camp page.
      // Scheduled/shared discovery uses conditional capture. A trustworthy
      // 304 means unchanged and therefore produces no new inserts/provider work.
      const providerId = domainCamps[0]?.providerId ?? null;
      const preferredListingUrl = providerId ? providerDiscoveryRoots[providerId] : null;
      if (options.discover === true && extractionProvider && snapshotStore &&
          domainCamps.every(c => c.communitySlug === domainCamps[0].communitySlug && c.providerId === providerId)) {
        const sharedCampUrl = domainCamps.length >= 2 ? domainCamps[0].websiteUrl : null;
        const sharedUrl = sharedCampUrl ? domainCamps.every(c => c.websiteUrl === sharedCampUrl) : false;
        const listingUrl = preferredListingUrl ?? (sharedUrl ? sharedCampUrl : null);
        if (listingUrl) {
          const refCamp = domainCamps[0] as unknown as { communitySlug: string; city: string | null; providerId: string | null };
          if (LOOKOUT_RECRAWL_ENABLED) {
            try {
              const outcome = await runLookoutListingDiscovery(listingUrl, {
                provider: extractionProvider,
                store: snapshotStore,
                repository: createDiscoveryPlaceholderRepository(pool, refCamp),
                fetchOptions: options.fetchOptions,
                requiresRender: domainCamps.some((camp) => (camp as unknown as { requiresRender: boolean }).requiresRender),
              });
              if (outcome.inserted > 0) console.log(`[crawl] Lookout discovery inserted ${outcome.inserted} new programs at ${listingUrl}`);
            } catch (err) {
              console.error(`[crawl] Lookout discovery failed for ${listingUrl}:`, err);
            }
          } else {
            const discovery = await discoverCampsFromUrl(listingUrl, {
              provider: extractionProvider,
              store: snapshotStore,
              revalidate: true,
            }).catch(err => {
              console.error(`[crawl] discovery failed for ${listingUrl}:`, err);
              return null;
            });
            if (discovery && !discovery.error && discovery.isListingPage && discovery.stubs.length > 0) {
              for (const stub of discovery.stubs) {
                try {
                  const newCamp = await insertDiscoveryDraft(pool, refCamp, {
                    stub, fieldSources: buildDiscoveryFieldSources(stub),
                  });
                  if (newCamp) {
                    console.log(`[crawl] created discovered camp: ${newCamp.name} (${newCamp.id})`);
                    domainCamps.push({
                      ...newCamp,
                      neighborhood: null, description: null, campType: null, category: null,
                      registrationStatus: null, registrationOpenDate: null, registrationCloseDate: null, lunchIncluded: null,
                      address: null, applicationUrl: null, contactEmail: null, contactPhone: null, socialLinks: null,
                      interestingDetails: null, paymentTerms: null, providerId: refCamp.providerId,
                      ageGroups: [] as Camp['ageGroups'],
                      schedules: [] as Camp['schedules'],
                      pricing: [] as Camp['pricing'],
                    } as unknown as typeof camps[0]);
                  }
                } catch (err) {
                  console.error(`[crawl] failed to insert discovered camp "${stub.name}":`, err);
                }
              }
            }
          }
        }
      }

      for (let di = 0; di < domainCamps.length; di++) {
        const camp = domainCamps[di];
        const campIndex = globalIndex++;
        await emit({ type: 'camp_processing', campId: camp.id, campName: camp.name, index: campIndex });

        if (options.finishBy !== undefined && Date.now() + TIME_TO_START_MS > options.finishBy) {
          await tracker.recordUnhandledError({ campId: camp.id, campName: camp.name, url: camp.websiteUrl, error: OUT_OF_TIME });
          continue;
        }

        const startMs = Date.now();
        // What this attempt leaves on the camp row (see recrawl-freshness.ts):
        // every attempt is recorded, a completed one advances `lastCrawledAt`,
        // and only a complete extraction records the text it read.
        let crawlCompleted = false;
        let displayModel = 'unknown';
        let linkedSources: { calendarWarning?: string; scheduleDocuments?: string[] } = {};
        let extractedContentDigest: string | undefined;
        let dateWriteHandled = false;
        // A focused read never stands for a complete one: it is logged with
        // its facts and its spend (which budget learning and cutoff retries
        // skip), never matches a provider, and clears the page digest so the
        // next routine read always extracts.
        let scoped: { facts?: string[] } = {};
        let spent: { budget?: Attempt } = {};
        // The guard can decline a replacement after the read has finished.
        // Preserve its coverage without claiming a proposal or a completed refresh.
        let read: Pick<TraverseRecrawlResult, 'coverage' | 'incomplete' | 'withheldListFields'> = {};
        let clearDigest = false;
        // What this attempt found on the camp's page, for families (page-reach.ts).
        let seen: { page?: PageReach; seenRegistration?: RegistrationStatus; pageUnchanged?: boolean } = {};
        try {
          // Rebind after selection. A date-only retry must never fall through
          // to a paid extraction if a listing has since changed.
          const datesOnly = dates?.ids.has(camp.id);
          const program = datesOnly && summerYear(new Date()) === 2027 && !camp.requiresRender
            ? dateProgram(camp.websiteUrl,camp.communitySlug,camp.slug,camp.name) : undefined;
          if (datesOnly && !program) throw new Error('traverse-recrawl:program-mismatch: Program changed. Reload the failure queue.');
          // Fetch site hints for this domain
          const domain = getSiteHost(camp.websiteUrl).replace(/^www\./, '');
          const hintsResult = datesOnly ? {rows:[]} : await pool.query<{ hint: string }>(
            `SELECT hint FROM "CrawlSiteHint" WHERE domain = $1 AND active = true ORDER BY "createdAt" ASC`,
            [domain]
          );
          const siteHints = hintsResult.rows.map(r => r.hint);

          // Extract + diff — the traverse-backed per-camp adapter
          // (traverse-recrawl-adapter.ts) targets ONLY this camp's own row
          // and already runs `diff-engine.ts`'s `computeDiff` internally
          // (recent-approval flag via `fieldSources`, additive-vs-replace
          // array detection) — no inline
          // computeDiff/JSON.parse step needed here anymore (Wave 1 Task 1.3
          // / Wave 2 Task 2.1).
          const fieldSources = (camp as unknown as { fieldSources: Record<string, { approvedAt?: string }> }).fieldSources ?? {};
          const focused = !!options.retryExtraction;
          // Lookout targets were dropped at selection.
          const scope = datesOnly || LOOKOUT_RECRAWL_ENABLED ? undefined : options.factRechecks?.get(camp.id);
          const facts = scope ? supportedFacts(scope.facts) ?? undefined : undefined;
          if (facts) scoped = { facts };
          const model = profile?.model ?? 'unknown';
          const mode = process.env.TRAVERSE_MAX_TOKENS ? 'environment' : setting === -1 ? 'learn' : setting === 0 ? 'auto' : 'fixed';
          let limit = mode === 'auto' ? responseLimit(history,camp.websiteUrl,model,focused) :
            mode === 'fixed' ? setting : profile?.maxTokens ?? 0;
          let budget:Attempt = {model,limit,focused,mode,calls:0,cutoffs:0,reported:0,tokens:0,peak:0,errors:0};
          // Answers cut off at a smaller limit earlier in this same read.
          const cutOff: Attempt[] = [];
          // A page whose last read needed parts, or ran out of time whole, starts in parts.
          let partSize: number | undefined = mode === 'auto' && !facts ? partsFor(history,camp.websiteUrl,model,focused) : undefined;
          if (partSize) budget.partSize = partSize;
          let result: TraverseRecrawlResult;
          for (;;) {
          if (!datesOnly && !providers.has(limit))
            providers.set(limit, resolveExtractionProvider(focused, limit, retryModel, setup.cooldown).provider);
          result = program && dates && snapshotStore
            ? await checkProgram({
                campId: camp.id,
                websiteUrl: camp.websiteUrl,
                current: camp,
                stageAdditions: dates.stageAdditions ? camp : undefined,
                store: snapshotStore,
                fetchOptions: createGuardedTraverseFetchOptions(options.fetchOptions, 'storedCrawlTarget'),
              }, program, dates.captures)
            : await usage.run(budget,()=>dispatchKnownCampRecrawl({
                campId: camp.id,
                websiteUrl: camp.websiteUrl,
                campName: camp.name,
                sharedPage: camp.sharedPage,
                ...(camp.furtherPages?.length ? { morePages: camp.furtherPages } : {}),
                catalog: options.retryExtraction,
                ...(facts ? { facts } : {}),
                responseLimit: limit,
                ...(partSize ? { partSize } : {}),
                pageCache,
                current: camp as unknown as Camp,
                fieldSources,
                reviewKept: (camp as unknown as { reviewKept?: Record<string, { at?: string; fingerprint?: string | null }> }).reviewKept ?? {},
                siteHints,
                neighborhoods: neighborhoods.get(camp.communitySlug ?? 'denver') ?? [],
                provider: providers.get(limit)!,
                store: snapshotStore,
                mode: 'live-with-capture',
                fetchOptions: options.fetchOptions,
                requiresRender: camp.requiresRender,
                // A stale-review sweep needs fresh evidence even if the page
                // matches a prior crawl whose saved snapshot is gone.
                priorContentFingerprint: skipEligibleFingerprint(camp, options.forceExtract === true || (!!options.retryUrls && options.trigger !== 'SCHEDULED') || !!options.staleReviewsOnly),
                askAgain: options.forceExtract === true,
                ...(options.finishBy !== undefined
                  ? { extractionTimeoutMs: Math.max(10_000, Math.min(partSize ? readInPartsTimeMs : readTimeMs, options.finishBy - Date.now() - 20_000)) } : {}),
              }));
            // A cut-off answer is thrown away whole, so what it cost bought
            // nothing, and it does not say how much room the page needs.
            // Ask once more now with the most room there is. What that
            // answer used becomes the page's known size for later reads.
            // Still cut off with the most room there is: the page holds more
            // than one answer can carry. Read it once more in parts.
            // An answer that did not come in the time a read is given says
            // the same: the page is a price grid or a catalogue, and a longer
            // wait would only end at the limit. Parts are short answers sent
            // several at a time. A read already in parts has nothing left to try.
            const outOfTime = !result.ok && result.error === OUT_OF_ANSWER_TIME;
            if (outOfTime) budget.timedOut = true;
            const again = budget.cutoffs ? !(limit >= largestLimit && partSize) : outOfTime && !partSize;
            if (mode !== 'auto' || facts || !again) break;
            // No time for another pass: keep what this one gave.
            if (options.finishBy !== undefined && Date.now() + TIME_TO_RETRY_MS > options.finishBy) break;
            cutOff.unshift(budget);
            if (limit >= largestLimit || outOfTime) partSize = smallerPartSize;
            limit = largestLimit;
            budget = {model,limit,focused,mode,calls:0,cutoffs:0,reported:0,tokens:0,peak:0,errors:0,...(partSize ? {partSize} : {})};
          }
          // A date-only program check reads a calendar, not the camp's page.
          if (!(program && dates && snapshotStore)) {
            seen = {
              page: pageReach(result.ok ? null : result.error),
              ...(result.ok && result.seenRegistration ? { seenRegistration: result.seenRegistration } : {}),
              ...(result.ok && result.contentUnchanged ? { pageUnchanged: true } : {}),
            };
          }
          // The log keeps the limit that worked and everything the read cost.
          if (cutOff.length) {
            budget.calls += cutOff.reduce((sum,b)=>sum+b.calls,0);
            budget.reported += cutOff.reduce((sum,b)=>sum+b.reported,0);
            budget.tokens += cutOff.reduce((sum,b)=>sum+b.tokens,0);
            budget.errors += cutOff.reduce((sum,b)=>sum+b.errors,0);
            budget.raisedFrom = cutOff.map(b=>b.limit).reverse();
          }
          // A focused read used a smaller schema, so it suggests no limit
          // for the full one. Its usage is still logged, failures included.
          if (budget.calls && !facts) budget.recommendation = responseLimit([{url:camp.websiteUrl,budget},...history],camp.websiteUrl,model,focused);
          if (budget.calls) spent = { budget };
          const durationMs = Date.now() - startMs;
          displayModel = withModelOverrideNote(result.model, options.model);
          linkedSources = { calendarWarning: result.calendarWarning, scheduleDocuments: result.scheduleDocuments };

          // First Lookout enablement may classify byte-identical input while
          // replay still finds a DB-current change. Record crawl freshness,
          // then continue into the ordinary proposal sink exactly once.
          if (result.ok && result.unchangedFreshness) {
            const freshnessUpdated = await recordRecrawlFreshness(pool, { campId: camp.id });
            if (!freshnessUpdated) {
              console.warn(`[crawl] freshness update skipped: camp ${camp.id} no longer exists (deleted between recrawl selection and freshness write)`);
            }
          }

          if (!result.ok) {
            const error = result.error ?? 'traverse-recrawl: unknown extraction failure';
            await tracker.recordItemOutcome({
              status: 'error',
              campId: camp.id, campName: camp.name, url: camp.websiteUrl,
              ...linkedSources,
              model: displayModel, durationMs, error,
              preparedCharacters: result.preparedCharacters,
              ...spent, ...scoped,
              coverage: result.coverage,
              modelSource: result.modelSource,
            });

            // Still record failure metric (shape-adapted — see toLegacyMetricsResult)
            const siteHost = getSiteHost(camp.websiteUrl);
            await recordExtractionMetrics({ runId, campId: camp.id, siteHost, result: toLegacyMetricsResult(result), changesFound: 0, durationMs });
          } else if (program && result.model === 'traverse:' + programReader) {
            // No fallback timestamp write if the guard refuses an obsolete result.
            dateWriteHandled = true;
            const changes = result.proposedChanges;
            let staged: string | null = null;
            if (changes.schedules) {
              if (
                !dates?.stageAdditions ||
                !snapshotStore ||
                (await reviewEvidence(
                  {
                    snapshotRef: result.snapshot.ref,
                    snapshotBodyHash: result.snapshot.bodyHash,
                    rawExtraction: result.rawExtraction,
                  },
                  snapshotStore,
                )) !== 'intact'
              )
                throw new Error('no-snapshot: cannot reopen the schedule.');
              staged = await createProposal({
                campId: camp.id,
                crawlRunId: runId,
                refreshGuard: 'empty',
                scheduleBaseline: camp,
                sourceUrl: camp.websiteUrl,
                rawExtraction: result.rawExtraction,
                proposedChanges: changes,
                overallConfidence: 0,
                extractionModel: result.model,
                snapshotRef: result.snapshot.ref,
                snapshotBodyHash: result.snapshot.bodyHash,
              });
            }
            // The provider's booking calendar: add its new half days and
            // record which ones it offers today. Null when the listing changed.
            const synced =
              result.calendarSessions && result.snapshot.bodyHash
                ? await syncHolidaySessions(pool, camp, result.calendarSessions, {
                    url: result.calendarSource?.url ?? camp.websiteUrl,
                    hash: result.calendarSource?.hash ?? result.snapshot.bodyHash,
                    at: new Date().toISOString(),
                  })
                : undefined;
            const matched = staged || (result.calendarSessions ? synced : await recordProgramDateMatch(pool, camp));
            const entry = {
              ...linkedSources,
              campId: camp.id,
              campName: camp.name,
              url: camp.websiteUrl,
              model: result.model,
              durationMs,
            };
            await tracker.recordItemOutcome(
              matched
                ? {
                    ...entry,
                    status: staged || synced?.added ? 'ok' : 'no_changes',
                    fieldsChanged: synced?.added ? ['schedules'] : Object.keys(changes),
                    proposalId: staged,
                    confidence: 0,
                    newProposalsDelta: staged ? 1 : 0,
                    warnings: result.operatorWarnings,
                  }
                : {
                    ...entry,
                    status: 'error',
                    error:
                      'traverse-recrawl:program-mismatch: Listing, dates or review changed during the check. Reload before retrying.',
                  },
            );
          } else if (result.notModified || result.contentUnchanged) {
            // Conditional GET (campfit#77 AC1, amended): a trustworthy 304 — the
            // page is byte-identical to the prior snapshot. Record CRAWL freshness
            // (`lastCrawledAt`) via the narrow repository seam; this deliberately
            // does NOT touch `lastVerifiedAt`/`dataConfidence` (owned by claim
            // verification — issue #77 orchestrator ruling 2026-07-10). Skip
            // createProposal AND matchCampProvider entirely, and record an
            // honest zero-change, zero-spend outcome. `providerCalls`/`tokensUsed`
            // on `result` are already 0/null (extraction never ran).
            const freshnessUpdated = await recordRecrawlFreshness(pool, { campId: camp.id });
            if (!freshnessUpdated) {
              console.warn(
                `[crawl] freshness update skipped: camp ${camp.id} no longer exists (deleted between recrawl selection and freshness write)`
              );
            }

            const siteHost = getSiteHost(camp.websiteUrl);
            await recordExtractionMetrics({ runId, campId: camp.id, siteHost, result: toLegacyMetricsResult(result), changesFound: 0, durationMs });

            await tracker.recordItemOutcome({
              status: 'no_changes',
              campId: camp.id, campName: camp.name, url: camp.websiteUrl,
              ...linkedSources,
              model: displayModel,
              fieldsChanged: [],
              durationMs,
              proposalId: null,
              confidence: result.overallConfidence,
              newProposalsDelta: 0,
              skipped: result.contentUnchanged ? 'content_unchanged' : 'not_modified',
              ...scoped,
            });
            crawlCompleted = true;
          } else {
            read = { coverage: result.coverage, incomplete: result.incomplete, withheldListFields: result.withheldListFields };
            const proposedChanges = result.proposedChanges;
            const changesFound = Object.keys(proposedChanges).length;

            let proposalId: string | null = null;
            let newProposalsDelta: 0 | 1 = 0;
            if (changesFound > 0) {
              // Re-open the actual durable object before taking database locks.
              if ((options.staleReviewsOnly || options.replaceReview) && (!snapshotStore || await reviewEvidence({
                snapshotRef: result.snapshot.ref, snapshotBodyHash: result.snapshot.bodyHash,
                rawExtraction: result.rawExtraction,
              }, snapshotStore) !== 'intact')) {
                throw new Error('review-preserved: unable to read the replacement evidence.');
              }
              proposalId = await deliverRecrawlReview(result, () => createProposal({
                campId: camp.id,
                crawlRunId: runId,
                refreshGuard: options.staleReviewsOnly ? 'stale'
                  : (options.dueOnly || options.retryUrls || options.retryExtraction) ? 'empty'
                  : options.replaceReview ?? 'manual',
                sourceUrl: camp.websiteUrl,
                rawExtraction: result.rawExtraction,
                proposedChanges,
                overallConfidence: result.overallConfidence,
                extractionModel: result.model,
                snapshotRef: result.snapshot.ref,
                snapshotBodyHash: result.snapshot.bodyHash,
              }));
              newProposalsDelta = 1;
            }

            // Provider matching — ensure camp is linked to a Provider by domain.
            // A focused read never changes identity; the next full read does.
            const providerAction = facts ? null : await matchCampProvider(pool, {
              id: camp.id,
              websiteUrl: camp.websiteUrl,
              communitySlug: camp.communitySlug,
              providerId: (camp as unknown as { providerId: string | null }).providerId ?? null,
            }).catch(err => {
              console.error(`[crawl] provider match failed for camp ${camp.id}:`, err);
              return null;
            });

            // Record metrics (shape-adapted — see toLegacyMetricsResult)
            const siteHost = getSiteHost(camp.websiteUrl);
            await recordExtractionMetrics({ runId, campId: camp.id, siteHost, result: toLegacyMetricsResult(result), changesFound, durationMs });

            await tracker.recordItemOutcome({
              status: changesFound > 0 ? 'ok' : 'no_changes',
              campId: camp.id, campName: camp.name, url: camp.websiteUrl,
              ...linkedSources,
              model: displayModel,
              fieldsChanged: Object.keys(proposedChanges),
              durationMs,
              ...(providerAction ? { providerAction } : {}),
              proposalId,
              confidence: result.overallConfidence,
              newProposalsDelta,
              warnings: result.operatorWarnings,
              ...read,
              populatedListFields: result.populatedListFields,
              notProposedAgain: result.notProposedAgain,
              modelSource: result.modelSource,
              ...spent, ...scoped,
            });
            // Only now is this crawl's result durable (the proposal row, or
            // the logged "no changes"). Recording the digest any earlier
            // would let a failed proposal write be skipped as "unchanged" on
            // the next crawl and never retried. An incomplete read is never
            // recorded: the page was not fully extracted.
            crawlCompleted = true;
            if (facts) clearDigest = true;
            else if (!result.incomplete) extractedContentDigest = result.contentFingerprint;
          }
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          if (error.startsWith('review-preserved:')) {
            // The guard kept a review intact. This is neither a fetch failure
            // nor evidence of unchanged content. Do not advance freshness.
            await tracker.recordItemOutcome({
              ...linkedSources, ...spent, ...scoped, ...read,
              status: 'review_preserved', campId: camp.id, campName: camp.name, url: camp.websiteUrl,
              model: displayModel, durationMs: Date.now() - startMs, fieldsChanged: [],
              proposalId: null, confidence: 0, newProposalsDelta: 0,
            });
          } else {
            await tracker.recordUnhandledError({ campId: camp.id, campName: camp.name, url: camp.websiteUrl, error });
            // A thrown fetch failure still says the page did not load; nothing thrown says it did.
            const page = pageReach(error);
            if (page === 'missing' || page === 'down') seen = { page };
          }
        }

        // A second read that agrees with a new registration status waiting in
        // review applies it. Before the attempt is recorded, which overwrites
        // what the last read saw. Best-effort, like the write below.
        if (!dateWriteHandled && (seen.seenRegistration || seen.pageUnchanged)) {
          await confirmSeenRegistration(pool, {
            campId: camp.id, runId, seen: seen.seenRegistration, pageUnchanged: seen.pageUnchanged,
          }).catch((err: unknown) => {
            console.warn(`[crawl] registration confirm failed for camp ${camp.id} (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
          });
        }

        // Scheduling state, written for every attempt so the queue advances
        // (a failing camp included). Best-effort: a missed write must not fail
        // the camp, whose outcome is already recorded above.
        try {
          const recorded = dateWriteHandled || await recordCrawlAttempt(pool, {
            campId: camp.id,
            completed: crawlCompleted,
            ...(extractedContentDigest ? { extractedContentDigest } : {}),
            ...(clearDigest ? { clearExtractedDigest: true } : {}),
            ...seen,
          });
          if (!recorded) console.warn(`[crawl] crawl-attempt write skipped: camp ${camp.id} no longer exists`);
        } catch (err) {
          console.warn(`[crawl] crawl-attempt write failed for camp ${camp.id} (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
        }

        itemsProcessed++;

        // Use the same clock as Traverse for domain pacing, including fixture replays.
        const next = domainCamps[di + 1];
        if (next && !(dates?.ids.has(next.id) && dates.captures.has(next.websiteUrl))) {
          await (options.fetchOptions?.sleep ?? delay)(2000);
        }
      }
    })
  );

  await Promise.all(domainTasks);

  // If discovery added new camps, processedCamps > original totalCamps — fix the DB record
  if (itemsProcessed > camps.length) {
    await tracker.setTotalCamps(itemsProcessed);
  }

  return tracker.finish();
}

// ── Source-sweep strategy (campfit#85 Wave 3 additive branch) ──────────────
//
// Mirrors the camp strategy's run-record shape exactly (same tracker, same
// FAILED/COMPLETED derivation, same campLog/errorLog persistence) while
// sweeping `IngestionSourceConfig` entries instead of known `Camp` rows. Per
// the plan (Wave 3 context): avoid inventing a parallel `source_processing`/
// `source_done` progress-event family — the existing camp-shaped events
// (`camp_processing`/`camp_done`/`camp_error`) are reused, with `campId`
// populated from the sink-resolved anchor camp id once an item routes (or
// `sourceFailureCampId` before one exists — see that helper's doc).
//
// Granularity: `totalCamps` starts at `sources.length` (matches
// `scripts/scrape.ts`'s prior convention); a source that fails before any
// item exists, or resolves zero groupable items, counts as ONE processed
// unit against that estimate, while a source that routes N items counts as N
// — so, exactly like the camp strategy's discovery-added-camps fixup,
// `itemsProcessed` can end up above OR below the initial estimate, and is
// corrected via the same `tracker.setTotalCamps` call at the end.
async function runSourceSweepStrategy(
  sources: IngestionSourceConfig[],
  options: CrawlOptions
): Promise<CrawlRun> {
  const extractionProvider = crawlModel(false, undefined, undefined, crawlCooldown()).provider;
  const snapshotStore = crawlStore();
  const pool = getPool();

  const tracker = await startRun({
    triggeredBy: options.triggeredBy,
    trigger: options.trigger,
    totalCamps: sources.length,
    onProgress: options.onProgress,
  });
  // Same run-level guard as the camp strategy: a throw here must not leave
  // the run RUNNING.
  try {
    return await runSourceSweepBody(sources, options, pool, tracker, extractionProvider, snapshotStore);
  } catch (err) {
    await tracker.fail(err);
    throw err;
  }
}

async function runSourceSweepBody(
  sources: IngestionSourceConfig[],
  options: CrawlOptions,
  pool: import('pg').Pool,
  tracker: Awaited<ReturnType<typeof startRun>>,
  extractionProvider: ExtractionProvider,
  snapshotStore: SnapshotStore,
): Promise<CrawlRun> {
  const runId = tracker.run.id;
  let itemsProcessed = 0;

  for (let index = 0; index < sources.length; index++) {
    const src = sources[index];
    const startMs = Date.now();
    await tracker.emit({ type: 'camp_processing', campId: sourceFailureCampId(src.key), campName: src.name, index });

    try {
      // Sink resolves/creates the per-item anchor camp (ensureAnchorCamp,
      // mirroring scripts/scrape.ts's prior convention), persists the
      // proposal, and records the item's outcome through the SAME tracker
      // the camp strategy uses — this is the one place a real, resolved
      // campId becomes available for a routed item.
      let allItemsDelivered = true;
      const sink: TraverseProposalSink = async (record, meta) => {
        const anchor = await ensureAnchorCamp(pool, record.itemName, meta.sourceUrl);
        if ('issue' in anchor) {
          allItemsDelivered = false;
          await tracker.recordUnhandledError({
            campId: sourceFailureCampId(src.key), campName: src.name, url: meta.sourceUrl,
            error: `traverse-recrawl:ambiguous-multi-item: ${anchor.issue} Verify the program and source.`,
          });
          itemsProcessed++;
          return null;
        }
        const campId = anchor.id;
        const read = {
          coverage: record.coverage ?? summarizeCoverage(record.incomplete?.coverage),
          incomplete: record.incomplete,
          withheldListFields: record.withheldListFields,
          warnings: record.operatorWarnings,
        };
        const changesFound = Object.keys(record.proposedChanges).length;
        // campfit#134 bugfix: an empty-diff item must never produce a
        // `CampChangeProposal` row — mirrors the camp strategy's own
        // `changesFound > 0` gate above (line ~752). Unconditional (applies
        // whether or not `driftGate` is set — this was always wrong, flag or
        // no flag). `ensureAnchorCamp` still runs unconditionally so the
        // item's camp stays anchored/discoverable even with zero changes.
        let proposalId: string | null = null;
        if (changesFound > 0) {
          proposalId = await createProposal({
            refreshGuard: 'empty',
            campId,
            crawlRunId: runId,
            sourceUrl: meta.sourceUrl,
            rawExtraction: record.rawExtraction,
            proposedChanges: record.proposedChanges,
            overallConfidence: record.overallConfidence,
            extractionModel: record.extractionModel,
            snapshotRef: meta.snapshotRef,
            snapshotBodyHash: meta.snapshotBodyHash,
          }).catch(async (error: unknown) => {
            if (!(error instanceof Error) || !error.message.startsWith('review-preserved:')) throw error;
            // A pending review for one course must not drop the rest of the catalog.
            await tracker.recordItemOutcome({
              ...read, status: 'review_preserved', campId, campName: record.itemName, url: meta.sourceUrl,
              model: record.extractionModel, durationMs: Date.now() - startMs, fieldsChanged: [],
              proposalId: null, confidence: record.overallConfidence, newProposalsDelta: 0,
            });
            return null;
          });
          if (!proposalId) {
            allItemsDelivered = false;
            itemsProcessed++;
            return null;
          }
        }
        await tracker.recordItemOutcome({
          status: changesFound > 0 ? 'ok' : 'no_changes',
          campId, campName: record.itemName, url: meta.sourceUrl,
          model: record.extractionModel,
          fieldsChanged: Object.keys(record.proposedChanges),
          durationMs: Date.now() - startMs,
          proposalId,
          confidence: record.overallConfidence,
          newProposalsDelta: changesFound > 0 ? 1 : 0,
          ...read,
        });
        itemsProcessed++;
        return proposalId;
      };

      const gate = options.driftGate && canCheckProviderPage(src)
        ? await checkProviderPage(src, snapshotStore, options.fetchOptions)
        : null;
      if (gate) {
        const checkResult = gate.result;
        if (checkResult.kind === 'error') {
          const problem = publisherRulesProblem(checkResult.error);
          if (problem) {
            await tracker.recordUnhandledError({
              campId: sourceFailureCampId(src.key), campName: src.name, url: src.url,
              error: problem,
            });
            itemsProcessed++;
            continue;
          }
          console.warn(`[crawl] ${src.key}: driftGate CHECK error (${checkResult.origin}:${checkResult.error.kind}) — proceeding to extraction`);
        }
        if (checkResult.kind === 'unchanged-304') {
          // Mirrors the "zero items resolved for this source" shape below
          // (result.itemCount === 0) — no item/campId exists yet at this
          // point in the loop, so this uses the same sourceFailureCampId
          // placeholder convention, not a resolved anchor camp.
          await tracker.recordItemOutcome({
            status: 'no_changes',
            campId: sourceFailureCampId(src.key), campName: src.name, url: src.url,
            model: 'lookout-check', fieldsChanged: [], durationMs: Date.now() - startMs,
            proposalId: null, confidence: 0, newProposalsDelta: 0,
          });
          itemsProcessed++;
          continue;
        }
      }

      const result = await runTraversePipelineForSource(src, {
        provider: extractionProvider,
        store: snapshotStore,
        sink,
        mode: 'live-with-capture',
        currentByItemNames: options.currentByItemNames,
        fetchOptions: options.fetchOptions,
      });

      // Hand the raw per-source result to the optional observer BEFORE
      // this function evaluates it for tracker bookkeeping below — see
      // CrawlOptions.onSourceResult's doc for why this exists (Wave 4
      // callers rebuilding their own ingestion report).
      await options.onSourceResult?.(result);
      if (gate && allItemsDelivered) {
        await gate.recordSuccess(result).catch(() => {
          console.warn(`[crawl] ${src.key}: could not save the validator for the next check`);
        });
      }

      if (!result.ok) {
        // Use the source ID for the gap. Independently delivered programs
        // already have their own outcomes and must not be counted again.
        const error = result.fetchError ?? result.extractionError ?? 'traverse-pipeline: unknown source failure';
        const failure = { campId: sourceFailureCampId(src.key), campName: src.name, url: src.url, error };
        if (result.unroutedPrograms && !result.itemCount) {
          // Preserve the empty-page log entry and its actual text coverage.
          await tracker.recordItemOutcome({
            ...failure, status: 'error', model: result.model ?? 'unknown',
            durationMs: Date.now() - startMs, coverage: summarizeCoverage(result.coverage),
          });
        } else {
          await tracker.recordUnhandledError(failure);
        }
        itemsProcessed++;
      } else if (!result.itemCount && !result.notModified && !result.contentUnchanged) {
        await tracker.recordItemOutcome({
          status: 'error', campId: sourceFailureCampId(src.key), campName: src.name, url: src.url,
          model: result.model ?? 'unknown', durationMs: Date.now() - startMs,
          error: 'traverse-recrawl:no-items: No programs extracted. Check the listing URL and extraction coverage.',
        });
        itemsProcessed++;
      } else if (result.itemCount === 0) {
        // Fetch + extraction both succeeded but the page grouped zero
        // items — nothing to anchor a camp to, but still one processed
        // unit worth recording (not silently dropped).
        await tracker.recordItemOutcome({
          status: 'no_changes',
          campId: sourceFailureCampId(src.key), campName: src.name, url: src.url,
          model: result.model ?? 'unknown', fieldsChanged: [], durationMs: Date.now() - startMs,
          proposalId: null, confidence: 0, newProposalsDelta: 0,
          incomplete: result.incomplete,
        });
        itemsProcessed++;
      }
      // else: every routed item's outcome was already recorded inside `sink` above.
    } catch (err) {
      // An uncaught exception in this source's processing step (e.g. the
      // sink's ensureAnchorCamp/createProposal calls threw) — mirrors the
      // camp strategy's outer per-camp try/catch exactly.
      const error = err instanceof Error ? err.message : String(err);
      await tracker.recordUnhandledError({
        campId: sourceFailureCampId(src.key), campName: src.name, url: src.url, error,
      });
      itemsProcessed++;
    }
  }

  // Mirrors the camp strategy's discovery-added-camps fixup: correct
  // totalCamps to the real final count whenever it diverges from the
  // initial sources.length estimate (either direction).
  if (itemsProcessed !== sources.length) {
    await tracker.setTotalCamps(itemsProcessed);
  }

  return tracker.finish();
}

function getSiteHost(url: string): string {
  try { return new URL(url).hostname; } catch { return 'unknown'; }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
