/**
 * traverse-pipeline.ts — THE ingestion pipeline (full cutover, owner
 * directive 2026-07). Replaces lib/ingestion/traverse-ingestion.ts (the
 * Slice-2b FLAGGED path that only routed 2 selector-dead sources while a
 * legacy CSS-selector scraper ran in shadow). There is no more flag, no more
 * "rotted source" split, and no more legacy shadow run — every source in
 * lib/ingestion/sources.ts goes through this same path:
 *
 *   fetch (with snapshot capture, robots/politeness honored) -> per-item
 *   schema-directed extraction -> group into items (traverse-item-grouping.ts)
 *   -> map each item to a ProposedChanges record (traverse-extractor.ts) ->
 *   route each item to the injected review sink (createProposal in prod).
 *
 * Design (unchanged discipline from the pilot):
 *  - This module owns ONLY the fetch->extract->group->route routing. It
 *    never touches the DB itself; `sink` is injected, so the whole path is
 *    exercised in CI with a stub provider, an in-memory snapshot store, an
 *    injected network-free `fetch`, and a fake sink (see
 *    scripts/test-traverse-replay.ts). scripts/scrape.ts passes a sink that
 *    resolves a campId (upserting a per-item anchor camp) + crawlRunId and
 *    calls `createProposal`.
 *  - Fetch mode defaults to `live-with-capture`: every extraction is
 *    captured to the snapshot store so every proposal is traceable to
 *    byte-identical bytes and a future run can replay (`mode: "replay"`).
 *  - Per-SOURCE failure isolation (mirrors lib/ingestion/ingestion-runner.ts's
 *    contract): a fetch/extraction failure on one source never throws and
 *    never stops the next source in a sweep.
 *  - Cost/latency capture (closes half of campfit#39): every source result
 *    records `tokensUsed` and `providerCalls` — since @kontourai/traverse@0.5.0's
 *    large-page chunking, a single source's page can issue MULTIPLE
 *    `provider.extract()` calls (one per chunk, up to `maxChunks`), so these
 *    are read from `ExtractionResult.totalTokensUsed`/`.providerCalls`
 *    (0.8.0, kontourai/traverse#19) — the SUMMED/counted aggregate across
 *    every chunk's call, always populated. Reading `raw.tokensUsed` directly
 *    (the pre-0.8.0 approach) silently undercounted any multi-chunk page: it
 *    is only the LAST chunk's provider response. `latencyMs` (wall time for
 *    the fetch+extract call(s) — see the shell-retry seam below) is captured
 *    alongside, so model/provider choice is a data-backed decision (see
 *    docs/cutover-report-2026-07.md).
 *
 * Shell-detection auto-retry (closes campfit#41 follow-up /
 * kontourai/traverse#11). @kontourai/traverse@0.6.0 added a machine-actionable
 * warning to `ExtractionResult.warnings` when a page's prepared text looks
 * like an un-rendered JS shell (`SHELL_WARNING_CODE`,
 * `"js-shell-suspected: …"`), plus a downgraded variant when the page also
 * carried usable embedded state (`SHELL_WARNING_CODE_EMBEDDED`,
 * `"js-shell-suspected-embedded-state-available: …"`) — see
 * `node_modules/@kontourai/traverse/README.md`'s "SPA / JS-rendered pages"
 * section. `runTraversePipelineForSource` acts on both:
 *  - Pure `js-shell-suspected` on a NON-render source: retry that source
 *    exactly ONCE with `SourceConfig.render: true` (the same native seam a
 *    curated `render: true` source uses), re-running the SAME
 *    snapshot-capture -> extraction path. Skipped
 *    entirely (never issued) when this run has no caller-injected
 *    `FetchSourceOptions.renderImpl` configured — see `retrySkippedNoRenderer`
 *    below. The retry's results REPLACE the first attempt's for routing (it
 *    is a strictly better read of the page) UNLESS the render itself fails,
 *    in which case the first attempt's (partial) results are kept — partial
 *    beats none. Either way the escalation is recorded on the result
 *    (`shellEscalation`) so the sweep summary can surface it.
 *  - Downgraded `js-shell-suspected-embedded-state-available`: no render (the
 *    sidecar already makes the page extractable) — the sidecar's PRESENCE and
 *    counts are recorded on the result (`embeddedStateAvailable`) so the
 *    owner can see which sources could adopt sidecar-based extraction later.
 *    Mapping the sidecar's contents onto proposals is out of scope here.
 *  - A `render: true` source never re-enters this seam (it is already
 *    rendered) — never more than one render per source per run.
 */

import { preparedTextOf, rememberPreparedText } from "./prepared-text";
import { unreadDates } from "./unread-dates";
import { datesPageLink, type DatesPageLink } from "./dates-page-link";
import { withPdfPages } from "./pdf-page";
import { pageIdentity } from "./page-identity";
import { isSeasonPage, seasonAddress } from "./season-page";
import { readPages } from "./source-pages";
import { pageStarts } from "./page-openings";
import { describeIncompleteness, extractionIncompleteness, type ExtractionIncompleteness } from "./extraction-completeness";
import { fetchAndExtract, crawlSource, fetchSource } from "@kontourai/traverse/fetch";
import type {
  FetchAndExtractOptions,
  FetchAndExtractResult,
  FetchMode,
  FetchSourceOptions,
  SnapshotStore,
  SourceConfig,
} from "@kontourai/traverse/fetch";
import { createGuardedTraverseFetchOptions } from "@/lib/security/egress-url-policy";
import {
  extract,
  prepareAndChunk,
  SHELL_WARNING_CODE,
  SHELL_WARNING_CODE_EMBEDDED,
  type EmbeddedState,
  type ExtractionCoverageEntry,
  type ExtractionModelSource,
  type ExtractionProvider,
  type PreparedArtifact,
} from "@kontourai/traverse";
import { fetchAndExtractWithRevalidation, type FetchAndExtractInParts, type FetchAndExtractOutcome, type SnapshotProvider } from "./traverse-fetch-extract";
import { CAMP_TARGET_SCHEMA, CAMP_FIELD_HINTS } from "./traverse-schema";
import {
  buildTraverseItemProposalRecords,
  itemDisplayName,
  type TraverseItemProposalRecord,
} from "./traverse-extractor";
import { invalidRowPositions, MIXED_ITEM_MESSAGE } from "./traverse-item-indices";
import { summerYear } from "../types";
import { priorCalendar, priorSeasonHeading, scheduleDocuments } from "./schedule-documents";
import { assembleItems, multiProgramWarning, type AssembledItem } from "./traverse-item-grouping";
import { CAMPFIT_FETCH_USER_AGENT } from "./traverse-snapshot-store";
import type { IngestionSourceConfig } from "./sources";
import { sentWithFacts, supportedFacts } from "./fact-scope";

/**
 * Sane default hard timeout for a single rendered source (~30s) — matches
 * the campfit-owned renderer module's own default constant of the same
 * name. Duplicated (not imported) as a deliberate, disclosed side effect of
 * AC7's fix: this file must no longer import that renderer module (or the
 * headless-browser test package it depends on) transitively at module
 * scope, since it is reachable from every Vercel route via
 * crawl-pipeline.ts (see the file doc's shell-detection-retry section).
 * Only the workflow scripts pull in the browser dependency.
 */
const DEFAULT_RENDER_TIMEOUT_MS = 30_000;

/**
 * The review-sink seam. Given one item's traverse proposal record + which
 * source/snapshot it came from, persist it (in prod: resolve/anchor a
 * campId for the item and call `createProposal`) and return the created
 * proposal id. Injected so the routing is testable with no DB.
 */
export type TraverseProposalSink = (
  record: TraverseItemProposalRecord,
  meta: { sourceKey: string; sourceUrl: string; snapshotRef: string | null; snapshotBodyHash: string | null }
) => Promise<string | null>;

