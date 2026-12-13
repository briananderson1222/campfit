/** Keep provider identity and evidence together across extraction requests. */
import { assignGlobalItemIndices, hasMixedItemIndices } from "../traverse-item-indices";
import type { ExtractionProposal } from "@kontourai/traverse";
import { AGGREGATOR_ITEMS_ARRAY_PREFIX } from "./aggregator-schema";

/** One field's proposed value with its own provenance, unchanged from `ExtractionProposal.provenance`. */
export interface AggregatorCandidateFieldValue {
  value: string;
  provenance: { excerpt: string; locator: string };
}

/** The three fields `AGGREGATOR_CANDIDATE_TARGET_SCHEMA` declares, relative to `items[].`. */
export type AggregatorCandidateFieldName = "name" | "websiteUrl" | "locale";

const FIELD_NAMES: readonly AggregatorCandidateFieldName[] = ["name", "websiteUrl", "locale"];

/**
 * One reconstructed candidate item. `name` is the only field
 * `AGGREGATOR_CANDIDATE_TARGET_SCHEMA` marks `required`, but a proposal set
 * that never emitted it is still represented here (with `name` absent) —
 * the caller (aggregator-extraction.ts)
 * decides whether a nameless item is worth enqueuing.
 */
export interface AggregatorCandidateItem {
  /** the source item index (pathIndices[0], or 0 when the model didn't index). */
  itemIndex: number;
  name?: AggregatorCandidateFieldValue;
  websiteUrl?: AggregatorCandidateFieldValue;
  locale?: AggregatorCandidateFieldValue;
}

function isAggregatorFieldName(relPath: string): relPath is AggregatorCandidateFieldName {
  return (FIELD_NAMES as readonly string[]).includes(relPath);
}

/** Withhold conflicting rows while preserving independent candidates. */
export function groupAggregatorCandidates(
  proposals: ExtractionProposal[],
  onAmbiguous?: () => void,
): AggregatorCandidateItem[] {
  if (hasMixedItemIndices(proposals)) {
    onAmbiguous?.();
    return [];
  }
  const byIndex = new Map<number, AggregatorCandidateItem>();
  const conflicts = new Set<number>();
  for (const { globalIndex: itemIndex, proposal } of assignGlobalItemIndices(proposals).items) {
    const relPath = proposal.fieldPath.slice(AGGREGATOR_ITEMS_ARRAY_PREFIX.length);
    if (!isAggregatorFieldName(relPath)) continue;
    const item: AggregatorCandidateItem = byIndex.get(itemIndex) ?? { itemIndex };
    const value = String(proposal.candidateValue).trim();
    if (item[relPath] && item[relPath].value !== value) conflicts.add(itemIndex);
    item[relPath] ??= {
      value,
      provenance: { excerpt: proposal.provenance.excerpt, locator: proposal.provenance.locator },
    };
    byIndex.set(itemIndex, item);
  }

  if (conflicts.size > 0) onAmbiguous?.();
  for (const index of conflicts) byIndex.delete(index);
  return [...byIndex.values()].sort((a, b) => a.itemIndex - b.itemIndex);
}
