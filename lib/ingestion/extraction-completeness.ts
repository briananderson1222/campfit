import type {
  ExtractionCoverageEntry,
  ExtractionPartialReason,
  ExtractionResult,
} from "@kontourai/traverse";
import type { ProposedChanges } from "@/lib/admin/types";

/**
 * Why an extraction did not read and answer all of its prepared text, as
 * Traverse reports it (`ExtractionResult.partial`, and per-chunk `coverage`).
 * Since Traverse 2.0 this also covers chunk losses on a run that otherwise
 * succeeded: a provider failure on one chunk, content cut at the content cap,
 * or an answer stopped at the output cap. Such a run is not an error, but it
 * must never read as a complete one.
 *
 * Same shape as Lookout's `ProposalSetIncompleteness`, so it is passed to an
 * observation unchanged.
 */
export interface ExtractionIncompleteness {
  readonly reason: ExtractionPartialReason;
  readonly coverage?: readonly ExtractionCoverageEntry[];
}

export function extractionIncompleteness(
  result: Pick<ExtractionResult, "partial" | "coverage"> | undefined,
): ExtractionIncompleteness | undefined {
  if (!result?.partial) return undefined;
  return { reason: result.partial.reason, ...(result.coverage ? { coverage: result.coverage } : {}) };
}

/** How much of the prepared text an extraction read. `outputTruncated` counts ranges whose answer stopped at the output cap. */
export interface ExtractionCoverageSummary {
  ranges: number;
  complete: number;
  unread: number;
  outputTruncated: number;
}

export function summarizeCoverage(coverage: readonly ExtractionCoverageEntry[] | undefined): ExtractionCoverageSummary | undefined {
  if (!coverage) return undefined;
  return {
    ranges: coverage.length,
    complete: coverage.filter((entry) => entry.status === "complete").length,
    unread: coverage.filter((entry) => entry.status === "unread").length,
    outputTruncated: coverage.filter((entry) => entry.status === "output-truncated").length,
  };
}

/** Coverage ranges that were not read or whose answer was cut off. */
export function unreadRangeCount(incomplete: ExtractionIncompleteness): number {
  return (incomplete.coverage ?? []).filter((entry) => entry.status !== "complete").length;
}

/**
 * Whether any answer in the run stopped at the provider's output cap. The
 * partial reason names only the first loss, so coverage is read as well.
 */
export function hitOutputCap(incomplete: ExtractionIncompleteness): boolean {
  return incomplete.reason === "output-truncated"
    || (incomplete.coverage ?? []).some((entry) => entry.status === "output-truncated");
}

export function describeExtractionFailure(error: string, warnings: readonly string[], coverage?: readonly ExtractionCoverageEntry[]): string {
  if (error !== "no dispatched chunk returned a usable answer") return error;
  const truncated = coverage?.some(r => r.status === "output-truncated")
    || warnings.some(w => /^(?:chunk \d+\/\d+ \(chars:\d+-\d+\): )?response truncated at maxTokens/.test(w));
  const reason = truncated
    ? "The response reached its length limit."
    : coverage?.some(r => r.reason === "missing-tool-call")
      ? "The model did not submit the requested fields."
      : "The model response could not be used.";
  return `No usable answer. ${reason}`;
}

/** One line an operator can read in a crawl log or on a proposal. */
export function describeIncompleteness(incomplete: ExtractionIncompleteness): string {
  const total = incomplete.coverage?.length ?? 0;
  const unread = unreadRangeCount(incomplete);
  const ranges = total > 0 ? `: ${unread} of ${total} text range(s) not fully read` : "";
  return `extraction incomplete (${incomplete.reason})${ranges}`;
}

/**
 * On an incomplete run, withhold every list change (sessions, pricing, age
 * groups, camp types, categories). Approving a list change replaces the
 * stored list (relations are deleted and re-inserted, sessions without a
 * match are archived, tag arrays are overwritten), so a list read from part
 * of a page would delete entries that sat in unread text. Merging the read
 * entries into the live list is not safe either: labels are verbatim page
 * excerpts and dates are free text, so a live entry read back differently,
 * or a changed price or date, would be added next to the stale one. List
 * updates therefore wait for a complete run. A list proposed into an empty
 * field (`populate`) removes and duplicates nothing and is kept, as is every
 * scalar. `withheldFields` names the withheld lists and `populatedFields` the
 * lists filled from this partial read (which may be missing entries), so the
 * review page and crawl log can say so.
 */
export function withholdListChangesFromIncompleteRun(
  changes: ProposedChanges,
  incomplete: ExtractionIncompleteness | undefined,
): { changes: ProposedChanges; warnings: string[]; withheldFields: string[]; populatedFields: string[] } {
  if (!incomplete) return { changes, warnings: [], withheldFields: [], populatedFields: [] };
  const kept: ProposedChanges = {};
  const warnings: string[] = [];
  const withheldFields: string[] = [];
  const populatedFields: string[] = [];
  for (const [field, diff] of Object.entries(changes)) {
    if (Array.isArray(diff.new) && diff.mode === "populate") populatedFields.push(field);
    if (Array.isArray(diff.new) && diff.mode !== "populate") {
      withheldFields.push(field);
      warnings.push(
        `${field} change withheld: ${describeIncompleteness(incomplete)}, so entries missing from this list may sit in unread text and approving it could delete them; re-crawl, or edit manually`,
      );
      continue;
    }
    kept[field] = diff;
  }
  return { changes: kept, warnings, withheldFields, populatedFields };
}