export interface TraversePipelineDeps {
  provider: ExtractionProvider;
  /** Optional source-specific reader for revalidating HTTP recrawls. */
  selectProvider?: SnapshotProvider;
  store: SnapshotStore;
  sink: TraverseProposalSink;
  /** fetch mode; default "live-with-capture" (prod). Tests/replay pass "replay". */
  mode?: FetchMode;
  /** injectable fetch/time seams forwarded to fetchSource — network-free tests. */
  fetchOptions?: FetchSourceOptions;
  /** The listing's further pages, read with the main page as one record (source-pages.ts). */
  morePages?: readonly string[];
  /**
   * Opt this run into a CONDITIONAL GET on the PLAIN-HTTP attempt (campfit#77).
   * When `true`, the plain (`render: false`) attempt sets
   * `SourceConfig.revalidate: true` and threads `deps.store` to the fetch layer
   * so traverse sends `If-None-Match`/`If-Modified-Since` from the prior
   * snapshot's validators; a trustworthy `304` re-serves the prior snapshot
   * marked `notModified` and this pipeline returns BEFORE extraction (zero
   * provider calls, `TraverseCoreFetchResult.notModified: true`). Off by default
   * (source sweeps never revalidate). Has NO effect on a rendered attempt or a
   * shell-detection render retry — `SourceConfig.revalidate` is meaningless with
   * `render: true` (traverse emits a warning), so this pipeline only applies it
   * to the plain attempt (`revalidate && !render`). Only the per-camp recrawl
   * adapter (traverse-recrawl-adapter.ts) sets this today.
   */
  revalidate?: boolean;
  /**
   * Opt a known program into the unchanged-content check
   * (see `fetchAndExtractWithRevalidation`). Pass the fingerprint recorded by
   * this source's last COMPLETE extraction, or `null` when there is none. With
   * this set, extraction is skipped exactly when the fetched page's prepared
   * text is the text that extraction already read — on a 200 whose raw HTML
   * differs as much as on a 304 — and a 304 alone no longer skips it. Leave it
   * `undefined` to keep the status-only rule (a trustworthy 304 skips).
   */
  priorContentFingerprint?: string | null;
  /** override the fetch User-Agent (defaults to the honest CampFit bot UA). */
  userAgent?: string;
  /**
   * Resolver for each item's existing camp values, for scalar
   * populate-vs-update diffing. Called AFTER extraction with the actual item
   * display names for this source (so it can look up each by slug before
   * `buildTraverseItemProposalRecords` diffs against it).
   */
  currentByItemNames?: (
    sourceKey: string,
    itemNames: string[]
  ) => Promise<Map<string, Record<string, unknown>>> | Map<string, Record<string, unknown>>;
  /**
   * Optional extra per-field hints for THIS run's extraction call, merged
   * on top of the static `CAMP_FIELD_HINTS` (traverse-schema.ts) — e.g.
   * admin-authored `CrawlSiteHint` rows for the target domain
   * (`crawl-pipeline.ts`'s per-domain hint fetch, preserved by the per-camp
   * re-crawl adapter — see `lib/ingestion/traverse-recrawl-adapter.ts`).
   * Overlapping keys win over `CAMP_FIELD_HINTS`'s defaults; this never
   * REPLACES the static hints, only augments them for one run.
   */
  extraFieldHints?: Record<string, string>;
  /** content-prep truncation forwarded to extract(). */
  maxContentChars?: number;
  /** Target characters per extraction chunk; defaults to {@link resolveExtractionChunkSize}. */
  chunkSize?: number;
  /** How many parts of one page are sent to the model at a time. One unless a caller asks for more. */
  partsAtOnce?: number;
  /**
   * Ceiling on `provider.extract()` calls issued for ONE source's page,
   * across every chunk `@kontourai/traverse`'s chunker splits it into
   * (`maxChunks` defaults to 40 — see `ExtractInput.maxChunks`). Forwarded to
   * `extract()` the same way `maxContentChars` is (an optional per-run
   * override this caller may set) — UNLIKE `maxContentChars`, though, when
   * this is left unset here it does NOT fall through to traverse's own
   * unbounded default: {@link DEFAULT_MAX_PROVIDER_CALLS_PER_SOURCE} applies
   * instead (see that constant's doc for the maxChunks=40 arithmetic
   * justifying the default). Set explicitly to override it (or pass a huge
   * number to effectively restore traverse's unbounded default).
   */
  maxProviderCalls?: number;
  /**
   * Ceiling on accumulated `raw.tokensUsed` for ONE source's page across
   * every chunk. Same forwarding/default-override relationship to
   * `maxContentChars` as {@link TraversePipelineDeps.maxProviderCalls} above
   * — see {@link DEFAULT_MAX_TOTAL_TOKENS_PER_SOURCE}'s doc for its default.
   */
  maxTotalTokens?: number;
  /** log sink; defaults to console.log. */
  log?: (msg: string) => void;
  /** wall-clock reader (ms), injectable for deterministic latency tests. */
  now?: () => number;
}

/**
 * Presence/counts of the embedded-state sidecar (@kontourai/traverse@0.6.0's
 * `ExtractionResult.embedded`) a source's page carried, when the DOWNGRADED
 * `js-shell-suspected-embedded-state-available` warning fired for it. Purely
 * telemetry: mapping the sidecar's contents onto proposals is a separate,
 * out-of-scope mapping/product decision — this just plumbs its presence
 * through so the owner can see which sources have it available.
 */
export interface TraverseEmbeddedStateInfo {
  /** number of `<script type="application/ld+json">` blocks harvested. */
  jsonLdCount: number;
  /** whether a Next.js `__NEXT_DATA__` payload was harvested. */
  hasNextData: boolean;
  /** whether a generic `__INITIAL_STATE__`/`__PRELOADED_STATE__` hydration blob was harvested. */
  hasInitialState: boolean;
}

/**
 * Records a NON-render source's automatic shell-detection retry (see the
 * file doc). Present only when the first attempt's extraction fired the pure
 * `js-shell-suspected` warning.
 */
export interface TraverseShellEscalation {
  /** the first attempt fired the pure (non-downgraded) js-shell-suspected warning. */
  shellDetected: true;
  /**
   * A render retry was actually ATTEMPTED. `false` in exactly one case
   * (campfit#53 spa-ingestion): `deps.fetchOptions?.renderImpl` was unset in
   * this execution context (every Vercel route today), so no retry could
   * possibly succeed — see `retrySkippedNoRenderer`. Otherwise always
   * `true` (mirrors this field's pre-#53 behavior).
   */
  renderRetried: boolean;
  /**
   * `true` when a render retry was SKIPPED entirely because no
   * `FetchSourceOptions.renderImpl` is configured in this execution
   * context — never issued, since it would only ever produce traverse's
   * `invalid-config` FetchError. Absent (not `false`) whenever a retry was
   * actually attempted (`renderRetried: true`), so this field's mere
   * presence unambiguously flags the "shell suspected, but this run has no
   * renderer at all" case for a caller (e.g. a future ingestion-report
   * classifier) without overloading `renderRetryFailed`, which is reserved
   * for a retry that WAS attempted and failed.
   */
  retrySkippedNoRenderer?: true;
  /** true when the render retry itself failed (fetch/timeout) — first attempt's results were kept. Always `false` when `renderRetried` is `false`. */
  renderRetryFailed: boolean;
  /** true when the retry grouped MORE items than the first attempt. Absent when the retry failed or was skipped. */
  renderImprovedProposalCount?: boolean;
  firstAttemptItemCount: number;
  firstAttemptWarnings: string[];
  /** Absent when the retry failed outright or was skipped (no extraction to count/report from). */
  retryAttemptItemCount?: number;
  retryAttemptWarnings?: string[];
}

