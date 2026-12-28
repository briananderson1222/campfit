/**
 * traverse-extractor.ts — FULL CUTOVER wiring for @kontourai/traverse.
 *
 * Runs `extract()` against the per-item `CAMP_TARGET_SCHEMA`
 * (traverse-schema.ts), then uses `assembleItems()`
 * (traverse-item-grouping.ts) to regroup the flat proposal list — via
 * traverse 0.4.0's `ExtractionProposal.pathIndices` — into one structured
 * record PER SOURCE ITEM (per camp/course/program a listing page contains).
 * Each item's record is mapped into CampFit's existing human-review sink —
 * the `ProposedChanges` / `createProposal` contract the review UI and
 * `app/api/admin/review/[id]/approve/route.ts` already consume.
 *
 * Discipline (ADR 0003-style, unchanged from the pilot): traverse emits
 * PROPOSALS, never writes. This module converts them to `ProposedChanges`
 * and shapes `createProposal` arguments per item; it deliberately does NOT
 * call the DB itself. The caller (lib/ingestion/traverse-pipeline.ts) is
 * responsible for resolving a campId per item and performing the write
 * after human review.
 *
 * Nested-array fix (full cutover): the pilot's array proposals
 * (`"ageGroups[].minAge"`, etc.) were keyed by their raw traverse fieldPath,
 * which `app/api/admin/review/[id]/approve/route.ts`'s RELATIONS map never
 * matched (it expects bare `"ageGroups"` / `"schedules"` / `"pricing"` keys
 * whose `FieldDiff.new` is an ARRAY of full row objects) — so those pilot
 * proposals were inert on approve. This module now emits exactly that
 * bare-key, full-row-array shape, reconstructed by `assembleItems()` from
 * each item's own excerpts (no cross-band stitching), so nested proposals
 * are actually appliable.
 */

import { slugify } from "./slug";
import { rejectedRowPosition } from "./traverse-item-indices";
import { preparedTextOf, rememberPreparedText } from "./prepared-text";
import { extract } from "@kontourai/traverse";
import type {
  ExtractionProvider,
  ExtractionProposal,
  ExtractionResult,
} from "@kontourai/traverse";
import type { FieldDiff, ProposedChanges } from "@/lib/admin/types";
import { CAMP_TARGET_SCHEMA, CAMP_FIELD_HINTS, ITEM_FIELD_PATHS } from "./traverse-schema";
import { assembleItems, meanReportedConfidence, type AssembledItem } from "./traverse-item-grouping";
import { lessSpecificName } from "./plain-label";
import { sessionAges } from "./traverse-diff-inputs";
import { plainLabel, scheduleRowCitation, sessionLabel } from "./traverse-diff-inputs";
import { summarizeCoverage, type ExtractionCoverageSummary, describeIncompleteness, extractionIncompleteness, withholdListChangesFromIncompleteRun, type ExtractionIncompleteness } from "./extraction-completeness";
import { normalizeScalar, projectProvenance } from "./diff-policy";
import { compareValue } from "./lookout-diff-adapter";

export interface TraverseExtractOptions {
  /** Raw page content (html) or already-extracted text. */
  content: string;
  contentType?: "html" | "text";
  /** Stable source ref for provenance (usually the fetched/snapshot URL). */
  sourceRef: string;
  /** Any ExtractionProvider — the Anthropic adapter in prod, a stub in tests. */
  provider: ExtractionProvider;
  maxContentChars?: number;
  /**
   * Optional extra per-field hints for THIS call, merged on top of the
   * static `CAMP_FIELD_HINTS` (traverse-schema.ts) — mirrors
   * `TraversePipelineDeps.extraFieldHints` (traverse-pipeline.ts), the same
   * seam the per-camp re-crawl adapter uses to plumb admin-authored
   * `CrawlSiteHint` rows into extraction. Overlapping keys win over
   * `CAMP_FIELD_HINTS`'s defaults; never replaces them wholesale.
   */
  extraFieldHints?: Record<string, string>;
}

