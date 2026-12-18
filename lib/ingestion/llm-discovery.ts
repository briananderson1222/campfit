/** Traverse-backed listing discovery. */
import type { ExtractionProvider } from "@kontourai/traverse";
import { parseAnySnapshotSourceRef, type FetchMode, type FetchSourceOptions, type SnapshotStore } from "@kontourai/traverse/fetch";
import { DISCOVERY_FIELD_HINTS, DISCOVERY_TARGET_SCHEMA, INTAKE_FIELD_HINTS, INTAKE_TARGET_SCHEMA } from "./discovery-schema";
import { pageIdentity, type PageIdentity } from "./page-identity";
import { NO_TEXT_STATUS, withPdfPages } from "./pdf-page";
import { invalidRowPositions, MIXED_ITEM_MESSAGE } from "./traverse-item-indices";
import { groupDiscoveryItems } from "./discovery-item-grouping";
import { describeIncompleteness, extractionIncompleteness, type ExtractionIncompleteness } from "./extraction-completeness";
import { fetchAndExtractWithRevalidation } from "./traverse-fetch-extract";
import { CAMPFIT_FETCH_USER_AGENT } from "./traverse-snapshot-store";
import { resolveExtractionChunkSize } from "./traverse-pipeline";
import { createGuardedTraverseFetchOptions, type EgressPolicyProfile } from "@/lib/security/egress-url-policy";

export interface DiscoveredCampStub {
  name: string;
  detailUrl: string | null;
  snippet: string | null;
  excerpt: string;
  locator: string;
  nameExcerpt: string;
  nameLocator: string;
  detailUrlExcerpt: string | null;
  detailUrlLocator: string | null;
  sourceUrl: string;
  sourceRef: string;
}

export interface DiscoveryResult {
  isListingPage: boolean;
  stubs: DiscoveredCampStub[];
  model: string;
  unchanged?: boolean;
  warnings?: string[];
  error?: string;
  /** Raw evidence retained for Lookout observation/event derivation. */
  proposals?: readonly import("@kontourai/traverse").ExtractionProposal[];
  sourceRef?: string;
  /** Present when the listing extraction did not read all of the page's text. */
  incomplete?: ExtractionIncompleteness;
  /** Staff intake only: who runs the page and, for a page about one camp, that camp. */
  page?: DiscoveredPage;
  /** The page shows its content only after JavaScript runs, and no browser read it. */
  needsBrowser?: boolean;
  /** The site's robots rules tell crawlers to stay away from this address. */
  refused?: boolean;
  /** The link is a file with no text to read: an image, a scanned PDF, a download. */
  noText?: boolean;
  /** Camp names the model gave that could not be matched to the page's text. */
  unverifiedNames?: number;
}

/** A name the model quoted from the page, with where it was quoted from. */
export interface QuotedName { name: string; excerpt: string; locator: string }

export interface DiscoveredPage extends PageIdentity {
  providerName?: QuotedName;
  campName?: QuotedName;
}

export interface DiscoveryOptions {
  provider: ExtractionProvider;
  store: SnapshotStore;
  mode?: FetchMode;
  fetchOptions?: FetchSourceOptions;
  revalidate?: boolean;
  maxChars?: number;
  maxProviderCalls?: number;
  maxTotalTokens?: number;
  egressProfile?: EgressPolicyProfile;
  /** Staff link intake: also ask who runs the page and whether it is one camp. */
  intake?: boolean;
}

const SHELL = "js-shell-suspected";

function quoted(proposals: readonly import("@kontourai/traverse").ExtractionProposal[], path: string): QuotedName | undefined {
  for (const proposal of proposals) {
    if (proposal.fieldPath !== path) continue;
    const name = String(proposal.candidateValue ?? "").replace(/\s+/g, " ").trim();
    const excerpt = proposal.provenance.excerpt ?? "";
    const locator = proposal.provenance.locator ?? "";
    // The same verbatim rule a listed program's name must pass.
    if (name && name.length <= 120 && excerpt.replace(/\s+/g, " ").includes(name) && /^chars:\d+-\d+$/.test(locator)) {
      return { name, excerpt, locator };
    }
  }
  return undefined;
}

