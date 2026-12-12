/**
 * ingestion-runner.ts — per-source failure isolation + threshold summary for
 * the ingestion sweep. Renamed from scrape-runner.ts as part of the traverse
 * full cutover (owner directive, 2026-07): the sweep no longer runs
 * CSS-selector `BaseScraper`s, it runs `runTraversePipelineForSource`
 * (traverse-pipeline.ts) — but the isolation + threshold DISCIPLINE this
 * module encodes is explicitly KEPT, unchanged, per the cutover directive:
 *
 * Incident (2026-06-15 onward): a single dead source URL (Denver Art
 * Museum, HTTP 404) threw out of the old `BaseScraper.run()`, propagated
 * uncaught through the scrape loop in scripts/scrape.ts, and reached the
 * top-level `main().catch()` handler as a "Fatal" error — killing the
 * entire weekly sweep even though the other source(s) were healthy.
 *
 * This module isolates each source: a failure to fetch/extract one source
 * is captured, logged, and recorded in the report so the sweep continues
 * with the remaining sources. The overall process only exits non-zero when
 * failures exceed a configurable threshold (see `resolveFailureThreshold` /
 * `summarizeReport`), so the sweep stays visibly healthy-or-not without a
 * single dead site blocking everything. `SCRAPE_FAILURE_THRESHOLD` (the env
 * var name) is unchanged so no deploy config needs updating.
 */

import { describeIncompleteness } from "./extraction-completeness";
import type {
  TraverseEmbeddedStateInfo,
  TraversePipelineSourceResult,
} from "./traverse-pipeline";

export interface IngestionReportEntry {
  /** stable source key (IngestionSourceConfig.key). */
  source: string;
  /** entry URL for the source. */
  url: string;
  /** False if the source's fetch/extraction failed entirely. */
  ok: boolean;
  /** Number of items (camps/courses/programs) traverse grouped out of this source (0 if failed). */
  itemsFound: number;
  partialRead?: string;
  /** Number of items successfully routed to the review sink (0 in dry-run or on failure). */
  itemsRouted: number;
  /** Error messages: source-level fetch/extraction errors. */
  errors: string[];
  /**
   * Traverse's own honest, presence-is-the-marker render signal
   * (`Snapshot.rendered`, @kontourai/traverse@0.13.0's native rendered-fetch
   * seam, campfit#53) — present only for a `render: true` source, or a
   * shell-detection auto-retry, whose render actually completed (issue #41).
   */
  rendered?: true;
  /** true when this (non-render) source's first attempt looked like a JS shell (kontourai/traverse#11). */
  shellDetected?: boolean;
  /** true when a render retry was attempted for the detected shell. */
  renderRetried?: boolean;
  /** true when the shell-detection retry was skipped entirely because no renderer is configured in this execution context (campfit#53) — see TraverseShellEscalation.retrySkippedNoRenderer. */
  retrySkippedNoRenderer?: boolean;
  /** true when the render retry itself failed and the first attempt's (partial) results were kept instead. */
  renderRetryFailed?: boolean;
  /** true when the render retry grouped MORE items than the first attempt. */
  renderImprovedProposalCount?: boolean;
  /**
   * Presence/counts of the embedded-state sidecar — present only when the
   * DOWNGRADED js-shell-suspected-embedded-state-available warning fired
   * (a render was skipped because usable embedded state was available).
   */
  embeddedStateAvailable?: TraverseEmbeddedStateInfo;
  /**
   * Non-fatal traverse warnings for this source's fetch/extraction
   * (`TraversePipelineSourceResult.warnings` — fetch-level warnings plus
   * `ExtractionResult.warnings`, e.g. a `maxProviderCalls`/`maxTotalTokens`
   * cost-guard ceiling stop, a dropped excerpt-verification failure, or a
   * chunker truncation note). Mirrors the `render`/`shellDetected` optional-
   * field pattern above: present (non-empty) only when the run actually
   * produced 1+ warnings, so a clean run's report entry stays uncluttered.
   * Added so a ceiling-triggered truncation (previously invisible on this
   * shape — campfit#71 code review) is now traceable wherever this report
   * entry is printed/persisted.
   */
  warnings?: string[];
}

