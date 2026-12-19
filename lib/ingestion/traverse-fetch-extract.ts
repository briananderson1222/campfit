import { extract, type ExtractionProvider } from "@kontourai/traverse";
import { rememberPreparedText } from "./prepared-text";
import {
  buildSnapshotSourceRef,
  fetchAndExtract,
  fetchSource,
  type FetchAndExtractOptions,
  type FetchAndExtractResult,
  type FetchSourceOptions,
  type SourceConfig,
  type Snapshot,
} from "@kontourai/traverse/fetch";

import { fingerprintSnapshotContent } from "./content-fingerprint";
import { fetchProgramPage } from "./program-page";
import { composePages } from "./source-pages";

/**
 * Opt a revalidating call into the unchanged-content check. `priorFingerprint`
 * is the fingerprint the last COMPLETE extraction of this source recorded
 * (content-fingerprint.ts), or `null` when none is on record.
 */
export interface UnchangedContentCheck {
  readonly priorFingerprint: string | null;
}

// Choose against the captured body, including a re-served 304. The provider
// identity must participate in the unchanged check as well as the extraction.
export type SnapshotProvider = (snapshot: Snapshot) => ExtractionProvider | undefined;

export type FetchAndExtractOutcome = FetchAndExtractResult & {
  /** Fingerprint of the fetched snapshot's prepared text. Present only with an {@link UnchangedContentCheck}. */
  contentFingerprint?: string;
  /** The fingerprint equals `priorFingerprint`: extraction was skipped, no provider call was made. */
  contentUnchanged?: true;
};

/**
 * Generic fetch/extract composition with the CampFit-specific decision of
 * when a fetched page needs no provider call. Browser checks use prepared text alone.
 *
 * Without `unchanged`: a trustworthy 304 returns before extraction.
 *
 * With `unchanged`: the decision is made on what the extraction would read,
 * not on the HTTP status. The snapshot (a fresh 200, or the prior body a 304
 * re-served) is fingerprinted; extraction is skipped only when that equals the
 * fingerprint of the last complete extraction. So an unchanged page whose raw
 * HTML differs on every fetch is still skipped, and a 304 against a snapshot
 * that was captured but never extracted (an earlier run that failed) is still
 * extracted instead of being skipped forever.
 */
/** Traverse's options, with how many parts of a page go to the model at a time (one unless set). */
export type FetchAndExtractInParts = FetchAndExtractOptions & { concurrency?: number };

export async function fetchAndExtractWithRevalidation(
  config: SourceConfig,
  opts: FetchAndExtractInParts,
  revalidate = false,
  unchanged?: UnchangedContentCheck,
  selectProvider?: SnapshotProvider,
  /** The listing's further pages (source-pages.ts). Read with the main page as one record. */
  morePages: readonly string[] = [],
): Promise<FetchAndExtractOutcome> {
  // A replay serves the stored record, which already holds every page.
  if (opts.mode === "replay" || (!unchanged && !morePages.length && (!revalidate || config.render))) {
    return fetchAndExtract(config, opts);
  }

  const fetchOptions: FetchSourceOptions = { ...(opts.fetchOptions ?? {}) };
  if (opts.store && fetchOptions.store === undefined) fetchOptions.store = opts.store;
  // Known listings use the native render retry before sending any text to
  // extraction. Plain source sweeps retain their existing fallback policy.
  const acquire = unchanged || morePages.length ? fetchProgramPage : fetchSource;
  // No single request can say that several pages are all unchanged.
  let fetchResult = await acquire({ ...config, revalidate: revalidate && !config.render && !morePages.length }, fetchOptions);
  if (fetchResult.snapshot && morePages.length) {
    const pages: Snapshot[] = [];
    for (const url of morePages) {
      // The same rules as the main page: robots, the egress guard, the same
      // identity. Nothing is stored for a page on its own. A further page is
      // asked for plainly first, whatever the main page needs: a PDF has
      // nothing for a browser to run, and a page that only shows a loading
      // screen is still opened in one.
      const page = await acquire({ ...config, url, revalidate: false, render: false }, { ...fetchOptions, store: undefined });
      if (!page.snapshot || page.snapshot.bodyBytes) {
        // A listing is read from all of its pages or not at all. Lists read
        // from some of them would replace what the others gave.
        const error = page.error ?? { kind: "no-snapshot" as const, message: "the page is not text" };
        return { fetch: { error: { ...error, message: `One of this camp's pages could not be read (${url}): ${error.message}` }, warnings: [...(fetchResult.warnings ?? []), ...(page.warnings ?? [])] } };
      }
      pages.push({ ...page.snapshot, url });
    }
    fetchResult = { ...fetchResult, snapshot: composePages(fetchResult.snapshot, pages) };
  }

  if ((opts.mode ?? "live") === "live-with-capture" && fetchResult.snapshot && opts.store) {
    await opts.store.put(fetchResult.snapshot);
  }
  if (!fetchResult.snapshot) return { fetch: fetchResult };

  const snapshot = fetchResult.snapshot;
  const sourceRef = buildSnapshotSourceRef(snapshot);
  if (!unchanged && snapshot.notModified) return { fetch: fetchResult, sourceRef };

  const provider = selectProvider?.(snapshot) ?? opts.provider;
  const contentFingerprint = unchanged
    ? fingerprintSnapshotContent(snapshot.bodyBytes ?? snapshot.body, snapshot.contentType, {
        targetSchema: opts.targetSchema,
        fieldHints: opts.fieldHints,
        provider: provider.name,
      })
    : undefined;
  if (unchanged && contentFingerprint !== undefined && contentFingerprint === unchanged.priorFingerprint) {
    return { fetch: fetchResult, sourceRef, contentFingerprint, contentUnchanged: true };
  }

  const extraction = await extract({
    content: snapshot.bodyBytes ?? snapshot.body,
    contentType: snapshot.contentType,
    sourceRef,
    targetSchema: opts.targetSchema,
    provider,
    fieldHints: opts.fieldHints,
    maxContentChars: opts.maxContentChars,
    prep: opts.prep,
    chunkSize: opts.chunkSize,
    chunkOverlap: opts.chunkOverlap,
    ...(opts.concurrency ? { concurrency: opts.concurrency } : {}),
    maxChunks: opts.maxChunks,
    maxProviderCalls: opts.maxProviderCalls,
    maxTotalTokens: opts.maxTotalTokens,
    pdfTextExtractor: opts.pdfTextExtractor,
    imageTextExtractor: opts.imageTextExtractor,
    // Binds the prepared-text identity to this snapshot, as traverse's own
    // `fetchAndExtract` does, so a citation check can prove which text an
    // excerpt was cut from (lib/admin/citation-text.ts).
    preparedArtifact: {
      store: opts.preparedArtifactStore,
      sourceSnapshotRef: sourceRef,
      preparationVersion: opts.preparationVersion,
    },
  });
  // Kept beside the result so session times can be placed by their line (prepared-text.ts).
  rememberPreparedText(extraction, snapshot.bodyBytes ?? snapshot.body, snapshot.contentType);
  return { fetch: fetchResult, extraction, sourceRef, ...(contentFingerprint === undefined ? {} : { contentFingerprint }) };
}