/**
 * Run traverse extraction for a single page against the per-item camp
 * schema. Never throws (traverse's `extract()` never throws — any stage
 * error is on `result.error` with empty proposals).
 */
export async function runTraverseExtraction(
  opts: TraverseExtractOptions
): Promise<ExtractionResult> {
  const fieldHints = opts.extraFieldHints && Object.keys(opts.extraFieldHints).length > 0
    ? { ...CAMP_FIELD_HINTS, ...opts.extraFieldHints }
    : CAMP_FIELD_HINTS;
  const result = await extract({
    content: opts.content,
    contentType: opts.contentType ?? "html",
    sourceRef: opts.sourceRef,
    targetSchema: CAMP_TARGET_SCHEMA,
    fieldHints,
    provider: opts.provider,
    maxContentChars: opts.maxContentChars,
  });
  rememberPreparedText(result, opts.content, opts.contentType ?? "html");
  return result;
}

/** Present only when reported: an unreported confidence is absent, never 0. */
function reportedConfidence(confidence: number | undefined): { confidence?: number } {
  return confidence === undefined ? {} : { confidence };
}

/** Best-effort display name for one item, for logging/anchor-camp lookup. */
export function itemDisplayName(item: AssembledItem): string {
  const name = item.scalars.name?.candidateValue;
  return typeof name === "string" && name.trim() ? name.trim() : `Untitled item ${item.itemIndex}`;
}

/**
 * Map one assembled item's fields into CampFit's `ProposedChanges` review
 * shape.
 *
 * - Scalar fields (name, description, category, …) are diffed against the
 *   current camp value: emitted only when the proposed value differs, with
 *   mode 'populate' when the current value is empty else 'update'.
 * - Nested arrays (ageGroups, schedules, pricing) are emitted under their
 *   BARE key as a full array of reconstructed rows (mode 'add_items',
 *   old: null) — the shape `approve/route.ts`'s RELATIONS handling expects.
 *
 * Every emitted `FieldDiff` carries an `excerpt` and `sourceUrl`, exactly
 * like the legacy LLM extractor's diffs, so the review UI renders
 * provenance unchanged.
 */
export function itemToProposedChanges(
  item: AssembledItem,
  current: Record<string, unknown> = {},
  sourceUrl = ""
): ProposedChanges {
  const changes: ProposedChanges = {};

  for (const scalarPath of ITEM_FIELD_PATHS) {
    const fp = item.scalars[scalarPath];
    if (!fp) continue;
    const currentVal = current[scalarPath];
    if (scalarPath === "name" && lessSpecificName(currentVal, fp.candidateValue)) continue;
    const comparison = compareValue(currentVal, fp.candidateValue, normalizeScalar);
    if (!comparison.changed || !comparison.change) continue;
    const isEmpty = currentVal === null || currentVal === undefined || currentVal === "";
    const diff: FieldDiff = {
      ...comparison.change,
      old: (comparison.change.old as FieldDiff["old"]) ?? null,
      ...reportedConfidence(fp.confidence),
      mode: isEmpty ? "populate" : "update",
      ...projectProvenance({ excerpt: fp.excerpt, sourceUrl, includeEmptyExcerpt: true, locator: fp.locator }),
    };
    changes[scalarPath] = diff;
  }

  if (item.ageGroups.length > 0) {
    changes["ageGroups"] = {
      old: null,
      new: item.ageGroups.map((ag) => ({
        label: plainLabel(ag.label),
        minAge: ag.minAge,
        maxAge: ag.maxAge,
        minGrade: ag.minGrade ?? null,
        maxGrade: ag.maxGrade ?? null,
      })),
      ...reportedConfidence(meanReportedConfidence(item.ageGroups.map((ag) => ag.confidence))),
      mode: "add_items",
      ...projectProvenance({ excerpt: item.ageGroups[0].label, sourceUrl, includeEmptyExcerpt: true, locator: item.ageGroups[0].locator }),
      rowCitations: item.ageGroups.map((row) => ({ excerpt: row.label, ...(row.locator ? { locator: row.locator } : {}) })),
    };
  }

  if (item.schedules.length > 0) {
    changes["schedules"] = {
      old: null,
      new: item.schedules.map((s) => ({
        label: s.displayLabel ?? sessionLabel(s.label, s.startDate, s.endDate),
        startDate: s.startDate,
        endDate: s.endDate,
        startTime: s.startTime,
        endTime: s.endTime,
        earlyDropOff: null,
        latePickup: null,
        ...sessionAges(s),
      })),
      ...reportedConfidence(meanReportedConfidence(item.schedules.map((s) => s.confidence))),
      mode: "add_items",
      ...projectProvenance({ excerpt: item.schedules[0].label, sourceUrl, includeEmptyExcerpt: true, locator: item.schedules[0].locator }),
      rowCitations: item.schedules.map(scheduleRowCitation),
    };
  }

  if (item.pricing.length > 0) {
    changes["pricing"] = {
      old: null,
      new: item.pricing.map((p) => ({
        label: plainLabel(p.label),
        amount: p.amount,
        unit: p.unit,
        durationWeeks: null,
        ageQualifier: null,
        discountNotes: null,
      })),
      ...reportedConfidence(meanReportedConfidence(item.pricing.map((p) => p.confidence))),
      mode: "add_items",
      ...projectProvenance({ excerpt: item.pricing[0].label, sourceUrl, includeEmptyExcerpt: true, locator: item.pricing[0].locator }),
      rowCitations: item.pricing.map((row) => ({ excerpt: row.label, ...(row.locator ? { locator: row.locator } : {}) })),
    };
  }

  return changes;
}

