import type { ExtractionProposal } from "@kontourai/traverse";
import { safeExternalHref } from "@/lib/admin/safe-url";
import { DISCOVERY_ITEMS_PREFIX } from "./discovery-schema";
import { assignGlobalItemIndices, hasMixedItemIndices, MIXED_ITEM_MESSAGE } from "./traverse-item-indices";

export interface GroupedDiscoveryItem {
  name: string;
  detailUrl: string | null;
  snippet: string | null;
  excerpt: string;
  locator: string;
  nameExcerpt: string;
  nameLocator: string;
  detailUrlExcerpt: string | null;
  detailUrlLocator: string | null;
}

type Field = "name" | "detailUrl" | "snippet";
const FIELDS = new Set<Field>(["name", "detailUrl", "snippet"]);
const DEDUPE_THRESHOLD = 0.75;

function bigrams(value: string): Set<string> {
  // Keep this byte-for-byte equivalent to llm-discovery's preserved Dice
  // normalization: punctuation removal, whitespace collapse, and Set bigrams.
  const normalized = value.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  const result = new Set<string>();
  for (let index = 0; index < normalized.length - 1; index++) {
    result.add(normalized.slice(index, index + 2));
  }
  return result;
}

/** Where a quote sits in the text read: its first and last position. */
function span(locator: string): [number, number] | undefined {
  const found = /^chars:(\d+)-(\d+)$/.exec(locator);
  return found ? [Number(found[1]), Number(found[2])] : undefined;
}

function diceCoefficient(left: string, right: string): number {
  const leftBigrams = bigrams(left);
  const rightBigrams = bigrams(right);
  if (leftBigrams.size === 0 || rightBigrams.size === 0) return 0;
  let intersection = 0;
  leftBigrams.forEach((gram) => {
    if (rightBigrams.has(gram)) intersection++;
  });
  return (2 * intersection) / (leftBigrams.size + rightBigrams.size);
}