/** Adapt a pipeline result into a report entry for summarizeReport/printReport. */
export function toIngestionReportEntry(result: TraversePipelineSourceResult): IngestionReportEntry {
  const errors: string[] = [];
  if (result.fetchError) errors.push(`fetch: ${result.fetchError}`);
  if (result.extractionError) errors.push(`extract: ${result.extractionError}`);
  const empty = result.ok && !result.notModified && !result.contentUnchanged && result.itemCount === 0;
  if (empty) errors.push("No programs extracted. Check the listing URL and extraction coverage.");
  return {
    source: result.source,
    url: result.url,
    ok: result.ok && !empty,
    itemsFound: result.itemCount,
    partialRead: result.incomplete ? describeIncompleteness(result.incomplete) : undefined,
    itemsRouted: result.routedProposalIds.filter((id) => id !== null).length,
    errors,
    rendered: result.rendered,
    shellDetected: result.shellEscalation?.shellDetected,
    renderRetried: result.shellEscalation?.renderRetried,
    retrySkippedNoRenderer: result.shellEscalation?.retrySkippedNoRenderer,
    renderRetryFailed: result.shellEscalation?.renderRetryFailed,
    renderImprovedProposalCount: result.shellEscalation?.renderImprovedProposalCount,
    embeddedStateAvailable: result.embeddedStateAvailable,
    warnings: result.warnings.length > 0 ? result.warnings : undefined,
  };
}

/**
 * Default failure threshold: fail the whole sweep only if MORE THAN 50% of
 * sources failed, or if literally zero sources succeeded. A single dead
 * source among a small registry (e.g. 1 of 2) sits at exactly 50% and will
 * NOT trip this threshold — it stays a visible warning, not a fatal error.
 *
 * Override via the SCRAPE_FAILURE_THRESHOLD env var (0..1, exclusive
 * fraction of sources allowed to fail before the run is considered bad).
 */
export const DEFAULT_FAILURE_THRESHOLD_RATIO = 0.5;

export function resolveFailureThreshold(envValue: string | undefined): number {
  if (envValue === undefined || envValue === "") return DEFAULT_FAILURE_THRESHOLD_RATIO;
  const parsed = Number(envValue);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    console.warn(
      `[ingestion-runner] Invalid SCRAPE_FAILURE_THRESHOLD="${envValue}" (expected a number in [0,1]) — falling back to ${DEFAULT_FAILURE_THRESHOLD_RATIO}`
    );
    return DEFAULT_FAILURE_THRESHOLD_RATIO;
  }
  return parsed;
}

export interface IngestionSummary {
  totalSources: number;
  succeededSources: number;
  failedSources: number;
  failureRatio: number;
  thresholdRatio: number;
  totalItemsRouted: number;
  totalErrors: number;
  /** True when the process should exit non-zero */
  shouldExitNonZero: boolean;
  reasonLine: string;
  /** Number of `render: true` sources whose render completed this sweep (traverse's own `Snapshot.rendered` marker — see `IngestionReportEntry.rendered`'s doc). */
  renderedSources: number;
  /** Number of sources whose first attempt looked like a JS shell (kontourai/traverse#11). */
  shellDetectedSources: number;
  /** Of `shellDetectedSources`, how many were auto-retried with a render. */
  renderRetriedSources: number;
  /** Of `shellDetectedSources`, how many retries were skipped because no renderer is configured in this execution context (campfit#53). */
  renderRetrySkippedNoRendererSources: number;
  /** Of `renderRetriedSources`, how many failed (first attempt's results were kept). */
  renderRetryFailedSources: number;
  /** Of `renderRetriedSources`, how many improved the grouped item count. */
  renderRetryImprovedSources: number;
  /** Number of sources with usable embedded state available (render skipped). */
  embeddedStateAvailableSources: number;
}

/**
 * Summarizes an ingestion report and decides whether the overall run should
 * be treated as failed (non-zero exit). "Failed" here means the source's
 * fetch/extraction failed or extracted no programs. An unchanged page can succeed with no changes.
 */