/**
 * Queue-ordering key for a proposal set: the mean of the confidences that
 * were reported, 2dp. Proposals without one are left out; when none reported
 * one the key is 0, the same convention as diff-engine's
 * computeOverallConfidence, so an all-unknown proposal sorts with the least
 * confident. It is an ordering key, not a confidence to display.
 */
export function overallConfidence(proposals: ExtractionProposal[]): number {
  const known = proposals.map((p) => p.confidence).filter((c): c is number => typeof c === "number");
  if (known.length === 0) return 0;
  return Math.round((known.reduce((sum, c) => sum + c, 0) / known.length) * 100) / 100;
}

export interface TraverseItemProposalRecord {
  itemIndex: number;
  itemName: string;
  sourceUrl: string;
  proposedChanges: ProposedChanges;
  overallConfidence: number;
  extractionModel: string;
  /** Full traverse audit payload for THIS item — its own proposals + shared raw/warnings. */
  rawExtraction: Record<string, unknown>;
  /** Non-fatal notes for this item (dropped/clamped proposals, positional-pairing fallback). */
  warnings: string[];
  /** The subset of `warnings` an operator must see even when no proposal is created (see AssembledItem.operatorWarnings). */
  operatorWarnings?: string[];
  /** Present when the extraction behind this record did not read all of its text. */
  incomplete?: ExtractionIncompleteness;
  /** Shared page counts, never a separate provider call per item. */
  coverage?: ExtractionCoverageSummary;
  /**
   * List fields withheld on that incomplete run (also on rawExtraction for the
   * review page). This path never fills a list in place: itemToProposedChanges
   * emits every list as `add_items` against `old: null`, so on an incomplete
   * run each one is withheld, and no populated-list marker exists here.
   */
  withheldListFields?: string[];
}

/**
 * Run `assembleItems()` over a full extraction result and shape one
 * `createProposal`-ready record PER ITEM. Does not perform the write; the
 * caller resolves a campId per item and calls `createProposal`.
 *
 * `currentByItemName` lets the caller supply each item's existing camp
 * field values (keyed by the item's display name) for scalar
 * populate-vs-update diffing; omitted/unmatched items diff against `{}`
 * (every scalar treated as 'populate').
 */