export interface TraversePipelineSourceResult {
  source: string;
  url: string;
  /** true when fetch + extraction both completed without error (0 items is still ok). A `notModified` 304 is also `ok: true` — a successful freshness check with no extraction. */
  ok: boolean;
  /**
   * `true` ONLY when a conditional-GET revalidating attempt (`deps.revalidate`
   * on the plain-HTTP path — campfit#77) received a trustworthy `304 Not
   * Modified`: traverse re-served the byte-identical prior snapshot marked
   * `Snapshot.notModified`, and this pipeline returned BEFORE `extract()` — so
   * `providerCalls === 0`, `tokensUsed === null`, no `items`, no proposals. The
   * caller records crawl freshness and skips all extraction/diff/proposal work.
   * Absent (never `false`) on a fresh `200`, a rendered/replay/non-revalidating
   * attempt, or any fetch failure.
   */
  notModified?: boolean;
  /**
   * `true` when the unchanged-content check matched (`deps.priorContentFingerprint`):
   * the fetched page's prepared text is the text the last complete extraction
   * read, so `extract()` was not called (`providerCalls === 0`, no items).
   * `ok` is true. Can be set together with `notModified` (a 304 whose
   * re-served body matched) or alone (a 200 whose raw bytes differ).
   */
  contentUnchanged?: boolean;
  /**
   * Fingerprint of the fetched snapshot's prepared text (content-fingerprint.ts).
   * Present whenever the unchanged-content check ran. The caller records it
   * for the next crawl only after a COMPLETE extraction.
   */
  contentFingerprint?: string;
  /** Identity of the exact prepared text this extraction read, bound to `snapshotRef` (Traverse `PreparedArtifact`). Absent without an extraction. */
  preparedArtifact?: PreparedArtifact;
  /** Whether `model` was reported by the provider or is the configured id. Absent when the provider did not say. */
  modelSource?: ExtractionModelSource;
  /** Which ranges of the prepared text were read and answered, for every extraction (complete or not). */
  coverage?: ExtractionCoverageEntry[];
  /** number of items (camps/courses/programs) traverse grouped out of this page. */
  itemCount: number;
  /** At least one group combined programs and could not safely reach review. */
  unroutedPrograms?: true;
  /** proposal ids the sink returned, one per routed item (null = sink no-op / not routed). */
  routedProposalIds: (string | null)[];
  /** total FieldDiff count across all routed items' proposedChanges. */
  routedFieldCount: number;
  /** snapshot-anchored provenance ref (traverse-snapshot:...), when captured. */
  snapshotRef: string | null;
  snapshotBodyHash: string | null;
  fetchError: string | null;
  extractionError: string | null;
  /**
   * Present when an extraction ran but did not read and answer all of its
   * text (Traverse `partial`: a chunk's provider call failed, content was cut
   * at the content cap, an answer stopped at the output cap, or a cost/chunk
   * ceiling stopped dispatch). `ok` stays true — what was read is usable — but
   * the run is not complete, and callers must say so. On a crawl source this
   * is the first incomplete page's marker; each page also gets a warning.
   */
  incomplete?: ExtractionIncompleteness;
  warnings: string[];
  /**
   * `ExtractionResult.totalTokensUsed` (traverse 0.8.0) — input+output tokens
   * SUMMED across every successful `provider.extract()` call this source's
   * page issued (one call per chunk on a multi-chunk page; see
   * `ExtractInput.maxChunks`, default 40). `null` only when there was no
   * extraction at all (fetch failure — see `fetchError`). Prior to this
   * field's adoption, this read `raw.tokensUsed` (the LAST chunk's response
   * only), which silently undercounted any page that chunked into more than
   * one provider call.
   */
  tokensUsed: number | null;
  /**
   * `ExtractionResult.providerCalls` (traverse 0.8.0) — number of
   * `provider.extract()` calls actually issued for this source's page
   * (attempted, success or throw; one per chunk, capped by
   * `maxProviderCalls` when set — see `TraversePipelineDeps.maxProviderCalls`).
   * `0` when there was no extraction at all (fetch failure).
   */
  providerCalls: number;
  /** model id the provider's raw response reported. */
  model: string | null;
  /** wall time (ms) for the fetch+extract call(s) — sums both attempts when a shell retry fires. */
  latencyMs: number;
  /**
   * Traverse's own honest, presence-is-the-marker render signal
   * (`Snapshot.rendered`, @kontourai/traverse@0.13.0's native rendered-fetch
   * seam — see docs/decisions/rendered-fetch.md in that package) — `true`
   * when this source's page was actually rendered via headless Chromium
   * (whether from `render: true` or from a shell-detection auto-retry), and
   * absent for a plain-fetched snapshot. Migrated off the pre-0.13.0
   * campfit-side `{durationMs, usedNetworkidleFallback}` telemetry shape
   * (campfit#53 spa-ingestion): this file no longer constructs the renderer
   * itself (the caller injects `FetchSourceOptions.renderImpl` — see AC7),
   * so it has no pipeline-owned side channel for that renderer-internal
   * telemetry anymore; `usedNetworkidleFallback` still surfaces, honestly,
   * as a `RenderResult.warnings` entry traverse merges into
   * `FetchResult.warnings` (see the campfit-owned renderer module's
   * `createCampfitRenderImpl`) — visible on `result.warnings`, not a
   * dedicated field here. A render
   * that timed out surfaces on `fetchError` — or, for a retry, on
   * `shellEscalation` — instead, with `rendered` absent, exactly like any
   * other fetch failure.
   */
  rendered?: true;
  /** see {@link TraverseShellEscalation}. Present only for a NON-render source whose first attempt looked like a JS shell. */
  shellEscalation?: TraverseShellEscalation;
  /** see {@link TraverseEmbeddedStateInfo}. Present only when the downgraded (embedded-state-available) shell warning fired. */
  embeddedStateAvailable?: TraverseEmbeddedStateInfo;
}

function summarizeEmbeddedState(embedded: EmbeddedState | undefined): TraverseEmbeddedStateInfo {
  return {
    jsonLdCount: embedded?.jsonLd?.length ?? 0,
    hasNextData: embedded?.nextData !== undefined,
    hasInitialState: embedded?.initialState !== undefined,
  };
}

// A long catalog can exhaust the output budget on contact details before
// reaching the individual courses. Keep the same indexed paths and evidence.
export function extractionRequest(src: IngestionSourceConfig, deps: Pick<TraversePipelineDeps, "extraFieldHints"> = {}) {
  const fieldHints = mergeFieldHints(deps);
  if (src.facts !== undefined) {
    // Never combine scopes or fall back to a broader request.
    const facts = supportedFacts(src.facts);
    if (!facts || src.catalog) throw new Error("Unsupported fact recheck scope");
  } else if (!src.catalog) return { targetSchema: CAMP_TARGET_SCHEMA, fieldHints };
  const targetSchema = CAMP_TARGET_SCHEMA.filter(({ path }) => src.facts
    ? sentWithFacts(path, src.facts)
    : /^items\[\]\.(name$|ageGroups|schedules|pricing|registration|applicationUrl)/.test(path));
  const paths = new Set(targetSchema.map(field => field.path));
  return {
    targetSchema,
    // Freeform site hints apply to the whole page, including a focused retry.
    fieldHints: Object.fromEntries(Object.entries(fieldHints).filter(([path]) => paths.has(path) || /^site-hint-\d+$/.test(path))),
  };
}

/** Merge a per-run `deps.extraFieldHints` override on top of the static `CAMP_FIELD_HINTS` (see `TraversePipelineDeps.extraFieldHints`'s doc). */
function mergeFieldHints(deps: Pick<TraversePipelineDeps, "extraFieldHints">): Record<string, string> {
  if (!deps.extraFieldHints || Object.keys(deps.extraFieldHints).length === 0) return CAMP_FIELD_HINTS;
  return { ...CAMP_FIELD_HINTS, ...deps.extraFieldHints };
}

/**
 * Default ceiling on `provider.extract()` calls issued for ONE source's
 * page, applied by {@link runFetchAndExtractAttempt} whenever a caller
 * doesn't override `TraversePipelineDeps.maxProviderCalls`.
 *
 * Revised 2026-07 (code review, campfit#71 iteration 2 — see
 * docs/cutover-report-2026-07.md). The original default here was 20 (half of
 * `DEFAULT_MAX_CHUNKS`), chosen so the guard wasn't a no-op relative to the
 * chunker's own hard 40-chunk cap. That reasoning was sound in isolation,
 * but it meant introducing this cost guard silently CHANGED pipeline
 * behavior for any source that previously chunked into 21-40 calls and ran
 * to completion (the pre-cost-guard code had no ceiling besides `maxChunks`
 * itself) — such a source would now truncate at 20 with no operator-visible
 * trace. That's not this default's job: it exists as a RUNAWAY-SPEND
 * backstop, not a behavior-changing budget cut, so by default it must never
 * bind BELOW the ceiling that already existed before this feature
 * (`maxChunks`, 40).
 *
 * `maxChunks` (`ExtractInput.maxChunks`, @kontourai/traverse's chunk.ts) is
 * never overridden anywhere in this codebase today — `TraversePipelineDeps`
 * has no `maxChunks` field — so it always resolves to traverse's own
 * `DEFAULT_MAX_CHUNKS` (40), the HARD ceiling on how many chunks a single
 * page's chunker can even produce (extras are dropped with a warning before
 * any provider call happens). `chunks.length` can therefore never exceed 40,
 * and this constant is set TO that same 40: the in-loop check
 * (`providerCalls >= maxProviderCalls`, evaluated BEFORE each call) can only
 * ever become true once 40 calls have already been issued — i.e. only after
 * the 40-chunk hard cap has already fully run its course — so at this
 * default, the ceiling can never actually trip for any run today. It
 * re-activates as real, independent protection only if `maxChunks` itself is
 * ever raised above 40 (an upstream default bump, or a future `maxChunks`
 * seam added here). Operators who want a TIGHTER budget than the hard chunk
 * cap (e.g. to actually cut off a pathological/junk page before it reaches
 * 40 chunks) can still pass a lower `TraversePipelineDeps.maxProviderCalls`
 * explicitly — this default only guarantees the un-configured case matches
 * pre-cost-guard behavior (a pure backstop, never a silent truncation).
 */
export const DEFAULT_MAX_PROVIDER_CALLS_PER_SOURCE = 40;

