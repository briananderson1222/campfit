import type { ExtractionProposal, ExtractionResult } from "@kontourai/traverse";
import { ITEMS_ARRAY_PREFIX } from "./traverse-schema";

export const MIXED_ITEM_MESSAGE = "The crawler left some fields without a program or row number. Check the individual program pages before retrying.";

// A rejected row can leave what looks like a complete, smaller list.
// Traverse reports malformed tool input and normalized provider proposals
// separately. Check both before any surviving row can replace stored data.
export function rejectedRowPosition(warnings?: readonly string[]): boolean {
  return warnings?.some(warning =>
    /^dropped malformed tool item at index \d+: invalid pathIndices(?:,|$)/.test(warning) ||
    /^dropped proposal for "[^"]+": invalid pathIndices$/.test(warning)
  ) ?? false;
}

// If every row was dropped, Traverse also returns its generic failure.
// Keep specific errors, such as authentication failures, actionable.
export function invalidRowPositions(result: Pick<ExtractionResult, "warnings" | "error" | "proposals">): boolean {
  if (result.error && result.error !== "no dispatched chunk returned a usable answer") return false;
  return rejectedRowPosition(result.warnings) || hasMixedItemIndices(result.proposals);
}

// Legacy responses can omit all positions. Once a request identifies items,
// assigning every stray field to item zero could mix separate programs.
export function hasMixedItemIndices(proposals: readonly ExtractionProposal[]): boolean {
  const indexedByRequest = new Map<string | undefined, boolean>();
  const indexedByList = new Map<string, boolean>();
  for (const proposal of proposals) {
    if (!proposal.fieldPath.startsWith(ITEMS_ARRAY_PREFIX)) continue;
    const request = proposal.producedBy?.requestDigest;
    const indexed = proposal.pathIndices?.[0] !== undefined;
    if (indexedByRequest.has(request) && indexedByRequest.get(request) !== indexed) return true;
    indexedByRequest.set(request, indexed);
    // A legacy provider can number programs but leave every age band
    // unnumbered. Reject a partial numbering within the same list only.
    const list = proposal.fieldPath.slice(ITEMS_ARRAY_PREFIX.length).split(".", 1)[0];
    if (!list.endsWith("[]")) continue;
    const key = JSON.stringify([request, proposal.pathIndices?.[0], list]);
    const rowIndexed = proposal.pathIndices?.[1] !== undefined;
    if (indexedByList.has(key) && indexedByList.get(key) !== rowIndexed) return true;
    indexedByList.set(key, rowIndexed);
  }
  return false;
}

const LOCATOR_START_RE = /^chars:(\d+)-\d+$/;

/** Parse the verified `"chars:<start>-<end>"` locator's start offset, or null if unparseable. */
function locatorStart(locator: string): number | null {
  const m = LOCATOR_START_RE.exec(locator);
  return m ? Number(m[1]) : null;
}

/**
 * Rebase each `items[]`-prefixed proposal's raw `pathIndices[0]` into a
 * document-global item index. Proposals are walked in their given order
 * (callers must pass `result.proposals` as-is — traverse preserves
 * chunk-then-emission order through collection/dedup).
 *
 * Different Traverse request digests always start a new group. A digest
 * identifies request content, so identical input can have the same digest.
 * For legacy proposals without a digest, use the following fallback.
 *
 * A DECREASE in the raw index alone is not a safe chunk-boundary signal on
 * its own: a provider is allowed to emit a schema-declared array's proposals
 * out of item order WITHIN one chunk (traverse's own grouping contract is
 * index-based, not emission-order-based — see the module header), which
 * looks identical to a chunk restart if only the index is watched. The
 * verified `provenance.locator` (a real offset into the shared, monotonic
 * `fullText` — see traverse's extract.js) disambiguates the two cases:
 *  - Revisiting an EARLIER item within the same chunk moves the index AND
 *    the locator backward together (both refer to earlier document
 *    content) — NOT a chunk boundary.
 *  - A genuine chunk restart moves the index backward while the locator
 *    keeps moving FORWARD (chunk 2's card content is later in `fullText`
 *    than chunk 1's, even though its own item numbering restarts at 0) —
 *    THIS is rebased.
 * A proposal whose locator cannot be parsed (should not happen post
 * normalization) is treated as "did not move the document position",
 * i.e. never itself triggers a rebase.
 *
 * Returns each proposal paired with its rebased global index, plus
 * `chunkBoundaryIndices` — the first rebased index at each inferred
 * boundary without request attribution — so callers
 * can attach a visible warning instead of rebasing silently.
 */
export function assignGlobalItemIndices(proposals: ExtractionProposal[]): {
  items: { globalIndex: number; proposal: ExtractionProposal }[];
  chunkBoundaryIndices: Set<number>;
} {
  let base = 0;
  let previousRequest: string | undefined;
  let runningMaxIndex = -1;
  let maxLocatorStart = -1;
  const items: { globalIndex: number; proposal: ExtractionProposal }[] = [];
  const chunkBoundaryIndices = new Set<number>();
  for (const p of proposals) {
    if (!p.fieldPath.startsWith(ITEMS_ARRAY_PREFIX)) continue; // schema-shape guard
    const localIndex = p.pathIndices?.[0] ?? 0;
    const thisLocatorStart = locatorStart(p.provenance.locator) ?? -1;

    const indexWentBack = localIndex < runningMaxIndex;
    const documentWentBack = thisLocatorStart < maxLocatorStart;
    const request = p.producedBy?.requestDigest;
    const attributed = request && previousRequest;
    const heuristicBoundary = !attributed && indexWentBack && !documentWentBack;
    if ((attributed && request !== previousRequest) || heuristicBoundary) {
      base += runningMaxIndex + 1;
      runningMaxIndex = -1;
      maxLocatorStart = -1;
      if (heuristicBoundary) chunkBoundaryIndices.add(base + localIndex);
    }
    previousRequest = request;
    runningMaxIndex = Math.max(runningMaxIndex, localIndex);
    maxLocatorStart = Math.max(maxLocatorStart, thisLocatorStart);
    items.push({ globalIndex: base + localIndex, proposal: p });
  }
  return { items, chunkBoundaryIndices };
}