export async function discoverCampsFromUrl(url: string, options: DiscoveryOptions, render = false): Promise<DiscoveryResult> {
  const model = options.provider.name;
  try {
    const result = await fetchAndExtractWithRevalidation(
      { id: `campfit-discovery:${url}`, url, contentType: "html", userAgent: CAMPFIT_FETCH_USER_AGENT, ...(render ? { render: true } : {}) },
      {
        targetSchema: options.intake ? INTAKE_TARGET_SCHEMA : DISCOVERY_TARGET_SCHEMA,
        fieldHints: options.intake ? INTAKE_FIELD_HINTS : DISCOVERY_FIELD_HINTS,
        provider: options.provider,
        store: options.store,
        mode: options.mode ?? "live-with-capture",
        prep: "markdown",
        maxContentChars: options.maxChars,
        chunkSize: resolveExtractionChunkSize(),
        // Match the established per-source traverse backstops. Callers may
        // lower either ceiling, but discovery is never silently unbounded.
        maxProviderCalls: options.maxProviderCalls ?? 40,
        maxTotalTokens: options.maxTotalTokens ?? 450_000,
        // The guard owns the request. A PDF it brings back is then read as a page.
        fetchOptions: withPdfPages((options.mode ?? "live-with-capture") === "replay"
          ? options.fetchOptions
          : createGuardedTraverseFetchOptions(options.fetchOptions, options.egressProfile ?? "storedCrawlTarget")),
      },
      options.revalidate === true,
    );

    if (result.fetch.snapshot?.notModified) {
      return { isListingPage: true, stubs: [], model, unchanged: true, warnings: result.fetch.warnings };
    }
    if (result.fetch.error || !result.fetch.snapshot) {
      // The site asks crawlers not to read this address. Retrying will not help; say why.
      const refused = result.fetch.error?.kind === "robots-denied";
      // A picture or a scanned PDF (pdf-page.ts). Another try reads the same file.
      const noText = result.fetch.error?.kind === "http-error" && result.fetch.error.status === NO_TEXT_STATUS;
      return { isListingPage: false, stubs: [], model, error: "Upstream provider request failed", ...(refused ? { refused: true } : {}), ...(noText ? { noText: true } : {}) };
    }
    // An empty JavaScript shell has nothing to read. Say so instead of
    // reporting an empty page. The caller opens it in a browser when it has one.
    const shell = !render && options.intake && [...(result.fetch.warnings ?? []), ...(result.extraction?.warnings ?? [])]
      .some((warning) => warning.startsWith(SHELL));
    if (shell) return { isListingPage: false, stubs: [], model, needsBrowser: true, warnings: result.fetch.warnings };
    if (!result.extraction) {
      return { isListingPage: false, stubs: [], model, error: "Extraction failed: no extraction result" };
    }
    if (invalidRowPositions(result.extraction)) {
      return { isListingPage: false, stubs: [], model, error: MIXED_ITEM_MESSAGE };
    }
    if (result.extraction.error) {
      return { isListingPage: false, stubs: [], model, error: "Upstream provider extraction failed" };
    }
    if (!result.sourceRef) {
      return { isListingPage: false, stubs: [], model, error: "Extraction failed: snapshot source ref missing" };
    }

    const sourceUrl = result.fetch.snapshot.url;
    const grouped = groupDiscoveryItems(result.extraction.proposals, sourceUrl);
    const incomplete = extractionIncompleteness(result.extraction);
    const stubs = grouped.items.map((item) => ({ ...item, sourceUrl, sourceRef: result.sourceRef! }));
    const page: DiscoveredPage | undefined = options.intake ? {
      ...pageIdentity(result.fetch.snapshot.body),
      providerName: quoted(result.extraction.proposals, "providerName"),
      campName: quoted(result.extraction.proposals, "campName"),
    } : undefined;
    return {
      isListingPage: stubs.length >= 2,
      stubs,
      model: result.extraction.raw?.model ?? model,
      warnings: [
        ...(result.fetch.warnings ?? []),
        ...(result.extraction.warnings ?? []),
        ...grouped.warnings,
        ...(incomplete ? [describeIncompleteness(incomplete)] : []),
      ],
      proposals: result.extraction.proposals,
      sourceRef: result.sourceRef,
      ...(incomplete ? { incomplete } : {}),
      ...(page ? { page } : {}),
      ...(options.intake ? { unverifiedNames: [...(result.extraction.warnings ?? []), ...grouped.warnings]
        .filter((warning) => /items\[\]\.name|missing verified name provenance/.test(warning)).length } : {}),
    };
  } catch (error) {
    return { isListingPage: false, stubs: [], model, error: `Discovery failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function filterNewDiscoveries(
  stubs: DiscoveredCampStub[],
  existingNames: string[],
  threshold = 0.75
): DiscoveredCampStub[] {
  return stubs.filter(stub => {
    for (const existing of existingNames) {
      if (diceCoefficient(stub.name, existing) >= threshold) return false;
    }
    return true;
  });
}

function bigrams(str: string): Set<string> {
  const s = str.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  const result = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) result.add(s.slice(i, i + 2));
  return result;
}

function diceCoefficient(a: string, b: string): number {
  const ba = bigrams(a);
  const bb = bigrams(b);
  if (ba.size === 0 || bb.size === 0) return 0;
  let intersection = 0;
  ba.forEach(gram => { if (bb.has(gram)) intersection++; });
  return (2 * intersection) / (ba.size + bb.size);
}

export interface DiscoveryObservation {
  excerpt: string;
  locator: string;
  sourceUrl: string;
  sourceRef: string;
}

export function buildDiscoveryFieldSources(stub: DiscoveredCampStub): Record<string, DiscoveryObservation> {
  if (
    !stub.excerpt
    || !/^chars:\d+-\d+$/.test(stub.locator)
    || !stub.nameExcerpt
    || !/^chars:\d+-\d+$/.test(stub.nameLocator)
    // Either scheme is verified provenance: Lookout emits forage-snapshot:
    // references since 0.3.1, while replay still produces traverse-snapshot:.
    || !parseAnySnapshotSourceRef(stub.sourceRef)
  ) {
    throw new Error(`Discovery stub "${stub.name}" lacks verified snapshot provenance`);
  }
  const nameObservation = {
    excerpt: stub.nameExcerpt,
    locator: stub.nameLocator,
    sourceUrl: stub.sourceUrl,
    sourceRef: stub.sourceRef,
  };
  if (!stub.detailUrl) return { name: nameObservation };
  if (!stub.detailUrlExcerpt || !stub.detailUrlLocator || !/^chars:\d+-\d+$/.test(stub.detailUrlLocator)) {
    throw new Error(`Discovery stub "${stub.name}" lacks verified website URL provenance`);
  }
  return {
    name: nameObservation,
    websiteUrl: {
      excerpt: stub.detailUrlExcerpt,
      locator: stub.detailUrlLocator,
      sourceUrl: stub.sourceUrl,
      sourceRef: stub.sourceRef,
    },
  };
}