/**
 * Default ceiling on accumulated `raw.tokensUsed` for ONE source's page,
 * applied by {@link runFetchAndExtractAttempt} whenever a caller doesn't
 * override `TraversePipelineDeps.maxTotalTokens`.
 *
 * Revised 2026-07 alongside {@link DEFAULT_MAX_PROVIDER_CALLS_PER_SOURCE}
 * (same review, same "pure backstop" rationale) — this must be raised in
 * lockstep so it doesn't become the FIRST thing to bind now that the
 * call-count default no longer can. Arithmetic, using the same
 * worst-case-per-call estimate as before: `maxContentChars` defaults to
 * 32_000 chars (`extract.ts`'s `DEFAULT_MAX_CONTENT_CHARS`, the PER-CHUNK
 * provider content budget) ≈ 8_000 tokens at the usual ~4-chars/token
 * estimate, plus the Anthropic adapter's own per-call OUTPUT budget, 2048
 * (`resolve-extraction-provider.ts`'s `DEFAULT_EXTRACTION_MAX_TOKENS`) — a
 * single worst-case call costs roughly 8_000 + 2_048 = 10_048 tokens. A FULL
 * 40-chunk run (the new `DEFAULT_MAX_PROVIDER_CALLS_PER_SOURCE`, and
 * traverse's own hard `maxChunks` cap) at that worst-case-per-call estimate
 * therefore costs roughly 40 * 10_048 = 401_920 tokens. Setting this
 * constant any lower than that would make IT the thing that truncates a
 * full-width 40-chunk run instead of the call-count ceiling above (defeating
 * the point of raising that one) — so this is set to 450_000, comfortably
 * above the 401_920 worst case (~12% headroom), while still acting as an
 * independent secondary trip-wire if a provider's real per-call token usage
 * runs higher than this content-budget-based estimate (e.g. a
 * verbose/non-English page with a worse chars-per-token ratio). Tighten via
 * `TraversePipelineDeps.maxTotalTokens` for an operator-chosen budget below
 * this backstop.
 *
 * 2026-12: the answer limit is now up to 16,384 (response-budget.ts), above
 * the 2,048 used in the arithmetic above. This ceiling counts the tokens
 * answers used, not their limit: reads send 12,000-character chunks, about
 * 3,000 tokens, and an ordinary answer is about 2,300, so a full 40-call run
 * is about 40 * (3_000 + 2_300) = 212_000 tokens. Only a run whose answers
 * all ran to the limit would reach the ceiling early, after 24 calls.
 */
export const DEFAULT_MAX_TOTAL_TOKENS_PER_SOURCE = 450_000;

/**
 * Standard pages target 12,000 input characters. Focused retries target
 * 6,000 for a smaller set of fields, with the same answer limit. The
 * separate source-wide call and token ceilings still apply. An explicit
 * TRAVERSE_CHUNK_SIZE must be an integer from 1000 to 32000. Anything else
 * is refused rather than clamped.
 */
export const DEFAULT_EXTRACTION_CHUNK_SIZE = 12_000;

export function resolveExtractionChunkSize(env: Readonly<Record<string, string | undefined>> = process.env, catalog = false): number {
  const raw = env.TRAVERSE_CHUNK_SIZE;
  // Focused retries already failed a full read. Fewer programs per response
  // reduce truncation while the existing page, token and time limits still apply.
  if (raw === undefined || raw.trim() === "") return catalog ? 6_000 : DEFAULT_EXTRACTION_CHUNK_SIZE;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1_000 || value > 32_000) {
    throw new Error(`TRAVERSE_CHUNK_SIZE must be an integer from 1000 to 32000, got "${raw}"`);
  }
  return value;
}

/**
 * One fetch+extract call (an "attempt") — factored out so the shell-retry
 * seam can run it twice. `render` sets `SourceConfig.render` (traverse
 * 0.13.0's native rendered-fetch seam) for THIS attempt; `deps.fetchOptions`
 * (which may or may not carry a caller-injected `renderImpl` — see AC7) is
 * always forwarded unchanged, never swapped per-attempt: the render DECISION
 * lives on the source config now, not on which `fetch`/`renderImpl` gets
 * passed in. When `render` is true and `deps.fetchOptions?.renderImpl` is
 * unset, traverse itself surfaces a typed, non-throwing `invalid-config`
 * `FetchError` (rendered-fetch.md decision 1) — never a crash, never a
 * silent plain fetch.
 *
 * `renderTimeoutMs` (only meaningful when `render` is true) becomes
 * `SourceConfig.timeoutMs` — traverse forwards this value VERBATIM as the
 * `timeoutMs` HINT passed to `renderImpl` (rendered-fetch.md decision 2:
 * traverse does NOT wrap `renderImpl` in its own timeout race, unlike the
 * pre-0.13.0 `FetchLike` seam this migrated off of), so no doubled/padded
 * "outer traverse timeout vs. the renderer's own timeout" arithmetic is
 * needed anymore — the renderer enforces this value directly (see the
 * campfit-owned renderer module's `createCampfitRenderImpl`). `retries` is deliberately
 * left unset for a render attempt (not forced to `0`): traverse ignores
 * `SourceConfig.retries` for a rendered fetch regardless, and explicitly
 * SETTING it would trigger a "retries do not apply to a rendered fetch"
 * warning on every single render (decision 7) — noise this file never
 * wants for its own default render path.
 */
async function runFetchAndExtractAttempt(
  src: IngestionSourceConfig,
  deps: TraversePipelineDeps,
  render: boolean,
  renderTimeoutMs: number | undefined,
  now: () => number
): Promise<{ far: FetchAndExtractOutcome; latencyMs: number }> {
  const startedAt = now();
  const mode = deps.mode ?? "live-with-capture";
  // Conditional GET (campfit#77) applies ONLY to the plain-HTTP attempt: it is
  // meaningless with `render: true` (traverse warns and ignores it — a renderer
  // has no HTTP response to conditionally re-request), and pointless in replay
  // (no network hop). So the shell-detection render retry (which passes
  // `render: true`) never revalidates, and neither does a rendered source.
  const morePages = deps.morePages ?? [];
  // Several pages have no one validator, so they are compared by their text instead.
  const revalidateThisAttempt = deps.revalidate === true && !render && mode !== "replay" && !morePages.length;
  const config: SourceConfig = {
    id: src.key,
    url: src.url,
    contentType: "html",
    userAgent: deps.userAgent ?? CAMPFIT_FETCH_USER_AGENT,
    ...(render ? { render: true } : {}),
    ...(render && renderTimeoutMs !== undefined ? { timeoutMs: renderTimeoutMs } : {}),
    ...(revalidateThisAttempt ? { revalidate: true } : {}),
  };
  const opts: FetchAndExtractInParts = {
    ...extractionRequest(src, deps),
    provider: deps.provider,
    store: deps.store,
    mode,
    maxContentChars: deps.maxContentChars,
    chunkSize: deps.chunkSize ?? resolveExtractionChunkSize(process.env, src.catalog),
    ...(deps.partsAtOnce ? { concurrency: deps.partsAtOnce } : {}),
    // Real, non-unbounded defaults (unlike `maxContentChars` above) — see
    // DEFAULT_MAX_PROVIDER_CALLS_PER_SOURCE / DEFAULT_MAX_TOTAL_TOKENS_PER_SOURCE's
    // docs for the maxChunks=40 arithmetic. Covers both the scheduled
    // sweep (runTraversePipelineForSource) and the per-camp re-crawl
    // (runTraverseFetchAndAssemble / traverse-recrawl-adapter.ts) — both
    // funnel through this one attempt function.
    maxProviderCalls: deps.maxProviderCalls ?? DEFAULT_MAX_PROVIDER_CALLS_PER_SOURCE,
    maxTotalTokens: deps.maxTotalTokens ?? DEFAULT_MAX_TOTAL_TOKENS_PER_SOURCE,
    // The guard owns the request. A PDF it brings back is then read as a page.
    fetchOptions: withPdfPages(mode === "replay"
      ? deps.fetchOptions
      : createGuardedTraverseFetchOptions(deps.fetchOptions, "storedCrawlTarget")),
  };
  // HTTP validators apply only to plain requests. The same prepared-text
  // check also protects listings explicitly configured for a browser.
  const checkProgram = deps.priorContentFingerprint !== undefined && mode !== "replay";
  const far: FetchAndExtractOutcome = revalidateThisAttempt || checkProgram || (morePages.length && mode !== "replay")
    ? await fetchAndExtractWithRevalidation(
        config,
        opts,
        revalidateThisAttempt,
        deps.priorContentFingerprint === undefined ? undefined : { priorFingerprint: deps.priorContentFingerprint },
        deps.selectProvider,
        morePages,
      )
    : await fetchAndExtract(config, opts);
  // Session times are placed by their line (prepared-text.ts); both paths keep the text.
  const snapshot = far.fetch?.snapshot;
  if (far.extraction && snapshot && !preparedTextOf(far.extraction)) {
    rememberPreparedText(far.extraction, snapshot.bodyBytes ?? snapshot.body, snapshot.contentType);
  }
  return { far, latencyMs: now() - startedAt };
}