export function summarizeReport(
  report: IngestionReportEntry[],
  thresholdRatio: number = DEFAULT_FAILURE_THRESHOLD_RATIO
): IngestionSummary {
  const totalSources = report.length;
  const failedSources = report.filter((r) => !r.ok).length;
  const succeededSources = totalSources - failedSources;
  const failureRatio = totalSources > 0 ? failedSources / totalSources : 0;
  const totalItemsRouted = report.reduce((s, r) => s + r.itemsRouted, 0);
  const totalErrors = report.reduce((s, r) => s + r.errors.length, 0);

  const zeroSucceeded = totalSources > 0 && succeededSources === 0;
  const overThreshold = failureRatio > thresholdRatio;
  const shouldExitNonZero = zeroSucceeded || overThreshold;

  const renderedSources = report.filter((r) => r.rendered !== undefined).length;

  const shellDetectedSources = report.filter((r) => r.shellDetected).length;
  const renderRetriedSources = report.filter((r) => r.renderRetried).length;
  const renderRetrySkippedNoRendererSources = report.filter((r) => r.retrySkippedNoRenderer).length;
  const renderRetryFailedSources = report.filter((r) => r.renderRetryFailed).length;
  const renderRetryImprovedSources = report.filter((r) => r.renderImprovedProposalCount).length;
  const embeddedStateAvailableSources = report.filter((r) => r.embeddedStateAvailable !== undefined).length;

  const partial = report.filter(r => r.ok && r.partialRead).length;
  const reasonLine = shouldExitNonZero
    ? `${failedSources}/${totalSources} sources failed (${Math.round(failureRatio * 100)}%), ` +
      `exceeding the >${Math.round(thresholdRatio * 100)}% threshold` +
      `${zeroSucceeded ? " (zero sources succeeded)" : ""}.`
    : `${succeededSources}/${totalSources} sources succeeded${partial ? ` (including ${partial} partial read${partial === 1 ? "" : "s"})` : ""}, ${failedSources} failed ` +
      `(within the >${Math.round(thresholdRatio * 100)}% failure threshold).`;

  return {
    totalSources,
    succeededSources,
    failedSources,
    failureRatio,
    thresholdRatio,
    totalItemsRouted,
    totalErrors,
    shouldExitNonZero,
    reasonLine,
    renderedSources,
    shellDetectedSources,
    renderRetriedSources,
    renderRetrySkippedNoRendererSources,
    renderRetryFailedSources,
    renderRetryImprovedSources,
    embeddedStateAvailableSources,
  };
}

/** Prints a human-readable per-source report + summary line to the console. */
export function printReport(report: IngestionReportEntry[], summary: IngestionSummary): void {
  console.log("\n📊 Ingestion Report:");
  console.log("─".repeat(60));
  for (const r of report) {
    const status = !r.ok ? "❌" : r.partialRead || r.errors.length > 0 ? "⚠️" : "✅";
    const failedTag = !r.ok ? " — SOURCE FAILED" : "";
    const renderTag = r.rendered ? " [rendered]" : "";
    const shellTag = r.shellDetected
      ? r.retrySkippedNoRenderer
        ? " [js-shell-suspected: no renderer configured, retry skipped]"
        : r.renderRetryFailed
          ? " [js-shell-suspected: render retry FAILED, kept first attempt]"
          : ` [js-shell-suspected: auto-rendered retry${r.renderImprovedProposalCount ? ", improved item count" : ""}]`
      : "";
    const embeddedTag = r.embeddedStateAvailable
      ? ` [embedded state available: ${r.embeddedStateAvailable.jsonLdCount} json-ld` +
        `${r.embeddedStateAvailable.hasNextData ? ", __NEXT_DATA__" : ""}` +
        `${r.embeddedStateAvailable.hasInitialState ? ", hydration state" : ""}]`
      : "";
    console.log(
      `${status} ${r.source} (${r.url}): ${r.itemsFound} item(s) found, ${r.itemsRouted} routed${failedTag}${renderTag}${shellTag}${embeddedTag}`
    );
    if (r.partialRead) console.log(`   ${r.partialRead}`);
    if (process.env.GITHUB_ACTIONS !== "true") {
      r.errors.slice(0, 3).forEach((e) => console.log(`   ✗ ${e}`));
    }
  }
  console.log("─".repeat(60));
  console.log(`\n${summary.reasonLine}`);
  if (summary.renderedSources > 0) {
    console.log(`🖥️  ${summary.renderedSources} source(s) rendered via headless Chromium.`);
  }
  if (summary.shellDetectedSources > 0) {
    console.log(
      `🕵️  ${summary.shellDetectedSources} source(s) looked like a JS shell; ` +
        `${summary.renderRetriedSources} auto-retried with a render ` +
        `(${summary.renderRetryImprovedSources} improved, ${summary.renderRetryFailedSources} failed and kept the first attempt)` +
        `${summary.renderRetrySkippedNoRendererSources > 0 ? `, ${summary.renderRetrySkippedNoRendererSources} skipped (no renderer configured)` : ""}.`
    );
  }
  if (summary.embeddedStateAvailableSources > 0) {
    console.log(
      `📦 ${summary.embeddedStateAvailableSources} source(s) had usable embedded state available (render skipped).`
    );
  }
  console.log(`${summary.failedSources || report.some(r => r.partialRead) ? "⚠️" : "✅"} ${summary.totalItemsRouted} items routed to review, ${summary.totalErrors} errors`);
}