export function buildTraverseItemProposalRecords(
  result: ExtractionResult,
  opts: {
    sourceUrl?: string;
    currentByItemName?: Map<string, Record<string, unknown>>;
  } = {}
): TraverseItemProposalRecord[] {
  return prepareSweep(result).records(opts.sourceUrl ?? "", opts.currentByItemName);
}

// The writer resolves a listing by slug and source URL. Compare the whole
// page before the first write, including location fields that match the
// database and would disappear from the proposed changes.
export function prepareSweep(result: ExtractionResult) {
  const items = rejectedRowPosition(result.warnings) ? []
    : assembleItems(result.proposals, { preparedText: preparedTextOf(result) });
  const groups = new Map<string, Map<string, string>>();
  const conflicts = new Set<string>();
  for (const item of items) {
    if (item.multiProgram) continue;
    const key = slugify(itemDisplayName(item));
    if (!key) continue;
    const seen = groups.get(key) ?? new Map<string, string>();
    groups.set(key, seen);
    for (const field of ["address", "city", "state", "zip"] as const) {
      if (item.conflictingValues[field]?.length) conflicts.add(key);
      const value = item.scalars[field]?.candidateValue;
      if (typeof value !== "string" || !value.trim()) continue;
      const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");
      if (seen.has(field) && seen.get(field) !== normalized) conflicts.add(key);
      seen.set(field, normalized);
    }
  }
  const safe = items.filter(item => !item.multiProgram && !conflicts.has(slugify(itemDisplayName(item))));
  return {
    items,
    locationConflict: conflicts.size > 0,
    names: safe.map(itemDisplayName),
    records: (sourceUrl: string, current?: Map<string, Record<string, unknown>>) =>
      sweepRecords(result, safe, sourceUrl, current),
  };
}

function sweepRecords(result: ExtractionResult, items: AssembledItem[], sourceUrl: string,
  currentByItemName?: Map<string, Record<string, unknown>>): TraverseItemProposalRecord[] {
  const incomplete = extractionIncompleteness(result);
  const coverage = summarizeCoverage(result.coverage);
  return items.map((item) => {
    const itemName = itemDisplayName(item);
    const current = currentByItemName?.get(itemName) ?? {};
    const withheld = withholdListChangesFromIncompleteRun(itemToProposedChanges(item, current, sourceUrl), incomplete);
    const proposedChanges = withheld.changes;
    const operatorWarnings = [
      ...(incomplete ? [describeIncompleteness(incomplete)] : []),
      ...withheld.warnings,
      ...item.operatorWarnings,
    ];
    const extractionModel = result.raw?.model ? `traverse:${result.raw.model}` : "traverse:unknown";

    return {
      itemIndex: item.itemIndex,
      itemName,
      sourceUrl,
      proposedChanges,
      overallConfidence: overallConfidence(item.allProposals),
      extractionModel,
      rawExtraction: {
        via: "traverse",
        extractedAt: result.extractedAt,
        itemIndex: item.itemIndex,
        proposals: item.allProposals,
        raw: result.raw,
        warnings: [...(result.warnings ?? []), ...item.warnings],
        ...(result.preparedArtifact ? { preparedArtifact: result.preparedArtifact } : {}),
        ...(Object.keys(item.refusedValues).length > 0 ? { refusedValues: item.refusedValues } : {}),
        ...(Object.keys(item.conflictingValues).length > 0 ? { conflictingValues: item.conflictingValues } : {}),
        ...(item.droppedEntries.length > 0 ? { droppedEntries: item.droppedEntries } : {}),
        ...(incomplete ? { incomplete } : {}),
        ...(withheld.withheldFields.length > 0 ? { withheldListFields: withheld.withheldFields } : {}),
      },
      warnings: [...withheld.warnings, ...item.warnings],
      ...(coverage ? { coverage } : {}),
      operatorWarnings,
      ...(incomplete ? { incomplete } : {}),
      ...(withheld.withheldFields.length > 0 ? { withheldListFields: withheld.withheldFields } : {}),
    };
  });
}