/**
 * Conditional-GET-aware composition (campfit#77) — a narrow parallel to
 * traverse's own `fetchAndExtract` (`@kontourai/traverse/fetch`'s `compose.ts`)
 * that inserts ONE decision between fetch and extract: if the fetched snapshot
 * is a trustworthy `304` (`Snapshot.notModified`, re-served byte-identical prior
 * from `store`), return BEFORE `extract()` so ZERO provider calls happen (AC1).
 * For every other outcome — a fresh `200`, or a fetch failure — this is
 * behaviorally identical to `fetchAndExtract`: same store threading for
 * validator lookup, same `live-with-capture` persistence, same `sourceRef`, and
 * the SAME `extract()` option forwarding (so a changed page rejoins the existing
 * pipeline unchanged — AC2). Mirrors `compose.ts` deliberately; traverse
 * @0.14.1 exposes no upstream fetch-before-extract seam to consume instead (the
 * sanctioned fallback in the C1 plan's preferred design #2). Never throws — a
 * fetch failure surfaces as `{ fetch }` with no `extraction`, exactly like
 * `fetchAndExtract`.
 */

/** Shared source-result fields produced by fetch + the shell-detection auto-retry + extraction — every {@link TraversePipelineSourceResult} field EXCEPT the per-item routing fields (`itemCount`/`routedProposalIds`/`routedFieldCount`), which depend on what a caller does with `far.extraction.proposals` once grouped. */
type TraverseCoreFetchResult = Omit<TraversePipelineSourceResult, "itemCount" | "routedProposalIds" | "routedFieldCount">;

/**
 * Run one source through fetch + the shell-detection auto-retry (see the file
 * doc) and return the raw `FetchAndExtractResult` alongside every telemetry
 * field {@link TraverseCoreFetchResult} carries. Never throws: fetch and
 * extraction failures are surfaced on `core` (mirrors ingestion-runner.ts's
 * per-source isolation contract). Factored out of
 * `runTraversePipelineForSource` so a second caller
 * (`runTraverseFetchAndAssemble`, below) can reuse the identical fetch/retry
 * plumbing without also inheriting the per-item sink-routing shape that
 * function is built for.
 */
async function runCoreFetchAndExtract(
  src: IngestionSourceConfig,
  deps: TraversePipelineDeps
): Promise<{ far: FetchAndExtractOutcome; core: TraverseCoreFetchResult }> {
  const log = deps.log ?? ((m: string) => console.log(m));
  const now = deps.now ?? (() => Date.now());

  const core: TraverseCoreFetchResult = {
    source: src.key,
    url: src.url,
    ok: false,
    snapshotRef: null,
    snapshotBodyHash: null,
    fetchError: null,
    extractionError: null,
    warnings: [],
    tokensUsed: null,
    providerCalls: 0,
    model: null,
    latencyMs: 0,
  };

  // `render: true` (issue #41; native seam since @kontourai/traverse@0.13.0,
  // campfit#53): the render DECISION now lives on `SourceConfig.render`
  // (set per-attempt below), not on which `fetch`/`renderImpl` gets passed
  // in — `deps.fetchOptions` (which may or may not carry a caller-injected
  // `renderImpl`; see AC7) is forwarded unchanged to every attempt.
  // `renderTimeoutMs` becomes `SourceConfig.timeoutMs` for a render attempt,
  // which traverse forwards VERBATIM as the `timeoutMs` hint to `renderImpl`
  // (no doubled/padded outer-timeout arithmetic needed — see
  // `runFetchAndExtractAttempt`'s doc for why).
  const renderTimeoutMs = src.renderTimeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS;

  let totalLatencyMs = 0;
  const attempt1 = await runFetchAndExtractAttempt(
    src,
    deps,
    !!src.render,
    src.render ? renderTimeoutMs : undefined,
    now
  );
  totalLatencyMs += attempt1.latencyMs;
  let far = attempt1.far;

  // Shell-detection auto-retry (see the file doc). Only a NON-render source
  // is eligible — a `render: true` source is already rendered, so it never
  // re-enters this seam (never more than one render per source per run).
  if (!src.render && !far.fetch.snapshot?.rendered && far.extraction) {
    const firstWarnings = far.extraction.warnings ?? [];
    const pureShellSuspected = firstWarnings.some((w) => w.startsWith(`${SHELL_WARNING_CODE}:`));
    const embeddedStateShellSuspected = firstWarnings.some((w) =>
      w.startsWith(`${SHELL_WARNING_CODE_EMBEDDED}:`)
    );

    if (embeddedStateShellSuspected) {
      core.embeddedStateAvailable = summarizeEmbeddedState(far.extraction.embedded);
      log(
        `[traverse-pipeline] ${src.key}: js-shell-suspected but embedded state is available ` +
          `(${core.embeddedStateAvailable.jsonLdCount} json-ld block(s)` +
          `${core.embeddedStateAvailable.hasNextData ? ", __NEXT_DATA__" : ""}` +
          `${core.embeddedStateAvailable.hasInitialState ? ", hydration state" : ""}) — skipping render`
      );
    }

    if (pureShellSuspected && !deps.fetchOptions?.renderImpl) {
      // No renderer configured in this execution context (every Vercel
      // route today — see AC7/Task 2.3): a `render: true` retry attempt
      // here would be doomed to traverse's own `invalid-config` FetchError,
      // wasting latency/log noise on every sweep run for a source that
      // trips the heuristic. Log the suspicion and move on with the first
      // attempt's (unrendered) results — never issue a retry we already
      // know cannot succeed.
      const firstAttemptItemCount = assembleItems(far.extraction.proposals, { preparedText: preparedTextOf(far.extraction) }).length;
      log(
        `[traverse-pipeline] ${src.key}: js-shell-suspected but no renderImpl is configured in this ` +
          `execution context — skipping the render retry (would fail invalid-config)`
      );
      core.shellEscalation = {
        shellDetected: true,
        renderRetried: false,
        retrySkippedNoRenderer: true,
        renderRetryFailed: false,
        firstAttemptItemCount,
        firstAttemptWarnings: firstWarnings,
      };
    } else if (pureShellSuspected) {
      const firstAttemptItemCount = assembleItems(far.extraction.proposals, { preparedText: preparedTextOf(far.extraction) }).length;
      log(`[traverse-pipeline] ${src.key}: js-shell-suspected — auto-retrying with a render`);

      const retryAttempt = await runFetchAndExtractAttempt(
        src,
        deps,
        true,
        renderTimeoutMs,
        now
      );
      totalLatencyMs += retryAttempt.latencyMs;

      const renderRetryFailed = retryAttempt.far.fetch.error !== undefined;
      if (renderRetryFailed) {
        // Render itself failed (timeout/network, or traverse's own
        // invalid-config if somehow reached) — partial (first-attempt)
        // results beat none: keep `far` as the first attempt and just note
        // the failed retry. `core.rendered` stays unset, exactly like any
        // other render that never completed.
        core.shellEscalation = {
          shellDetected: true,
          renderRetried: true,
          renderRetryFailed: true,
          firstAttemptItemCount,
          firstAttemptWarnings: firstWarnings,
          retryAttemptWarnings: retryAttempt.far.fetch.warnings ?? [],
        };
        log(
          `[traverse-pipeline] ${src.key}: render retry failed ` +
            `(${retryAttempt.far.fetch.error?.kind}: ${retryAttempt.far.fetch.error?.message}) — keeping first attempt's results`
        );
      } else {
        const retryAttemptItemCount = retryAttempt.far.extraction
          ? assembleItems(retryAttempt.far.extraction.proposals, { preparedText: preparedTextOf(retryAttempt.far.extraction) }).length
          : 0;
        core.shellEscalation = {
          shellDetected: true,
          renderRetried: true,
          renderRetryFailed: false,
          renderImprovedProposalCount: retryAttemptItemCount > firstAttemptItemCount,
          firstAttemptItemCount,
          firstAttemptWarnings: firstWarnings,
          retryAttemptItemCount,
          retryAttemptWarnings: retryAttempt.far.extraction?.warnings ?? [],
        };
        // The retry is a strictly better read of the page (it rendered what
        // the first attempt only saw as a shell) — its results replace the
        // first attempt's for routing.
        far = retryAttempt.far;
      }
    }
  }

  // The model sometimes returns a field it has not tied to a program or a
  // row. That answer cannot be used at all, and asking again about the same
  // stored page usually comes back clean. Ask once more: same page, no second
  // fetch. A second unusable answer is final. Both answers are paid for, so
  // the one that is not kept is still counted below.
  let unusedTokens = 0;
  let unusedCalls = 0;
  const firstAnswer = far.extraction;
  const page = far.fetch.snapshot;
  if (firstAnswer && page && far.sourceRef && !deps.selectProvider && invalidRowPositions(firstAnswer)) {
    const startedAt = now();
    const secondAnswer = await extract({
      content: page.bodyBytes ?? page.body,
      contentType: page.contentType,
      sourceRef: far.sourceRef,
      ...extractionRequest(src, deps),
      provider: deps.provider,
      maxContentChars: deps.maxContentChars,
      chunkSize: deps.chunkSize ?? resolveExtractionChunkSize(process.env, src.catalog),
      maxProviderCalls: deps.maxProviderCalls ?? DEFAULT_MAX_PROVIDER_CALLS_PER_SOURCE,
      maxTotalTokens: deps.maxTotalTokens ?? DEFAULT_MAX_TOTAL_TOKENS_PER_SOURCE,
      preparedArtifact: { sourceSnapshotRef: far.sourceRef },
    });
    totalLatencyMs += now() - startedAt;
    const recovered = !secondAnswer.error && !invalidRowPositions(secondAnswer);
    const unused = recovered ? firstAnswer : secondAnswer;
    unusedTokens = unused.totalTokensUsed ?? 0;
    unusedCalls = unused.providerCalls;
    if (recovered) {
      rememberPreparedText(secondAnswer, page.bodyBytes ?? page.body, page.contentType);
      far = { ...far, extraction: secondAnswer };
      core.warnings.push("The first answer left fields without a program or row number. Asked once more and used the second answer.");
    }
    log(`[traverse-pipeline] ${src.key}: unassigned fields in the first answer; second answer ${recovered ? "used" : "also unusable"}`);
  }

  core.latencyMs = totalLatencyMs;

  core.warnings.push(...(far.fetch.warnings ?? []));
  if (far.fetch.error) {
    core.fetchError = `${far.fetch.error.kind}: ${far.fetch.error.message}`;
  }
  if (far.fetch.snapshot) {
    core.snapshotRef = far.sourceRef ?? null;
    core.snapshotBodyHash = far.fetch.snapshot.bodyHash;
  }
  // traverse's own honest, presence-is-the-marker render signal (see
  // `TraversePipelineSourceResult.rendered`'s doc) — never inferred from
  // `src.render`/`shellEscalation` alone, only from the ACTUAL resolved
  // snapshot, so a render that traverse silently skipped (e.g. a future
  // config path this file doesn't yet know about) can never be
  // misreported as rendered.
  if (far.fetch.snapshot?.rendered) {
    core.rendered = true;
  }

  // Conditional GET (campfit#77 AC1): a trustworthy 304 re-served the prior
  // snapshot marked `notModified`. `fetchAndExtractRevalidating` returned BEFORE
  // extraction, so `far.extraction` is absent by design — this is a SUCCESSFUL
  // freshness check, not a fetch failure. Mark it `ok` + `notModified` and
  // return now (tokensUsed stays `null`, providerCalls stays `0`, no items),
  // BEFORE the `!far.extraction` failure branch below would mislabel it. Only
  // reachable on the plain revalidating recrawl path — a rendered attempt never
  // sets `revalidate`, so it can never land here.
  if (far.contentFingerprint !== undefined) core.contentFingerprint = far.contentFingerprint;
  // Unchanged-content check matched: the page's prepared text is what the last
  // complete extraction read, so there was no provider call. Like the 304
  // below, this is a successful freshness check, not a fetch failure.
  if (far.contentUnchanged) {
    core.contentUnchanged = true;
    if (far.fetch.snapshot?.notModified) core.notModified = true;
    core.ok = true;
    return { far, core };
  }
  // A 304 that still has an extraction is the unchanged-content check deciding
  // the re-served body was never fully extracted; it is handled as a normal
  // extraction below.
  if (far.fetch.snapshot?.notModified && !far.extraction) {
    core.notModified = true;
    core.ok = true;
    return { far, core };
  }

  if (!far.extraction) {
    log(`[traverse-pipeline] ${src.key}: no extraction (${core.fetchError ?? "no snapshot"})`);
    return { far, core };
  }

  core.extractionError = invalidRowPositions(far.extraction)
    ? `traverse-recrawl:ambiguous-multi-item: ${MIXED_ITEM_MESSAGE}`
    : far.extraction.error ?? null;
  core.warnings.push(...(far.extraction.warnings ?? []));
  const incomplete = extractionIncompleteness(far.extraction);
  if (incomplete) {
    core.incomplete = incomplete;
    core.warnings.push(describeIncompleteness(incomplete));
  }
  // totalTokensUsed/providerCalls (traverse 0.8.0) are the SUMMED/counted
  // aggregates across every chunk's provider call — always populated,
  // never undefined, even on a zero-call early return. Reading
  // `raw.tokensUsed` here (pre-0.8.0) undercounted any multi-chunk page: it
  // is only the LAST chunk's response.
  core.tokensUsed = unusedCalls ? (far.extraction.totalTokensUsed ?? 0) + unusedTokens : far.extraction.totalTokensUsed;
  core.providerCalls = far.extraction.providerCalls + unusedCalls;
  core.model = far.extraction.raw?.model ?? null;
  if (far.extraction.raw?.modelSource) core.modelSource = far.extraction.raw.modelSource;
  if (far.extraction.coverage) core.coverage = far.extraction.coverage;
  if (far.extraction.preparedArtifact) core.preparedArtifact = far.extraction.preparedArtifact;
  core.ok = !core.extractionError;

  return { far, core };
}