export function groupDiscoveryItems(
  proposals: ExtractionProposal[],
  finalUrl: string,
): { items: GroupedDiscoveryItem[]; warnings: string[] } {
  const filtered = proposals.filter((proposal) => {
    if (!proposal.fieldPath.startsWith(DISCOVERY_ITEMS_PREFIX)) return false;
    return FIELDS.has(proposal.fieldPath.slice(DISCOVERY_ITEMS_PREFIX.length) as Field);
  });
  if (hasMixedItemIndices(filtered)) return { items: [], warnings: [MIXED_ITEM_MESSAGE] };
  const { items: indexedProposals, chunkBoundaryIndices } = assignGlobalItemIndices(filtered);
  const groups = new Map<number, ExtractionProposal[]>();
  for (const { globalIndex, proposal } of indexedProposals) {
    const group = groups.get(globalIndex) ?? [];
    group.push(proposal);
    groups.set(globalIndex, group);
  }

  const warnings: string[] = [];
  const records: Array<{ index: number; fields: Partial<Record<Field, ExtractionProposal>> }> = [];
  for (const [index, group] of [...groups].sort((a, b) => a[0] - b[0])) {
    if (chunkBoundaryIndices.has(index)) {
      warnings.push(`items[${index}] was rebased across a traverse chunk boundary (the provider's raw pathIndices[0] restarted for a later chunk)`);
    }
    const names = group.filter(p => p.fieldPath === "items[].name");
    if (new Set(names.map(p => p.candidateValue)).size <= 1) {
      const fields: Partial<Record<Field, ExtractionProposal>> = {};
      for (const field of FIELDS) {
        const values = group.filter(p => p.fieldPath === DISCOVERY_ITEMS_PREFIX + field);
        if (new Set(values.map(p => p.candidateValue)).size > 1) {
          warnings.push(`items[${index}].${field} dropped: conflicting values for one program`);
        } else if (values.length) fields[field] = values[0];
      }
      records.push({ index, fields });
      continue;
    }
    // A provider can echo items[].name literally for every program. In that
    // case encounter order alone cannot bind a URL or snippet to a name.
    warnings.push(`items[${index}] contains several programs. Only explicitly named links were retained.`);
    for (const name of names) {
      const links = group.filter(p => {
        if (p.fieldPath !== "items[].detailUrl") return false;
        const label = p.provenance.excerpt.match(/^\[([^\]]+)\]\([^)]+\)$/)?.[1];
        if (label) {
          if (!label.includes(String(name.candidateValue))) return false;
          return !names.some(other => other.candidateValue !== name.candidateValue && label.includes(String(other.candidateValue)));
        }
        // An address quoted on its own belongs to the name it is written
        // straight after on the page: "[Name](address)".
        const named = span(name.provenance.locator);
        const linked = span(p.provenance.locator);
        return !!named && !!linked && linked[0] >= named[0] && linked[0] <= named[1] + 3;
      });
      records.push({ index, fields: { name, ...(links.length === 1 ? { detailUrl: links[0] } : {}) } });
    }
  }

  const items: GroupedDiscoveryItem[] = [];
  for (const { index, fields } of records) {
    const name = String(fields.name?.candidateValue ?? "").trim();
    const nameExcerpt = fields.name?.provenance.excerpt ?? "";
    const nameLocator = fields.name?.provenance.locator ?? "";
    if (!name || !nameExcerpt.includes(name) || !/^chars:\d+-\d+$/.test(nameLocator)) {
      warnings.push(`items[${index}] dropped: missing verified name provenance`);
      continue;
    }

    let detailUrl: string | null = null;
    let detailUrlExcerpt: string | null = null;
    let detailUrlLocator: string | null = null;
    const rawUrl = String(fields.detailUrl?.candidateValue ?? "").trim();
    if (rawUrl) {
      const linkExcerpt = fields.detailUrl?.provenance.excerpt ?? "";
      const linkLocator = fields.detailUrl?.provenance.locator ?? "";
      // The address as the page links it, or the address alone where the page has it.
      if ((linkExcerpt.includes(`](${rawUrl})`) || linkExcerpt.trim() === rawUrl) && /^chars:\d+-\d+$/.test(linkLocator)) {
        try {
          detailUrl = safeExternalHref(new URL(rawUrl, finalUrl).toString()) ?? null;
          if (detailUrl) {
            detailUrlExcerpt = linkExcerpt;
            detailUrlLocator = linkLocator;
          }
        } catch {
          detailUrl = null;
        }
      }
      if (!detailUrl) warnings.push(`items[${index}].detailUrl dropped: ungrounded, unsafe, or invalid URL`);
    }

    // The same program named twice, by a menu and by the page, is one. Two
    // entries the page links to different pages of their own are two
    // programs, however alike their names: "Nike Baseball Camp at Regis
    // University" and "Nike Basketball Camp Regis University".
    const ownPage = (link: string | null) => link?.replace(/[#?].*$/, "").replace(/\/+$/, "").toLowerCase();
    if (items.some((item) => diceCoefficient(name, item.name) >= DEDUPE_THRESHOLD &&
        !(detailUrl && item.detailUrl && ownPage(detailUrl) !== ownPage(item.detailUrl)))) continue;

    const snippet = String(fields.snippet?.candidateValue ?? "").trim();
    const snippetExcerpt = fields.snippet?.provenance.excerpt ?? "";
    const snippetLocator = fields.snippet?.provenance.locator ?? "";
    const verifiedSnippet = snippet && snippetExcerpt.includes(snippet) && /^chars:\d+-\d+$/.test(snippetLocator);
    if (snippet && !verifiedSnippet) warnings.push(`items[${index}].snippet dropped: not verbatim`);
    items.push({
      name,
      detailUrl,
      snippet: verifiedSnippet ? snippet : null,
      excerpt: verifiedSnippet ? snippetExcerpt : nameExcerpt,
      locator: verifiedSnippet ? snippetLocator : nameLocator,
      nameExcerpt,
      nameLocator,
      detailUrlExcerpt,
      detailUrlLocator,
    });
  }
  return { items, warnings };
}