/**
 * A sweep creates or matches one camp per item BY its name, so an item that
 * collapsed several programs (see `AssembledItem.multiProgram`) is not routed.
 * This is the note that says so, instead of a silent zero.
 */
function unroutedMultiProgramWarnings(items: readonly AssembledItem[]): string[] {
  return items
    .filter((item) => item.multiProgram)
    .map((item) => `not routed: ${multiProgramWarning(item.multiProgram!)}`);
}

/**
 * True when a source opted into a bounded link-following crawl (campfit#133) —
 * i.e. it wants MORE than the seed page. Absent bounds (or `maxPages <= 1` with
 * `maxDepth` unset/0) means the legacy single-page path, byte-for-byte.
 */
function isCrawlSource(src: IngestionSourceConfig): boolean {
  return (src.maxPages ?? 1) > 1 || (src.maxDepth ?? 0) > 0;
}

/**
 * Crawl-mode sibling of {@link runTraversePipelineForSource} (campfit#133):
 * many providers list their camps on a `/camps`|`/programs` SUBPAGE, not the
 * seeded homepage, so this drives traverse's bounded, same-host `crawlSource`
 * frontier (robots-honored, per-host politeness threaded across the frontier)
 * and extracts across every crawled page, routing each page's grouped items
 * through the SAME `deps.sink` as the single-page path.
 *
 * Egress: followed links pass through the exact SSRF guard aggregator-discovery
 * uses — `createGuardedTraverseFetchOptions(deps.fetchOptions, "discoveredLink")`
 * (resolve-once, deny private/loopback/link-local/metadata, pin the vetted IP,
 * re-validate every redirect hop). Same-host scope + the page/depth caps bound
 * cost and defeat frontier blow-up; `crawlSource` never throws.
 *
 * Per-page isolation mirrors `runAggregatorDiscovery`: a fetch or extraction
 * failure on one crawled page is recorded on `warnings` and the loop continues.
 * Telemetry (`tokensUsed`/`providerCalls`) accumulates across pages; the SEED
 * page (depth 0) is the canonical snapshot for provenance
 * (`snapshotRef`/`snapshotBodyHash`).
 *
 * SCOPE: plain-fetch only — the single-page shell-detection render retry does
 * not run per crawled page (render was shown not to be the lever for the
 * sources this closes; a render+crawl combo is out of scope for this slice). A
 * source that also sets `render` gets a disclosed `warnings` note rather than a
 * silent render.
 */
async function runTraverseCrawlPipelineForSource(
  src: IngestionSourceConfig,
  deps: TraversePipelineDeps
): Promise<TraversePipelineSourceResult> {
  const log = deps.log ?? ((m: string) => console.log(m));
  const now = deps.now ?? (() => Date.now());
  const mode = deps.mode ?? "live-with-capture";
  const startedAt = now();

  const result: TraversePipelineSourceResult = {
    source: src.key,
    url: src.url,
    ok: false,
    itemCount: 0,
    routedProposalIds: [],
    routedFieldCount: 0,
    snapshotRef: null,
    snapshotBodyHash: null,
    fetchError: null,
    extractionError: null,
    warnings: [],
    tokensUsed: null,
    providerCalls: 0,
    model: null,
    latencyMs: 0,
  };

  if (src.render) {
    result.warnings.push(
      "render is not applied in crawl mode (campfit#133 crawl is plain-fetch only) — the source was crawled unrendered"
    );
  }

  const manifest = await crawlSource(
    { id: src.key, url: src.url, userAgent: deps.userAgent ?? CAMPFIT_FETCH_USER_AGENT },
    {
      maxPages: src.maxPages,
      maxDepth: src.maxDepth,
      store: deps.store,
      mode,
      // Replay never re-fetches, so it must not be given an executable guarded
      // fetch (which the guard would reject as UNTRUSTED_TRANSPORT anyway) —
      // mirrors runFetchAndExtractAttempt's own replay branch.
      fetchOptions: mode === "replay"
        ? deps.fetchOptions
        : createGuardedTraverseFetchOptions(deps.fetchOptions, "discoveredLink"),
    }
  );

  result.warnings.push(...manifest.warnings);
  if (manifest.truncated) {
    result.warnings.push(`crawl reached its page budget (maxPages=${src.maxPages ?? "default"}) with links still undiscovered`);
  }

  // The seed page (depth 0) is the source's canonical snapshot for provenance.
  const seedPage = manifest.pages[0];
  if (seedPage?.fetch.snapshot) {
    result.snapshotRef = seedPage.sourceRef ?? null;
    result.snapshotBodyHash = seedPage.fetch.snapshot.bodyHash;
  } else if (seedPage?.fetch.error) {
    result.fetchError = `${seedPage.fetch.error.kind}: ${seedPage.fetch.error.message}`;
  }

  const snapshotPages = manifest.pages.filter((page) => page.fetch.snapshot);
  let extractionErrors = 0;

  for (const page of manifest.pages) {
    if (!page.fetch.snapshot) {
      if (page.fetch.error) {
        result.warnings.push(`[crawl ${page.url}] fetch ${page.fetch.error.kind}: ${page.fetch.error.message}`);
      }
      continue;
    }

    const snapshot = page.fetch.snapshot;
    const extraction = await extract({
      content: snapshot.body,
      contentType: snapshot.contentType,
      sourceRef: page.sourceRef ?? `traverse-crawl:${src.key}:${page.url}`,
      ...extractionRequest(src, deps),
      provider: deps.provider,
      maxContentChars: deps.maxContentChars,
      chunkSize: deps.chunkSize ?? resolveExtractionChunkSize(process.env, src.catalog),
      // Per-page cost ceiling, exactly as the single-page path applies it — the
      // page/depth caps bound the number of pages, so total spend stays bounded.
      maxProviderCalls: deps.maxProviderCalls ?? DEFAULT_MAX_PROVIDER_CALLS_PER_SOURCE,
      maxTotalTokens: deps.maxTotalTokens ?? DEFAULT_MAX_TOTAL_TOKENS_PER_SOURCE,
      ...(page.sourceRef ? { preparedArtifact: { sourceSnapshotRef: page.sourceRef } } : {}),
    });

    rememberPreparedText(extraction, snapshot.body, snapshot.contentType);
    result.providerCalls += extraction.providerCalls;
    result.tokensUsed = (result.tokensUsed ?? 0) + (extraction.totalTokensUsed ?? 0);
    if (!result.model && extraction.raw?.model) result.model = extraction.raw.model;
    result.warnings.push(...(extraction.warnings ?? []).map((w) => `[crawl ${page.url}] ${w}`));

    if (invalidRowPositions(extraction)) {
      // Keep valid, independently sourced pages, but surface the skipped
      // page even if another page extracted cleanly.
      result.extractionError = `traverse-recrawl:ambiguous-multi-item: ${MIXED_ITEM_MESSAGE}`;
      result.warnings.push(`[crawl ${page.url}] ${MIXED_ITEM_MESSAGE}`);
      continue;
    }
    if (extraction.error) {
      extractionErrors++;
      result.warnings.push(`[crawl ${page.url}] extraction ${extraction.error}`);
      continue;
    }
    const pageIncomplete = extractionIncompleteness(extraction);
    if (pageIncomplete) {
      result.incomplete ??= pageIncomplete;
      result.warnings.push(`[crawl ${page.url}] ${describeIncompleteness(pageIncomplete)}`);
    }

    const items = assembleItems(extraction.proposals, { preparedText: preparedTextOf(extraction) });
    if (items.some(item => item.multiProgram)) result.unroutedPrograms = true;
    result.warnings.push(...unroutedMultiProgramWarnings(items).map((w) => `[crawl ${page.url}] ${w}`));
    if (items.length === 0) continue;

    const itemNames = items.map((item) => itemDisplayName(item));
    const currentByItemName = deps.currentByItemNames
      ? await deps.currentByItemNames(src.key, itemNames)
      : undefined;
    const records = buildTraverseItemProposalRecords(extraction, {
      sourceUrl: snapshot.url,
      currentByItemName,
    });
    result.itemCount += records.length;

    for (const record of records) {
      result.routedFieldCount += Object.keys(record.proposedChanges).length;
      const proposalId = await deps.sink(record, {
        sourceKey: src.key,
        sourceUrl: record.sourceUrl,
        snapshotRef: page.sourceRef ?? null,
        snapshotBodyHash: snapshot.bodyHash,
      });
      result.routedProposalIds.push(proposalId);
    }
  }

  result.latencyMs = now() - startedAt;
  if (snapshotPages.length === 0 || result.extractionError) {
    result.ok = false;
  } else if (extractionErrors === snapshotPages.length) {
    result.extractionError = `all ${extractionErrors} crawled page(s) failed extraction`;
    result.ok = false;
  } else {
    result.ok = true;
  }

  log(
    `[traverse-pipeline] ${src.key}: crawled ${manifest.pages.length} page(s) ` +
      `(${snapshotPages.length} fetched), ${result.itemCount} item(s), ${result.routedFieldCount} field(s) routed ` +
      `(${result.routedProposalIds.filter((id) => id !== null).length} proposal(s) created)` +
      `${result.tokensUsed !== null ? `, ${result.tokensUsed} tokens` : ""}, ${result.latencyMs}ms` +
      `${manifest.truncated ? " [truncated]" : ""}`
  );
  return finishRouting(result);
}

// A page can have fully read text but still combine different programs.
// Keep independent proposals and report the gap once per affected source.
function finishRouting(result: TraversePipelineSourceResult): TraversePipelineSourceResult {
  if (!result.ok || !result.unroutedPrograms) return result;
  return {
    ...result,
    ok: false,
    extractionError: "traverse-recrawl:ambiguous-multi-item: Some programs were grouped together and could not be sent to review. Check the individual program pages.",
  };
}

/**
 * Run one source through the full pipeline: fetch + extract (via
 * {@link runCoreFetchAndExtract}), group into `AssembledItem`s
 * (traverse-item-grouping.ts), map EVERY item to a `ProposedChanges` review
 * record (traverse-extractor.ts's `itemToProposedChanges`, via
 * `buildTraverseItemProposalRecords`), and route each to the injected
 * `sink`. This is the "many items, create-if-new" shape `scripts/scrape.ts`
 * uses. Never throws: fetch and extraction failures are surfaced on the
 * result (mirrors ingestion-runner.ts's per-source isolation contract).
 *
 * NOT the shape a per-camp re-crawl of one already-known camp wants — see
 * {@link runTraverseFetchAndAssemble} below.
 */
export async function runTraversePipelineForSource(
  src: IngestionSourceConfig,
  deps: TraversePipelineDeps
): Promise<TraversePipelineSourceResult> {
  const log = deps.log ?? ((m: string) => console.log(m));

  // campfit#133: a source that opted into a bounded crawl (maxPages/maxDepth)
  // follows same-host links to reach camps on subpages. Absent those bounds,
  // the single-page path below is byte-for-byte unchanged.
  if (isCrawlSource(src)) {
    return runTraverseCrawlPipelineForSource(src, deps);
  }

  const { far, core } = await runCoreFetchAndExtract(src, deps);
  const result: TraversePipelineSourceResult = { ...core, itemCount: 0, routedProposalIds: [], routedFieldCount: 0 };

  if (!far.extraction || !core.ok) {
    return result;
  }

  const assembled = assembleItems(far.extraction.proposals, { preparedText: preparedTextOf(far.extraction) });
  if (assembled.some(item => item.multiProgram)) result.unroutedPrograms = true;
  result.warnings.push(...unroutedMultiProgramWarnings(assembled));
  if (process.env.GITHUB_ACTIONS === "true") {
    log(`Extraction summary ${JSON.stringify({
      fields: far.extraction.proposals.length, grouped: assembled.length,
      ambiguous: assembled.filter(item => item.multiProgram).length,
      warnings: result.warnings.length, incomplete: !!result.incomplete, calls: result.providerCalls,
    })}`);
  }
  const itemNames = assembled.map((item) => itemDisplayName(item));
  const currentByItemName = deps.currentByItemNames
    ? await deps.currentByItemNames(src.key, itemNames)
    : undefined;
  const records = buildTraverseItemProposalRecords(far.extraction, {
    sourceUrl: far.fetch.snapshot?.url ?? src.url,
    currentByItemName,
  });
  result.itemCount = records.length;

  for (const record of records) {
    result.routedFieldCount += Object.keys(record.proposedChanges).length;
    const proposalId = await deps.sink(record, {
      sourceKey: src.key,
      sourceUrl: record.sourceUrl,
      snapshotRef: result.snapshotRef,
      snapshotBodyHash: result.snapshotBodyHash,
    });
    result.routedProposalIds.push(proposalId);
  }

  log(
    `[traverse-pipeline] ${src.key}: ${result.itemCount} item(s), ${result.routedFieldCount} field(s) routed to review ` +
      `(${result.routedProposalIds.filter((id) => id !== null).length} proposal(s) created)` +
      `${result.tokensUsed !== null ? `, ${result.tokensUsed} tokens` : ""}, ${result.latencyMs}ms` +
      `${result.snapshotBodyHash ? ` [snapshot ${result.snapshotBodyHash.slice(0, 12)}]` : ""}` +
      `${result.rendered ? ` [rendered]` : ""}` +
      `${result.shellEscalation ? ` [shell-suspected: ${
        result.shellEscalation.retrySkippedNoRenderer
          ? "no renderer configured, retry skipped"
          : result.shellEscalation.renderRetryFailed
            ? "render retry failed, kept first attempt"
            : `${result.shellEscalation.firstAttemptItemCount}->${result.shellEscalation.retryAttemptItemCount} item(s)`
      }]` : ""}`
  );
  return finishRouting(result);
}

/**
 * Result of {@link runTraverseFetchAndAssemble}: every
 * {@link TraverseCoreFetchResult} telemetry field, plus the raw grouped
 * `items` — WITHOUT diffing (`itemToProposedChanges`) or sink-routing any of
 * them. `items` is empty when fetch/extraction failed (see `ok`/`fetchError`/
 * `extractionError`).
 */
export interface TraverseCampFetchResult extends TraverseCoreFetchResult {
  calendarWarning?: string;
  scheduleDocuments?: string[];
  /** Dated phrases the page shows that the extraction's text did not contain (unread-dates.ts). */
  unreadDates?: string[];
  pastSeasonOnly?: boolean;
  /** The one same-site page this page links to as "Dates & Rates" (dates-page-link.ts). */
  datesPage?: DatesPageLink;
  /** What the page calls itself in its own markup: its title and main heading (page-identity.ts). */
  pageNames?: string[];
  /** This season's page, when the listing's address names an earlier year and the site has one (season-page.ts). */
  seasonPage?: string;
  /**
   * The listing's further pages as this record holds them, in order
   * (source-pages.ts): each one's address, what it calls itself, and where it
   * starts in the prepared text. Absent for a record of one page, and when a
   * page's place in the text could not be found.
   */
  morePages?: { url: string; start: number; names: string[]; fromPdf?: true }[];
  /** every item traverse's per-item grouping found on the page, in item-index order. */
  items: AssembledItem[];
}

/**
 * Fetch + extract one source's page (via {@link runCoreFetchAndExtract}) and
 * group its proposals into `AssembledItem`s — WITHOUT routing anything to a
 * sink and WITHOUT diffing via `itemToProposedChanges`. This is the seam the
 * per-camp re-crawl adapter (`lib/ingestion/traverse-recrawl-adapter.ts`)
 * uses instead of `runTraversePipelineForSource`: a re-crawl of one
 * already-known camp needs the raw candidate items so IT can select (never
 * guess/name-match against the whole DB the way `currentByItemNames` does)
 * the one item that is THIS camp, then diff it itself via `diff-engine.ts`'s
 * `computeDiff` — not `itemToProposedChanges`, which has no recent-approval
 * flag or additive-array logic (traverse-recrawl-cutover
 * plan, Task 1.3 / Stop-short risk 5). Never throws.
 */
/** The text an extraction of `html` reads, or undefined when it cannot be prepared. */
function rePrepared(html: string): string | undefined {
  try {
    const prepared = prepareAndChunk(html, "html");
    return prepared.error === undefined ? prepared.fullText : undefined;
  } catch {
    return undefined;
  }
}

/**
 * This season's page of a listing saved under an earlier year's address
 * (season-page.ts), or nothing. One request, under the rules of any page;
 * nothing is stored and nothing is read from it.
 */
async function thisSeasonPage(src: IngestionSourceConfig, saved: string, season: number, deps: TraversePipelineDeps): Promise<string | undefined> {
  const candidate = seasonAddress(saved, season);
  if (!candidate) return undefined;
  try {
    const result = await fetchSource(
      { id: `${src.key}:season`, url: candidate, contentType: "html", userAgent: deps.userAgent ?? CAMPFIT_FETCH_USER_AGENT, respectRobots: true, retries: 0, timeoutMs: 12_000 },
      { ...createGuardedTraverseFetchOptions(deps.fetchOptions, "storedCrawlTarget"), store: undefined },
    );
    const found = result.snapshot;
    return found && found.status === 200 && found.contentType === "html" && isSeasonPage(found.body, season) ? candidate : undefined;
  } catch {
    return undefined;
  }
}

export async function runTraverseFetchAndAssemble(
  src: IngestionSourceConfig,
  deps: TraversePipelineDeps
): Promise<TraverseCampFetchResult> {
  const { far, core } = await runCoreFetchAndExtract(src, deps);
  const page = far.fetch?.snapshot;
  const items = core.ok && far.extraction
    ? assembleItems(far.extraction.proposals, { preparedText: preparedTextOf(far.extraction) })
    : [];
  const documents = page ? scheduleDocuments(page.body, page.url, !!far.extraction && !items.length) : [];
  const season = summerYear(new Date());
  const oldHeading = page?.contentType === 'html' ? priorSeasonHeading(page.body, season) : undefined;
  const calendarWarning = oldHeading ?? (page && priorCalendar(page.body,page.url,season));
  const seasonPage = page && (deps.mode ?? "live-with-capture") !== "replay" ? await thisSeasonPage(src, page.url, season, deps) : undefined;
  const read = preparedTextOf(far.extraction);
  const unread = page?.contentType === 'html' && read !== undefined ? unreadDates(page.body, read) : [];
  // The main page's own links and names, without the further pages placed at its end.
  const record = page?.contentType === 'html' ? readPages(page.body) : { main: '', pages: [] };
  const datesPage = page?.contentType === 'html' ? datesPageLink(record.main, page.url) : null;
  const identity = page?.contentType === 'html' ? pageIdentity(record.main) : {};
  const pageNames = [identity.title, identity.heading].filter((name): name is string => !!name);
  const starts = pageStarts(read ?? (page?.contentType === 'html' && record.pages.length ? rePrepared(page.body) : undefined), record.pages.length);
  const morePages = starts?.map((start, index) => {
    const more = record.pages[index]!;
    return { url: more.url, start, names: [more.title, more.heading].filter((name): name is string => !!name), ...(more.fromPdf ? { fromPdf: true as const } : {}) };
  });
  return { ...core, items, ...(morePages?.length ? { morePages } : {}), ...(datesPage ? { datesPage } : {}), ...(pageNames.length ? { pageNames } : {}), ...(seasonPage ? { seasonPage } : {}), ...(oldHeading ? {pastSeasonOnly:true} : {}), ...(calendarWarning ? {calendarWarning}:{}), ...(documents.length ? { scheduleDocuments: documents } : {}), ...(unread.length ? { unreadDates: unread } : {}) };
}

/**
 * Route every configured source through {@link runTraversePipelineForSource}
 * with per-source isolation (one source's failure never stops the next).
 */
export async function runTraversePipeline(
  sources: IngestionSourceConfig[],
  deps: TraversePipelineDeps
): Promise<TraversePipelineSourceResult[]> {
  const out: TraversePipelineSourceResult[] = [];
  for (const src of sources) {
    out.push(await runTraversePipelineForSource(src, deps));
  }
  return out;
}
