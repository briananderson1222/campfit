import { plainLabel } from "./plain-label";
/**
 * traverse-recrawl-adapter.ts — the per-camp traverse-backed extraction
 * adapter for RE-crawling one already-known camp (traverse-recrawl-cutover
 * plan, Task 1.3 / AC5 / AC6 / AC7, Stop-short risk 5).
 *
 * This is a DIFFERENT use case from `traverse-pipeline.ts`'s
 * `runTraversePipelineForSource` (built for `scripts/scrape.ts`'s
 * create-if-new listing sweep, which routes EVERY item a page contains,
 * diffed via `traverse-extractor.ts`'s `itemToProposedChanges`, to a sink
 * keyed by extracted item NAME). A re-crawl of one already-known,
 * already-reviewed camp must:
 *
 *  1. Target ONLY that camp's own row for "current" values — never
 *     traverse's `currentByItemNames` name-keyed whole-DB lookup, which is
 *     built for "does a camp with this extracted name already exist
 *     anywhere" (create-if-new), not "diff against the ONE camp I was asked
 *     to re-crawl". A shared listing/domain page could otherwise match (and
 *     silently overwrite) an unrelated camp by name collision.
 *  2. Produce `ProposedChanges` via `diff-engine.ts`'s `computeDiff` — the
 *     `contradictsRecentApproval` flag for changes to fields approved in the
 *     last 30 days (`fieldSources`) and the additive-vs-replace array-diff
 *     logic live there and NOWHERE in `itemToProposedChanges`, which was
 *     built for a first-pass/no-history "populate a brand new item" case.
 *     Reusing `itemToProposedChanges` here would pass type-checking (both
 *     produce `ProposedChanges`) while silently dropping that re-crawl
 *     behavior.
 *  3. Never create a new `Camp` row and never route to more than the one
 *     target camp — that's `onboard-url`'s job only.
 *
 * So this module calls the lower-level `runTraverseFetchAndAssemble`
 * (traverse-pipeline.ts) — fetch + shell-retry + per-item grouping, with NO
 * sink-routing and NO `itemToProposedChanges` diffing — then does its own
 * item SELECTION scoped to the known camp (check the selected program against the listing;
 * multi-item/shared-listing page: match by the known camp's own name among
 * that page's items, or fail loudly as ambiguous — never guess), and its own
 * diffing via the real `computeDiff`.
 *
 * Consumed by `lib/ingestion/crawl-pipeline.ts`'s extraction step
 * (crawl-pipeline.ts:277 pre-migration — the retired hand-rolled per-camp
 * extraction function that lived there, see the migration doc for its name
 * and Wave 2 rewire notes, traverse-recrawl-cutover plan Task 2.1). This
 * module does NOT perform that rewire itself; it only had to produce a
 * result shape Wave 2 could consume with a small adapter step (see
 * `TraverseRecrawlResult`'s doc for exactly what differs from the legacy
 * `LLMExtractionResult` it replaces).
 */

import { describeExtractionFailure, describeIncompleteness, withholdListChangesFromIncompleteRun, type ExtractionIncompleteness } from "./extraction-completeness";
import type { ExtractionCoverageEntry, ExtractionModelSource, ExtractionProvider } from "@kontourai/traverse";
import type { FetchMode, FetchSourceOptions, SnapshotStore } from "@kontourai/traverse/fetch";
import { primaryCampType, summerYear, type Camp, type RegistrationStatus } from "@/lib/types";

const REGISTRATION_STATUSES: readonly RegistrationStatus[] = ["OPEN", "FULL", "WAITLIST", "CLOSED", "COMING_SOON", "UNKNOWN"];
import type { ProposedChanges } from "@/lib/admin/types";
import { runTraverseFetchAndAssemble, type TraverseCampFetchResult } from "./traverse-pipeline";
import { venueHeading, venueProgramProvider, completeVenueProgram } from "./venue-programs";
import { sentWithFacts, supportedFacts, unindexedPath } from "./fact-scope";
import { providerHeading, sectionReader, venueReader } from "./program-headings";
import { unreadDatesNote } from "./unread-dates";
import { completeProgramAges, priorGuideProvider } from "./prior-guide-provider";
import { itemDisplayName } from "./traverse-extractor";
import { feeTierName, type AssembledItem } from "./traverse-item-grouping";
import { sessionForFee } from "@/lib/admin/fee-session";
import { assembledItemToDiffInputs } from "./traverse-diff-inputs";
import { computeDiff, computeOverallConfidence } from "./diff-engine";
import { isTrainingProgram } from "./evidence-scope";
import { withholdDecidedChanges, type DecidedFieldSource, type KeptField } from "./decided-changes";
import type { IngestionSourceConfig } from "./sources";
import { pageAt } from "./page-openings";
import { readingPagesApart } from "./pages-apart";
import { partsAtOnce, readInPartsTimeMs, readTimeMs } from "./response-budget";
import { askingAgainWhenUnanswered } from "./ask-again";
import { MAX_MORE_PAGES, pageKey } from "@/lib/admin/more-pages-input";


export interface TraverseRecrawlOptions {
  /** the known camp's id. The adapter targets ONLY this camp — it never creates a new `Camp` row and never writes/proposes for any other camp, even when the page it fetches lists several. */
  campId: string;
  /** the known camp's current `websiteUrl` — the page fetched. */
  websiteUrl: string;
  /**
   * the known camp's current `name` — used ONLY to disambiguate which item
   * on a multi-item/shared-listing page corresponds to THIS camp (a local,
   * single-page string comparison). This is deliberately NOT the same thing
   * as traverse's `currentByItemNames` (a whole-DB slug lookup keyed by the
   * EXTRACTED name) — see this module's file doc / Stop-short risk 5.
   */
  campName: string;
  /** A provider page already linked to several listings needs a positive name match. */
  sharedPage?: boolean;
  /**
   * The camp's further pages (`Camp.morePages`, source-pages.ts), read with
   * the main page as one record. `shared` is true for a page another listing
   * also uses: there, only a program named like this camp is this camp's.
   */
  morePages?: readonly { url: string; shared?: boolean }[];
  catalog?: boolean;
  /**
   * Early scheduled recheck: ask only for these review facts and propose
   * nothing else, including identity. Never combined with `catalog` or a
   * reviewed deterministic reader.
   */
  facts?: readonly string[];
  responseLimit?: number;
  /**
   * Read the page in parts of at most this many characters. Set only after
   * the whole page's answer was cut off at the largest limit, or did not
   * come in the time a read is given: a dense page needs more answers, not
   * a longer one.
   */
  partSize?: number;
  /** Only within one refresh, never between jobs. */
  pageCache?: Map<string, TraverseCampFetchResult>;
  /** the known camp's full current row — `computeDiff`'s `current` (old-value diffing / populate-vs-update). */
  current: Camp;
  /** the known camp's `fieldSources` — `computeDiff` flags changes to fields approved in the last 30 days. */
  fieldSources?: Record<string, DecidedFieldSource>;
  /** Fields a reviewer kept the listing's value for, and the page text they were shown (`Camp.reviewKept`). */
  reviewKept?: Record<string, KeptField>;
  /**
   * Admin-authored `CrawlSiteHint` rows for this camp's domain, already
   * fetched by the caller (mirrors `crawl-pipeline.ts`:269-274's legacy
   * per-domain hint fetch, preserved unchanged there) — merged into the
   * extraction call's `fieldHints` via `TraversePipelineDeps.extraFieldHints`
   * (traverse-pipeline.ts, Task 1.2). Freeform strings, not tied to one
   * field path, so each is passed through under a synthetic
   * `site-hint-<n>` key — traverse renders every `fieldHints` entry as a
   * `- <key>: <hint>` prompt line regardless of whether the key is a real
   * schema path (see `@kontourai/traverse/anthropic`'s `hintLines`
   * construction), so this is a legitimate, if unconventional, use of the
   * seam.
   */
  siteHints?: string[];
  /**
   * Ceilings on this ONE re-crawl's fetch+extract call, forwarded to
   * `runTraverseFetchAndAssemble`'s `TraversePipelineDeps.maxProviderCalls`/
   * `.maxTotalTokens` (traverse-pipeline.ts) — same real, non-unbounded
   * defaults apply when left unset (see
   * `DEFAULT_MAX_PROVIDER_CALLS_PER_SOURCE`/
   * `DEFAULT_MAX_TOTAL_TOKENS_PER_SOURCE`'s docs there); set explicitly only
   * to override for one re-crawl.
   */
  maxProviderCalls?: number;
  maxTotalTokens?: number;
  /**
   * The target camp's community's known neighborhood names (e.g. from
   * `CommunityNeighborhood` rows for the camp's `communitySlug`), fetched by
   * the caller (mirrors `crawl-pipeline.ts`'s pre-Wave-2 legacy neighborhoods
   * query, restored here — Wave 2 gap (a) closure). Rendered as a dedicated
   * `items[].neighborhood` field hint (via `extraFieldHints`, Task 1.2's
   * seam) — NOT folded into the generic `site-hint-<n>` keys above, since
   * this constrains one specific field the same way the retired
   * `llm-provider.ts` `buildPrompt`'s `nbhdRule` did:
   * `` `- neighborhood must be one of these known Denver neighborhoods or
   * null if not found: <list>` `` (captured verbatim before deletion; see
   * {@link neighborhoodFieldHint}). Community-scoped here rather than
   * Denver-hardcoded, since the adapter itself has no community context —
   * the caller passes whichever community's neighborhoods apply to this
   * camp.
   */
  neighborhoods?: string[];
  provider: ExtractionProvider;
  /** Shared by every model call for this camp, including a render retry. */
  extractionTimeoutMs?: number;
  store: SnapshotStore;
  /** fetch mode; default "live-with-capture" (prod). Tests pass "replay" or inject `fetchOptions.fetch`. */
  mode?: FetchMode;
  /** injectable fetch/time seams — network-free tests. */
  fetchOptions?: FetchSourceOptions;
  maxContentChars?: number;
  log?: (msg: string) => void;
  now?: () => number;
  /**
   * The known camp's `Provider.requiresRender` (migration 019,
   * campfit#53 spa-ingestion) — sets `IngestionSourceConfig.render` on the
   * `SourceConfig` this adapter builds (previously always unset — the exact
   * "dead config" gap the orchestrator flagged). No `renderImpl` is added
   * here: this adapter is called from EVERY Vercel recrawl route today (see
   * `crawl-pipeline.ts`'s camp-strategy call site), none of which configure
   * one — a `requiresRender: true` camp's recrawl therefore fails closed
   * with traverse's typed `invalid-config` FetchError (AC6), never a crash,
   * never a silently-served empty-shell fetch presented as success.
   */
  requiresRender?: boolean;
  /**
   * Fingerprint recorded by this camp's last COMPLETE extraction
   * (`Camp.lastExtractedContentDigest`), or null/absent when none is on record.
   * When the fetched page's prepared text has the same fingerprint, extraction
   * is skipped and the result is `contentUnchanged`.
   */
  priorContentFingerprint?: string | null;
  /**
   * A reviewer asked for this crawl (the recrawl button). Nothing is withheld
   * as already decided: the reviewer is asking the question again.
   */
  askAgain?: boolean;
}

/**
 * Result of {@link runTraverseRecrawlForCamp}. NOT byte-identical to the
 * legacy `LLMExtractionResult` (`lib/admin/types.ts`) it replaces at
 * `crawl-pipeline.ts:277` — this adapter already runs `computeDiff` itself
 * (see the file doc for why), so it hands back `proposedChanges` directly
 * instead of `{extracted, confidence, excerpts}` for the caller to diff.
 * Wave 2 (traverse-recrawl-cutover plan, Task 2.1) needs a small shape
 * adapter at the call site: skip its own inline `computeDiff` call, use
 * `result.proposedChanges` as-is, and pass `result.rawExtraction` straight
 * through to `createProposal` (already an object — no `JSON.parse` step like
 * legacy's `rawResponse` string needed).
 */
export interface TraverseRecrawlResult {
  ok: boolean;
  /**
   * `true` ONLY when a conditional-GET recrawl (campfit#77) found the page
   * UNCHANGED: the plain-HTTP fetch sent `If-None-Match`/`If-Modified-Since`
   * from the prior snapshot and got a trustworthy `304`, so traverse re-served
   * the byte-identical prior snapshot and this adapter returned BEFORE item
   * selection / `computeDiff` / any provider call. `ok: true` with empty
   * `proposedChanges`, `providerCalls: 0`, `tokensUsed: null`, `itemCount: 0`,
   * and `matchedItemName: null`. The caller (`crawl-pipeline.ts`) records crawl
   * freshness (`lastCrawledAt`) and skips proposal creation + provider matching.
   * Absent (never `false`) on a changed `200`, a fetch/extraction failure, or an
   * item-selection failure.
   */
  notModified?: boolean;
  /**
   * `true` when the fetched page's prepared text is the text this camp's last
   * complete extraction already read (see content-fingerprint.ts): no provider
   * call, no diff, no proposal. Set on a 200 whose raw HTML merely differs in
   * per-request noise, and together with `notModified` on a 304 whose
   * re-served body matches. The caller treats it exactly like `notModified`.
   */
  contentUnchanged?: boolean;
  /**
   * Fingerprint of the prepared text this crawl fetched. The caller stores it
   * as the camp's `lastExtractedContentDigest` only when the extraction was
   * complete (`ok` and not `incomplete`).
   */
  contentFingerprint?: string;
  /** Whether the reported model id came from the provider or is the configured id. */
  modelSource?: ExtractionModelSource;
  /** Counts over the prepared-text ranges this extraction covered; present for every extraction, complete or not. */
  coverage?: ExtractionCoverageSummary;
  /**
   * The bytes were unchanged, but first Lookout enablement replayed the exact
   * snapshot and found DB-current review changes. The crawl pipeline records
   * crawl freshness once and still delivers proposedChanges to review.
   */
  unchangedFreshness?: boolean;
  /**
   * null on success; a stable, kind-tagged reason string on failure.
   * Fetch/extraction failures reuse traverse's own `${kind}: ${message}`
   * convention (`fetchError`/`extractionError` off `TraverseCampFetchResult`)
   * unchanged; item-selection failures this module adds are prefixed
   * `traverse-recrawl:<reason>:` (`no-items` / `ambiguous-multi-item`) so
   * `crawl-failures-table.tsx`'s classifier (Task 2.2, Wave 2) can key off a
   * stable vocabulary instead of collapsing everything into OTHER.
   */
  error: string | null;
  /**
   * The registration status the camp's own pages stated in this read, when
   * they stated one for the current season. An observation, not a change:
   * it is recorded even when it matches the listing, so families can see
   * when CampFit last saw it.
   */
  seenRegistration?: RegistrationStatus;
  /** Every half day on the provider's booking calendar, when it only adds to the listing (holiday-calendar.ts). */
  calendarSessions?: import('./holiday-calendar').HolidaySession[];
  /** The booking feed those sessions were read from, when it is not the provider page itself. */
  calendarSource?: { url: string; hash: string };
  proposedChanges: ProposedChanges;
  overallConfidence: number;
  /** `traverse:<model>` — mirrors `traverse-extractor.ts`'s `extractionModel` convention. */
  model: string;
  /** full audit payload for `createProposal`'s `rawExtraction` column — already a plain object, not a JSON string. */
  rawExtraction: Record<string, unknown>;
  /** The matched item's operator-facing notes (AssembledItem.operatorWarnings); the crawl pipeline copies them into the run's camp log. */
  operatorWarnings?: string[];
  preparedCharacters?: number;
  calendarWarning?: string;
  scheduleDocuments?: string[];
  /**
   * Present when the extraction did not read all of the page's text (see
   * `TraversePipelineSourceResult.incomplete`). List changes that could
   * remove entries are withheld from `proposedChanges` on such a run.
   */
  incomplete?: ExtractionIncompleteness;
  /** List fields withheld on an incomplete run (see extraction-completeness.ts). */
  withheldListFields?: string[];
  /** Empty list fields filled from an incomplete run; they may be missing entries. */
  populatedListFields?: string[];
  /** Fields read differently but not proposed, because a reviewer approved them from this same page text. */
  notProposedAgain?: string[];
  /** display name of the item traverse matched to this camp. Null on a no-items/ambiguous failure (nothing was matched). */
  matchedItemName: string | null;
  /** how many items traverse grouped out of the page (1 on a normal single-camp page; >1 on a shared listing page). */
  itemCount: number;
  /** traverse snapshot provenance (see traverse-snapshot-store.ts) — present whenever the fetch captured a snapshot, even on an extraction failure. */
  snapshot: { ref: string | null; bodyHash: string | null };
  /**
   * `ExtractionResult.totalTokensUsed` (traverse 0.8.0) — summed across
   * every chunk's successful provider call for this camp's page. `null`
   * only when there was no extraction at all (fetch failure). See
   * traverse-pipeline.ts's `TraversePipelineSourceResult.tokensUsed` doc for
   * why this is `totalTokensUsed`, not the pre-0.8.0 `raw.tokensUsed`.
   */
  tokensUsed: number | null;
  /** `ExtractionResult.providerCalls` (traverse 0.8.0) — calls issued for this camp's page (one per chunk); `0` on a no-extraction failure. */
  providerCalls: number;
  latencyMs: number;
  warnings: string[];
}

/** Freeform `CrawlSiteHint.hint` strings aren't tied to one field path — pass each through under a synthetic key (see `TraverseRecrawlOptions.siteHints`'s doc). */
function siteHintsToFieldHints(siteHints: string[] | undefined): Record<string, string> | undefined {
  if (!siteHints || siteHints.length === 0) return undefined;
  const out: Record<string, string> = {};
  siteHints.forEach((hint, i) => {
    const trimmed = hint.trim();
    if (trimmed) out[`site-hint-${i}`] = trimmed;
  });
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Restores the retired `llm-provider.ts` `buildPrompt`'s neighborhood
 * enum-constraint (`nbhdRule`) via the `items[].neighborhood` field-hint key
 * (traverse-recrawl-cutover Wave 2 gap (a) closure) — the legacy wording,
 * captured before deletion, was:
 * `- neighborhood must be one of these known Denver neighborhoods or null if
 * not found: <comma-joined list>`. Kept community-scoped (not
 * Denver-hardcoded) since the caller supplies whichever community's
 * `CommunityNeighborhood` rows apply to the target camp — see
 * `TraverseRecrawlOptions.neighborhoods`'s doc.
 */
function neighborhoodFieldHint(neighborhoods: string[] | undefined): string | undefined {
  if (!neighborhoods || neighborhoods.length === 0) return undefined;
  return `neighborhood must be one of these known neighborhoods, or null if not found: ${neighborhoods.join(", ")}`;
}

/**
 * Merges `siteHints` (synthetic `site-hint-<n>` keys) and the neighborhood
 * enum-constraint (`items[].neighborhood` key) into one `extraFieldHints`
 * object for `runTraverseFetchAndAssemble` — both AUGMENT
 * `CAMP_FIELD_HINTS`'s static defaults (Task 1.2's merge seam), never
 * replace them.
 */
function buildExtraFieldHints(opts: TraverseRecrawlOptions): Record<string, string> | undefined {
  const out: Record<string, string> = { ...(siteHintsToFieldHints(opts.siteHints) ?? {}) };
  const nbhdHint = neighborhoodFieldHint(opts.neighborhoods);
  if (nbhdHint) out["items[].neighborhood"] = nbhdHint;
  return Object.keys(out).length > 0 ? out : undefined;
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

/** Same normalization discipline as the domain-name-generation helpers in crawl-pipeline.ts, kept local here to avoid importing FROM crawl-pipeline.ts (which imports this module after the Wave 2 rewire — a cross-import back would be circular). */
function normalizeItemName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// A long single-program page can repeat the heading in a later chunk.
// Never join facts across calls or collapse two records from the same call.
function singleProgramWithRepeatedHeading(items: AssembledItem[]): AssembledItem | undefined {
  const requests = new Set<string>();
  const name = items[0].scalars.name?.candidateValue;
  if (typeof name !== "string" || !name.trim()) return;
  let program: AssembledItem | undefined;
  for (const item of items) {
    const request = item.allProposals[0]?.producedBy?.requestDigest;
    if (!request || requests.has(request) || item.multiProgram || item.scalars.name?.candidateValue !== name ||
        item.allProposals.some(p => p.producedBy?.requestDigest !== request)) return;
    requests.add(request);
    if (item.allProposals.some(p => p.fieldPath !== "items[].name")) {
      if (program) return;
      program = item;
    }
  }
  return program;
}

const sameRow = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A name's words for comparison: no year, and "Camps" the same as "Camp". */
function nameWords(name: string): string[] {
  return normalizeItemName(name).split(" ")
    .filter(word => word && !/^(19|20)\d\d$/.test(word))
    .map(word => word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);
}

/**
 * A camp's own page often comes back as several items that are all this camp:
 * the same heading read once per part of a long page, or the camp's named
 * sessions and grade bands ("Winter Camp A", "3rd-5th Grades | Junior Chef
 * Summer Camp"). On a page no other listing uses, those are one camp. Returns
 * it, or nothing when no item carries this camp's whole name and the page
 * does not list numbered sessions. Items with another program's name are
 * left out.
 *
 * Rows stay whole: a session keeps its own dates and hours, an age band its
 * own limits, a price its own unit. A named session keeps its name as its
 * label. A detail the items state differently is taken only when they are
 * the same heading read in parts, where the first statement on the page
 * stands. Between named sessions it is left out and listed for the reviewer.
 */
export function combineOwnPageItems(items: AssembledItem[], campName: string): AssembledItem | undefined {
  const target = nameWords(campName);
  if (!target.length) return;
  const everyNamed = items.filter(item => typeof item.scalars.name?.candidateValue === "string" && !item.scalars.name.refused);
  const own = (name: string[]) => name.join(" ") === target.join(" ");
  const carries = (name: string[]) => ` ${name.join(" ")} `.includes(` ${target.join(" ")} `);
  // "Session 1A", "Week 3", "Session 2 (A+B)": a session of whatever camp the page is about.
  const session = (item: AssembledItem) => /^(?:session|week|wk|term|block)\s*#?\s*\d+[a-z]?(?:\s*\([^)]*\))?$/i.test(String(item.scalars.name!.candidateValue).trim());
  // Sessions may go by a number alone. An item with any other name is
  // another program and is left out, as it is when one item matches the
  // listing exactly.
  const numberedSessions = everyNamed.filter(session);
  // A page of numbered sessions is this camp's dates page even when no item
  // repeats the camp's name, so long as it gives at least two of them.
  if (!everyNamed.some(item => carries(nameWords(String(item.scalars.name!.candidateValue)))) && numberedSessions.length < 2) return;
  const named = everyNamed.filter(item => session(item) || carries(nameWords(String(item.scalars.name!.candidateValue))));
  if (named.length < 2 || named.some(item => item.multiProgram)) return;
  if (named.some(item => isTrainingProgram(String(item.scalars.name!.candidateValue)) !== isTrainingProgram(campName))) return;
  const words = named.map(item => nameWords(String(item.scalars.name!.candidateValue)));
  const repeated = words.every(own);

  const first = named[0];
  const scalars: AssembledItem["scalars"] = {};
  const conflictingValues: AssembledItem["conflictingValues"] = {};
  const fields = new Set(named.flatMap(item => Object.keys(item.scalars))) as Set<keyof AssembledItem["scalars"]>;
  for (const field of fields) {
    const stated = named.map(item => item.scalars[field]).filter((value): value is NonNullable<typeof value> => !!value && !value.refused);
    if (!stated.length) continue;
    if (field === "name") {
      const exact = named.find((_, index) => own(words[index]))?.scalars.name;
      if (exact) scalars.name = exact;
      continue;
    }
    const agreed = stated.every(value => sameRow(value.candidateValue, stated[0].candidateValue));
    if (agreed || repeated) scalars[field] = stated[0];
    else conflictingValues[field] = [...new Set(stated.map(value => String(value.candidateValue)))];
  }
  for (const item of named) {
    for (const [field, values] of Object.entries(item.conflictingValues)) {
      conflictingValues[field] = [...new Set([...(conflictingValues[field] ?? []), ...values])];
      delete scalars[field as keyof AssembledItem["scalars"]];
    }
  }
  const union = <Row>(rows: Row[][]) => rows.flat().filter((row, index, all) => all.findIndex(other => sameRow(other, row)) === index);
  // The same session or fee read from two parts of the page is one. Where it was quoted from does not matter.
  const once = <Row>(rows: Row[], what: (row: Row) => unknown) => rows.filter((row, index) => rows.findIndex(other => sameRow(what(other), what(row))) === index);
  // A list one item could not read in full would replace the listing's whole
  // list on approval. Leave such a list out, as a single item would.
  const withheld = (pattern: RegExp) => named.some(item => item.operatorWarnings.some(warning => pattern.test(warning)));
  // A named session's one grade or age band is that session's ("Session 1A
  // ... 2nd - 6th"), when every named session states exactly one and they
  // differ. The camp's age groups are proposed as they always were.
  const bandOf = (item: AssembledItem) => item.ageGroups.length === 1 ? item.ageGroups[0]! : undefined;
  const bandKey = (band: AssembledItem["ageGroups"][number]) => JSON.stringify([band.minGrade ?? null, band.maxGrade ?? null, band.minAge, band.maxAge]);
  const sessionsNamed = named.filter((item, index) => !own(words[index]) && session(item));
  const ownBands = !repeated && sessionsNamed.length >= 2 && sessionsNamed.every(item => bandOf(item) && item.schedules.length > 0) &&
    new Set(sessionsNamed.map(item => bandKey(bandOf(item)!))).size > 1;
  const withBand = (item: AssembledItem, row: AssembledItem["schedules"][number]) => {
    const band = ownBands && sessionsNamed.includes(item) ? bandOf(item) : undefined;
    if (!band) return row;
    return {
      ...row,
      ...(band.minGrade != null && band.maxGrade != null ? { minGrade: band.minGrade, maxGrade: band.maxGrade } : {}),
      ...(band.minAge != null && band.maxAge != null ? { minAge: band.minAge, maxAge: band.maxAge } : {}),
    };
  };
  const sessions = named.map((item, index) => item.schedules.map(row => withBand(item,
    repeated || row.displayLabel || own(words[index]) ? row : { ...row, displayLabel: String(item.scalars.name!.candidateValue).trim() })));
  // A named session whose dates were not read leaves the list short without
  // saying so. A short list would replace the listing's sessions on approval,
  // so it may only fill a listing that has none.
  // On a page of numbered sessions, an item that only names the camp is its heading, not a session.
  const heading = (item: AssembledItem) => numberedSessions.length >= 2 && !session(item);
  // A page may state a session twice: in a list, and again in a table under
  // it. The two come back as two items of one name. When the dates of one
  // could not be read, the session is not missing: the other gave it. Only
  // when every date the unread one gave is a date of that session.
  const statedAgain = (item: AssembledItem) => {
    const gave = item.refusedValues.schedules ?? [];
    const name = normalizeItemName(String(item.scalars.name!.candidateValue));
    const days = new Set(named.filter(other => other !== item && normalizeItemName(String(other.scalars.name!.candidateValue)) === name)
      .flatMap(other => other.schedules.flatMap(row => [row.startDate, row.endDate])));
    return gave.length > 0 && gave.every(day => days.has(day)) ? named.find(other => other !== item && other.schedules.length > 0
      && normalizeItemName(String(other.scalars.name!.candidateValue)) === name) : undefined;
  };
  const dateless = (item: AssembledItem) => !item.schedules.length && !item.partialSchedules?.length;
  const unread = !repeated && named.some(item => !heading(item) && dateless(item) && !statedAgain(item));
  const partial = unread || named.some(item => item.partialSchedules?.length);
  // A fee under a named session is that session's. Fees read under only some
  // of the sessions are a short list, and approving it would replace the
  // listing's fees with it. A session stated twice is one session, and its
  // fees are the ones beside the dates that were read, when any are.
  const sessionItems = named.filter(item => !heading(item) && !(dateless(item) && statedAgain(item)));
  const priced = sessionItems.filter(item => item.pricing.length).length;
  const shortFees = !repeated && priced > 0 && priced < sessionItems.length;
  const note = repeated
    ? `The page gave this camp's details in ${named.length} parts. They were combined. Check each value against the page.`
    : `The page lists ${named.length} named sessions of this camp: ${named.map(item => String(item.scalars.name!.candidateValue).trim()).join(", ")}. Each became a session. Check each one against the page.`;
  return {
    ...first,
    scalars,
    conflictingValues,
    // The same age range stated in three parts of a page is one age range.
    ageGroups: withheld(/^(Eligibility|Age group) change withheld/) ? [] : named.flatMap(item => item.ageGroups)
      .filter((row, index, all) => all.findIndex(other => sameRow(
        [other.minAge, other.maxAge, other.minGrade ?? null, other.maxGrade ?? null],
        [row.minAge, row.maxAge, row.minGrade ?? null, row.maxGrade ?? null])) === index),
    schedules: partial || withheld(/^(Schedule|sessions) change withheld/) ? []
      : once(union(sessions), row => [row.displayLabel ?? plainLabel(row.label), row.startDate, row.endDate, row.startTime, row.endTime]),
    ...(partial ? { partialSchedules: union(named.map((item, index) => item.partialSchedules ?? sessions[index])) } : {}),
    // A fee under a named session is that session's fee. Say whose it is,
    // and which of its rates it is ("Session 1A · Standard" for "$4000 Standard").
    pricing: shortFees || withheld(/pric\w* (change )?withheld/i) ? [] : once(union(named.map((item, index) => (dateless(item) && statedAgain(item)?.pricing.length ? [] : item.pricing).map(row =>
      repeated || row.displayLabel || own(words[index]) ? row : { ...row, displayLabel: `${String(item.scalars.name!.candidateValue).trim()} · ${feeTierName(row.label) || plainLabel(row.label)}`.slice(0, 160) }))),
      row => [row.displayLabel ?? plainLabel(row.label), row.amount, row.unit]),
    // A type or category named in three parts of the page is still one.
    // Named sessions may differ in kind, so theirs are joined. The same camp
    // read in several parts is one camp: the first part that says what kind
    // it is stands, as it does for the camp's other details. A later part
    // of a long page is more often a guess from a line about something else.
    campTypes: repeated ? named.find(item => item.campTypes.length)?.campTypes ?? [] : once(union(named.map(item => item.campTypes)), row => row.value),
    categories: repeated ? named.find(item => item.categories.length)?.categories ?? [] : once(union(named.map(item => item.categories)), row => row.value),
    refusedValues: Object.assign({}, ...named.map(item => item.refusedValues)),
    droppedEntries: [...named.flatMap(item => item.droppedEntries), note],
    operatorWarnings: [...new Set([...named.flatMap(item => item.operatorWarnings),
      ...(ownBands ? ["Each named session's own grades or ages were read under its name. Check them against the page."] : []),
      ...(unread ? ["sessions change withheld: the dates of at least one named session on the page could not be read."] : []),
      ...(shortFees ? [`pricing change withheld: a fee was read under ${priced} of the ${sessionItems.length} named sessions on the page, so the list is short and approving it could delete the others. Check each session’s fee on the page.`] : [])])],
    warnings: [...new Set(named.flatMap(item => item.warnings))],
    allProposals: named.flatMap(item => item.allProposals),
  };
}

/**
 * A page's menu lists every program the provider runs, and each entry comes
 * back as an item: a name, a link, sometimes a category. One of them has this
 * camp's own name, so it matched the listing exactly, while the program on
 * the page, headed "Dream Big Baseball Camp – August", went unread.
 *
 * When the matched item gives no session, fee or age band, exactly one item
 * on the page does, and that item's name contains the camp's, the two are the
 * same camp read in two places. Returns them joined, the matched item's
 * statements standing where they differ, or nothing.
 */
function programBehindMention(items: AssembledItem[], mention: AssembledItem, names: string[]): AssembledItem | undefined {
  const dated = (item: AssembledItem) =>
    item.schedules.length + (item.partialSchedules?.length ?? 0) + item.pricing.length + item.ageGroups.length > 0;
  if (dated(mention) || mention.multiProgram || !mention.scalars.name || mention.scalars.name.refused) return;
  const programs = items.filter(dated);
  if (programs.length !== 1 || programs[0].multiProgram) return;
  const name = programs[0].scalars.name;
  if (!name || name.refused || typeof name.candidateValue !== "string" || typeof mention.scalars.name.candidateValue !== "string") return;
  if (isTrainingProgram(name.candidateValue) !== isTrainingProgram(mention.scalars.name.candidateValue)) return;
  const words = ` ${nameWords(name.candidateValue).join(" ")} `;
  if (!names.some(target => nameWords(target).length > 0 && words.includes(` ${nameWords(target).join(" ")} `))) return;
  return combineOwnPageItems(
    [mention, { ...programs[0], scalars: { ...programs[0].scalars, name: mention.scalars.name } }],
    mention.scalars.name.candidateValue,
  );
}

/** Where a quote starts in the prepared page, from its `chars:` locator. */
function startsAt(locator: string | undefined): number | undefined {
  const match = /^chars:(\d+)-\d+$/.exec(locator ?? "");
  return match ? Number(match[1]) : undefined;
}

/**
 * A long page is read in parts. A part with no heading of its own, such as
 * the dates and fees further down a camp's page, still comes back as an item,
 * named after whatever the model found there: the organisation, or a heading
 * below the dates. Its name is quoted from below its own sessions and fees,
 * so it is not their heading. The nearest program heading above them is the
 * one at the top of the page.
 *
 * On a page no other listing uses, returns the first program on the page
 * joined with the sessions, fees and age bands of every such part. Nothing
 * else a headless part says is taken: its description and links may be about
 * whatever it was named after. Returns nothing unless every other item is a
 * headless part read in a different request from the first program.
 */
export function joinHeadlessParts(items: AssembledItem[]): AssembledItem | undefined {
  if (items.length < 2 || items.some(item => item.multiProgram)) return;
  const placed = items.map(item => ({
    item,
    // No name at all is no heading either.
    at: startsAt(item.scalars.name && !item.scalars.name.refused ? item.scalars.name.locator : undefined),
    part: item.allProposals[0]?.producedBy?.requestDigest,
  }));
  const [program] = placed.filter(entry => entry.at !== undefined).sort((a, b) => a.at! - b.at!);
  if (!program?.part || typeof program.item.scalars.name!.candidateValue !== "string") return;
  const rest = placed.filter(entry => entry !== program);
  const under = (entry: typeof program) => (row: { locator: string }) => {
    const at = startsAt(row.locator);
    return at !== undefined && at > program.at! && (entry.at === undefined || at < entry.at);
  };
  for (const entry of rest) {
    const rows = [...entry.item.schedules, ...(entry.item.partialSchedules ?? []), ...entry.item.pricing];
    if (!entry.part || entry.part === program.part || !rows.length || !rows.every(under(entry))) return;
  }
  return combineOwnPageItems(
    [program.item, ...rest.map(entry => ({
      ...entry.item,
      scalars: { name: program.item.scalars.name },
      conflictingValues: {},
      ageGroups: entry.item.ageGroups.filter(under(entry)),
      campTypes: [],
      categories: [],
    }))],
    program.item.scalars.name!.candidateValue,
  );
}

/**
 * A camp's season is often one grid: sessions across the top and, down the
 * side, the ways to attend it, by grade or by interest, each with its price.
 * Every row comes back as an item of its own ("Rishonim", "Shai Sports"),
 * none named like the listing. They are not separate camps. The page's own
 * title says whose grid it is.
 *
 * On a page no other listing uses, whose title or main heading contains every
 * word of the camp's name, the items are that camp's options. Returns one
 * camp: the distinct sessions the options run in, every fee named for its
 * option, and every age band. A detail is kept only when every option that
 * states it agrees. Returns nothing when the page is not headed for this
 * camp, or gives fewer than two options.
 */
export function combineOptions(items: AssembledItem[], campName: string, pageNames: readonly string[]): AssembledItem | undefined {
  const target = nameWords(campName);
  if (!target.length || !pageNames.some(name => { const words = new Set(nameWords(name)); return target.every(word => words.has(word)); })) return;
  if (items.some(item => item.multiProgram)) return;
  // A part of the page that came back with no name has no option to name its rows for.
  const options = items.filter(item => typeof item.scalars.name?.candidateValue === "string" && !item.scalars.name.refused);
  if (options.length < 2) return;
  const label = (item: AssembledItem) => String(item.scalars.name!.candidateValue).trim();
  if (options.some(item => isTrainingProgram(label(item)) !== isTrainingProgram(campName))) return;
  const scalars: AssembledItem["scalars"] = {};
  const fields = new Set(options.flatMap(item => Object.keys(item.scalars))) as Set<keyof AssembledItem["scalars"]>;
  for (const field of fields) {
    if (field === "name") continue;
    const stated = options.map(item => item.scalars[field]).filter((value): value is NonNullable<typeof value> => !!value && !value.refused);
    if (stated.length && stated.every(value => sameRow(value.candidateValue, stated[0].candidateValue))) scalars[field] = stated[0];
  }
  const first = <Row>(rows: Row[], what: (row: Row) => unknown) => rows.filter((row, index) => rows.findIndex(other => sameRow(what(other), what(row))) === index);
  // A list one option could not give in full would replace the listing's whole list on approval.
  const withheld = (pattern: RegExp) => options.some(item => item.operatorWarnings.some(warning => pattern.test(warning)));
  const sessions = first(options.flatMap(item => item.schedules), row => [row.startDate, row.endDate, row.startTime, row.endTime]);
  const partial = options.flatMap(item => item.partialSchedules ?? []);
  return {
    ...options[0],
    scalars,
    conflictingValues: {},
    ageGroups: withheld(/^(Eligibility|Age group) change withheld/) ? [] : first(options.flatMap(item => item.ageGroups),
      row => [row.minAge, row.maxAge, row.minGrade ?? null, row.maxGrade ?? null]),
    schedules: partial.length || withheld(/^(Schedule|sessions) change withheld/) ? [] : sessions,
    ...(partial.length ? { partialSchedules: first([...sessions, ...partial], row => [row.startDate, row.endDate, row.startTime, row.endTime]) } : {}),
    pricing: withheld(/pric\w* (change )?withheld/i) ? [] : first(options.flatMap(item => item.pricing.map(row =>
      ({ ...row, displayLabel: (item.pricing.length > 1 ? `${label(item)} · ${plainLabel(row.label)}` : label(item)).slice(0, 160) }))),
      row => [row.displayLabel, row.amount, row.unit]),
    campTypes: first(options.flatMap(item => item.campTypes), row => row.value),
    categories: first(options.flatMap(item => item.categories), row => row.value),
    refusedValues: Object.assign({}, ...options.map(item => item.refusedValues)),
    droppedEntries: [...options.flatMap(item => item.droppedEntries),
      `The page is headed for this camp and lists ${options.length} ways to attend it: ${options.map(label).join(", ")}. Their dates are one session list here and each fee is named for its option. Check them against the page.`.slice(0, 900)],
    operatorWarnings: [...new Set(options.flatMap(item => item.operatorWarnings))],
    warnings: [...new Set(options.flatMap(item => item.warnings))],
    allProposals: options.flatMap(item => item.allProposals),
  };
}

/**
 * A camp's own page is read in parts. A part further down, where the page
 * describes the place or the organisation, comes back as an item under a
 * shorter name: "Camp Blue Sky" below a page headed "Camp Blue Sky - 5th-6th
 * Grade - 2-Week Overnight". Neither is named like the listing ("Blue Sky •
 * 2 Weeks, Grades 5–6"), so nothing matched and the read failed every time.
 *
 * On a page no other listing uses, the program is the one the page's own
 * title or main heading names. Returns the item whose name appears whole in
 * one of them, when every other item goes by a shorter part of that same name
 * and states no session, fee or age band. Those others are left out, and the
 * reviewer is told. Returns nothing when two items could be the heading's
 * program, when another item carries facts, or when the heading is unknown.
 */
export function headedProgram(items: AssembledItem[], pageNames: readonly string[]): AssembledItem | undefined {
  if (items.length < 2 || items.some(item => item.multiProgram)) return;
  const named = items.map(item => ({
    item,
    words: typeof item.scalars.name?.candidateValue === "string" && !item.scalars.name.refused ? nameWords(item.scalars.name.candidateValue) : [],
  }));
  if (named.some(entry => !entry.words.length)) return;
  const within = (part: string[], whole: string[]) => ` ${whole.join(" ")} `.includes(` ${part.join(" ")} `);
  const headings = pageNames.map(nameWords);
  const [program, next] = [...named].sort((a, b) => b.words.length - a.words.length);
  // One word, or two, is a brand or a place. A program's heading says more.
  if (program.words.length < 3 || next.words.length === program.words.length) return;
  if (!headings.some(heading => within(program.words, heading))) return;
  const rest = named.filter(entry => entry !== program);
  const facts = (item: AssembledItem) => item.schedules.length + (item.partialSchedules?.length ?? 0) + item.pricing.length + item.ageGroups.length;
  if (rest.some(entry => !within(entry.words, program.words) || facts(entry.item) > 0)) return;
  const left = [...new Set(rest.map(entry => String(entry.item.scalars.name!.candidateValue).trim()))];
  return {
    ...program.item,
    droppedEntries: [...program.item.droppedEntries,
      `The page is headed “${String(program.item.scalars.name!.candidateValue).trim()}”, and that program was read. Another part of the page, about ${left.map(name => `“${name}”`).join(" and ")}, gave no dates, fees or ages and was left out.`.slice(0, 600)],
  };
}

const samePage = (a: string, b: string) => pageKey(a) === pageKey(b);

/** One of a listing's pages as a read holds it: 0 is the main page. */
interface ReadPage { url: string; start: number; names: readonly string[]; shared: boolean }

const LISTS = ["schedules", "pricing", "ageGroups"] as const;
const LIST_WORDS = { schedules: "sessions", pricing: "prices", ageGroups: "age groups" } as const;
const LIST_HELD = {
  schedules: /^(Schedule|sessions) change withheld/,
  pricing: /pric\w* (change )?withheld/i,
  ageGroups: /^(Eligibility|Age group) change withheld/,
} as const;

/**
 * A camp read from several pages (source-pages.ts). The model's items are
 * sorted by the page their name is quoted from, and each page is then asked
 * the question a single page is asked: which of these is this camp?
 *
 * The answers are one camp. What the main page says about the camp stands,
 * and a further page fills in what it leaves out. A list (sessions, prices,
 * age groups) is never mixed: it is taken whole from one page, and a page a
 * person added for this camp comes before the main page, because a main page
 * that says "June 7 to August 13" and a dates page that lists ten weeks are
 * not eleven sessions. `listPages` says which page each list came from.
 *
 * Fails only as a single page would: no item at all, or a main page whose
 * programs cannot be told apart. A further page whose programs cannot be
 * told apart is left out and named in `unmatched`.
 */
export function selectAcrossPages(
  items: AssembledItem[],
  pages: readonly ReadPage[],
  campName: string,
  heading?: string,
): { selection: ItemSelection; listPages: Partial<Record<(typeof LISTS)[number], number>>; unmatched: string[] } {
  const starts = pages.slice(1).map(page => page.start);
  const on = (locator: string | undefined) => { const at = startsAt(locator); return at === undefined ? 0 : pageAt(starts, at); };
  const home = (item: AssembledItem) => on(item.scalars.name && !item.scalars.name.refused
    ? item.scalars.name.locator : item.allProposals[0]?.provenance.locator);
  const chosen: AssembledItem[] = [];
  const unmatched: string[] = [];
  for (const [index, page] of pages.entries()) {
    const here = items.filter(item => home(item) === index);
    if (!here.length) continue;
    const selection = selectTargetItem(here, campName, page.shared, index === 0 ? heading : undefined, page.names);
    if ("item" in selection) chosen.push(selection.item);
    else if (index === 0) return { selection, listPages: {}, unmatched };
    else unmatched.push(page.url);
  }
  if (!chosen.length) {
    return { selection: selectTargetItem([], campName), listPages: {}, unmatched };
  }
  const listPages: Partial<Record<(typeof LISTS)[number], number>> = {};
  const rows = (item: AssembledItem, list: (typeof LISTS)[number]): { locator: string }[] =>
    list === "schedules" && !item.schedules.length ? item.partialSchedules ?? [] : item[list];
  // A further page first, in the order a person listed them; the main page last.
  const rank = (page: number) => (page === 0 ? pages.length : page);
  const first = chosen[0];
  const merged: AssembledItem = { ...first, scalars: { ...first.scalars }, droppedEntries: [...first.droppedEntries] };
  for (const item of chosen.slice(1)) {
    for (const [field, value] of Object.entries(item.scalars) as [keyof AssembledItem["scalars"], FieldProposalOf][]) {
      if (field !== "name" && value && !value.refused && !merged.scalars[field]) merged.scalars[field] = value;
    }
  }
  let warnings = chosen.flatMap(item => item.operatorWarnings);
  for (const list of LISTS) {
    const stated = chosen.filter(item => rows(item, list).length)
      .map(item => ({ item, page: on(rows(item, list)[0]!.locator) }))
      .sort((a, b) => rank(a.page) - rank(b.page));
    if (!stated.length) continue;
    const from = stated[0]!;
    listPages[list] = from.page;
    if (list === "schedules") {
      merged.schedules = from.item.schedules;
      if (from.item.partialSchedules) merged.partialSchedules = from.item.partialSchedules; else delete merged.partialSchedules;
    } else if (list === "pricing") merged.pricing = from.item.pricing;
    else merged.ageGroups = from.item.ageGroups;
    for (const other of stated.slice(1)) {
      if (other.page === from.page) continue;
      merged.droppedEntries.push(`The ${LIST_WORDS[list]} were read from ${pages[from.page]!.url}. ${pages[other.page]!.url} also gives ${rows(other.item, list).length}, which were left out: a list is taken from one page.`);
      // What that page could not read no longer decides this list.
      warnings = warnings.filter(warning => !other.item.operatorWarnings.includes(warning) || !LIST_HELD[list].test(warning));
    }
  }
  if (chosen.length > 1) {
    // What kind of camp it is: the main page's answer stands, as for any other detail.
    merged.campTypes = chosen.find(item => item.campTypes.length)?.campTypes ?? [];
    merged.categories = chosen.find(item => item.categories.length)?.categories ?? [];
    merged.refusedValues = Object.assign({}, ...chosen.map(item => item.refusedValues));
    merged.conflictingValues = Object.fromEntries(chosen.flatMap(item => Object.entries(item.conflictingValues))
      .filter(([field]) => !merged.scalars[field as keyof AssembledItem["scalars"]]));
    merged.droppedEntries = [...new Set([...merged.droppedEntries, ...chosen.slice(1).flatMap(item => item.droppedEntries)])];
    merged.warnings = [...new Set(chosen.flatMap(item => item.warnings))];
    merged.allProposals = chosen.flatMap(item => item.allProposals);
  }
  merged.operatorWarnings = [...new Set(warnings)];
  return { selection: { item: merged }, listPages, unmatched };
}

/** What a read reports when the time it is given ran out before the model had answered. */
export const OUT_OF_ANSWER_TIME = "No usable answer. The model ran out of time.";

type FieldProposalOf = NonNullable<AssembledItem["scalars"][keyof AssembledItem["scalars"]]>;

/** A heading staff copied from the provider's page, or nothing usable. */
export function staffHeading(value: string | null | undefined) {
  const heading = value?.trim();
  return heading && normalizeItemName(heading) ? heading : undefined;
}

/**
 * One unreadable session entry withholds the whole session list, because a
 * partial list would archive the listing's other sessions on approval. A
 * listing with no sessions has nothing to archive, so the sessions that were
 * read are proposed, and the review page says an entry was left out.
 */
export function fillEmptySessionList(item: AssembledItem, current: Pick<Camp, "schedules">): AssembledItem {
  const read = item.partialSchedules;
  if (!read?.length || item.schedules.length > 0 || current.schedules.length > 0) return item;
  const note = `sessions: ${read.length} proposed, but at least one more entry on the page was left out because its dates could not be read in full. Check the provider page for the missing one.`;
  return {
    ...item,
    schedules: read,
    operatorWarnings: [
      ...item.operatorWarnings.filter((warning) => !warning.startsWith("sessions change withheld:")),
      `${read.length} session(s) proposed for a listing that had none. Another entry was dropped, so the list may be missing one.`,
    ],
    droppedEntries: [...item.droppedEntries, note],
  };
}

/**
 * A fee list that leaves out a session's linked fees cannot be approved: the
 * review refuses it (review-apply.ts), because the session would be left with
 * no price of its own. Such a list is not proposed. Each proposed fee belongs
 * to the session its label names (fee-session.ts), as it will on approval.
 * Returns the note saying why, or nothing when the list may be proposed.
 */
export function sessionFeesLeftOut(labels: readonly string[], current: Pick<Camp, "schedules" | "pricing">): string | undefined {
  if (!labels.length) return;
  const sessions = current.schedules.filter((session) => session.id).map((session) => ({ id: session.id, label: session.label ?? "" }));
  const linked = new Set(current.pricing.flatMap((fee) => fee.scheduleId && sessions.some((session) => session.id === fee.scheduleId) ? [fee.scheduleId] : []));
  if (!linked.size) return;
  const named = new Set(labels.map((label) => sessionForFee(label, sessions)));
  const missing = sessions.filter((session) => linked.has(session.id) && !named.has(session.id)).map((session) => session.label.trim() || "an unnamed session");
  if (!missing.length) return;
  return `pricing change withheld: the fees read from the page leave out ${missing.length} session(s) that have their own fees (${missing.slice(0, 4).join(", ")}${missing.length > 4 ? ", …" : ""}). Approving them would remove those sessions' prices. Check each session's fees on the page.`;
}

type ItemSelectionFailureReason = "no-items" | "ambiguous-multi-item" | "program-mismatch";

type ItemSelection =
  | { item: AssembledItem }
  | { reason: ItemSelectionFailureReason; detail: string };

/**
 * Select which of the page's `AssembledItem`s corresponds to the known
 * target camp. Never guesses on ambiguity (Stop-short risk 5):
 *  - 0 items: fails as `no-items`.
 *  - 1 item with several program names: no safe assignment of ages, dates or fees.
 *  - A reviewed heading requires one separate, cited match even on a unique URL.
 *  - 1 distinct item on a URL unique to the listing: assume it is about the
 *    requested camp (mirrors the retired legacy per-camp extractor's
 *    behavior, which had no multi-item concept at all). An item with no name
 *    and no session, fee or age band does not count as a second one.
 *  - Repeated name-only headings on independent chunks of a unique URL may be ignored.
 *  - On a unique URL, sessions and fees quoted from above their own item's name join the program at the top of the page.
 *  - Other multi-item pages: matched by normalized-name equality against the KNOWN camp's
 *    OWN name (not a DB-wide lookup). Exactly one match wins; zero or
 *    multiple matches fail as `ambiguous-multi-item` rather than silently
 *    picking one and risking a wrong-camp write.
 */
export function selectTargetItem(items: AssembledItem[], campName: string, sharedPage = false, heading?: string, pageNames: readonly string[] = []): ItemSelection {
  const selection = matchTargetItem(items, campName, sharedPage, heading, pageNames);
  if ("item" in selection) {
    const name = selection.item.scalars.name?.candidateValue;
    if (typeof name === "string" && isTrainingProgram(name) !== isTrainingProgram(campName)) {
      return { reason: "program-mismatch", detail: "Check camper and training programs separately." };
    }
  }
  return selection;
}

function matchTargetItem(items: AssembledItem[], campName: string, sharedPage: boolean, heading: string | undefined, pageNames: readonly string[]): ItemSelection {
  if (items.length === 0) {
    return { reason: "no-items", detail: "traverse extracted zero items from this page" };
  }
  if (items.length === 1 && items[0].multiProgram) {
    return {
      reason: "ambiguous-multi-item",
      detail: `The crawler combined ${items[0].multiProgram.names.length} programs. Check the program link or add a site hint before retrying.`,
    };
  }
  if (heading) {
    // Count both names before choosing. A mixed record that also mentions
    // the target or a duplicate heading makes assignment unsafe.
    const names = new Set([campName, heading].map(normalizeItemName));
    const matches = items.filter(item => {
      const value = item.scalars.name?.candidateValue;
      return (typeof value === "string" && names.has(normalizeItemName(value))) ||
        item.multiProgram?.names.some(name => names.has(normalizeItemName(name)));
    });
    const item = matches[0];
    const name = item?.scalars.name;
    if (matches.length === 1 && !item.multiProgram && name && !name.refused &&
        name.excerpt.split(/\r?\n/).some(line => normalizeItemName(line) === normalizeItemName(heading))) {
      if (sharedPage) return { item };
      // The heading names the program. Its dates may still sit in a part of
      // the page read without it, or under a longer form of its name.
      const joined = joinHeadlessParts(items);
      if (joined && joined.scalars.name === item.scalars.name) return { item: joined };
      return { item: programBehindMention(items, item, [campName, heading]) ?? item };
    }
    return { reason: "ambiguous-multi-item", detail: `Expected one separate program headed “${heading}”. Check the program heading and link before retrying.` };
  }
  if (items.length === 1 && !sharedPage) {
    return { item: items[0] };
  }
  // A part of the page that named no program and gave no session, fee or age
  // band is not a program: a footer's address, a row of social links.
  const programs = sharedPage ? items : items.filter(item =>
    (typeof item.scalars.name?.candidateValue === "string" && !item.scalars.name.refused) || item.multiProgram ||
    item.schedules.length + (item.partialSchedules?.length ?? 0) + item.pricing.length + item.ageGroups.length > 0);
  if (!sharedPage) {
    if (programs.length === 1 && !programs[0].multiProgram) return { item: programs[0] };
    const program = singleProgramWithRepeatedHeading(items) ?? joinHeadlessParts(items);
    if (program) return { item: program };
  }
  const targetNorm = normalizeItemName(campName);
  const matches = items.filter((it) => {
    const candidate = it.scalars.name?.candidateValue;
    return !!targetNorm && typeof candidate === "string" && normalizeItemName(candidate) === targetNorm;
  });
  if (matches.length === 1 && !matches[0].multiProgram) {
    return { item: (sharedPage ? undefined : programBehindMention(items, matches[0], [campName])) ?? matches[0] };
  }
  // Only where the rules above would give up: a page of this camp alone.
  const combined = sharedPage ? undefined
    : combineOwnPageItems(items, campName) ?? combineOptions(items, campName, pageNames) ?? headedProgram(programs, pageNames);
  if (combined) return { item: combined };
  return {
    reason: "ambiguous-multi-item",
    detail: `page has ${items.length} items and ${matches.length} name-matched "${campName}" — refusing to guess which one is this camp (shared listing page)`,
  };
}

// A unique URL can be a provider homepage where the only enrollment
// announcement belongs to another program. Check the selected item's own
// evidence before diffing, including on focused retries that skip renaming.
function checkProgram(selection: ItemSelection, current: Camp): ItemSelection {
  if ("reason" in selection) return selection;
  const type = primaryCampType(current);
  if (type !== "SUMMER_DAY" && type !== "WINTER_BREAK" && type !== "SCHOOL_BREAK") return selection;
  const { scalars } = selection.item;
  const evidence = [
    scalars.name?.candidateValue, scalars.name?.excerpt, scalars.applicationUrl?.excerpt,
    scalars.registrationStatus?.excerpt, scalars.registrationOpenDate?.excerpt, scalars.registrationCloseDate?.excerpt,
  ];
  const schoolProgram = /\b(?:before|after) ?school (?:programs?|care|classes?|clubs?|enrichment|camps?)\b/;
  const breakCamp = /\b(?:winter|spring|fall|autumn|holiday) break (?:day )?camps?\b/;
  const conflicts = evidence.some(value => {
    if (typeof value !== "string") return false;
    const text = normalizeItemName(value);
    const summer = /\bsummer (?:\d{4} )?(?:(?:day |sports |science )?camps?|programs?|registration|enrollment)\b/.test(text);
    if (type === "SUMMER_DAY") {
      return schoolProgram.test(text) || breakCamp.test(text) ||
        /\b(?:school s out|school break|winter break|spring break) (?:camps?|registration|enrollment)\b/.test(text);
    }
    // A school-break listing can span several breaks. Winter-only camps cannot.
    return summer || (type === "WINTER_BREAK" &&
      /\b(?:spring|fall|autumn) break (?:camps?|registration|enrollment)\b/.test(text));
  });
  if (conflicts) {
    return {
      reason: "program-mismatch",
      detail: "The heading or enrollment information refers to a different program or season. Check the program link before retrying.",
    };
  }
  return selection;
}

/**
 * Fetch + extract `opts.websiteUrl`, select the item that is `opts.campId`
 * (never a different camp), and diff it via the real `computeDiff` against
 * `opts.current`/`opts.fieldSources`. Never throws — fetch, extraction, and
 * item-selection failures all surface on `result.error` (mirrors
 * `runTraverseFetchAndAssemble`'s / `ingestion-runner.ts`'s per-source
 * isolation contract, extended to per-camp).
 */
export async function runTraverseRecrawlForCamp(
  opts: TraverseRecrawlOptions
): Promise<TraverseRecrawlResult> {
  const src: IngestionSourceConfig = {
    key: opts.campId,
    name: opts.campName,
    url: opts.websiteUrl,
    render: opts.requiresRender,
    catalog: opts.catalog,
    ...(opts.facts ? { facts: opts.facts } : {}),
  };

  const venue = venueHeading(opts.websiteUrl, opts.current.communitySlug, opts.current.slug, opts.campName);
  // A reviewed reader binds an exact page, listing and heading.
  const reviewed = venue ?? providerHeading(opts.websiteUrl, opts.current.communitySlug, opts.current.slug, opts.campName);
  // A reviewed reader is bound to one exact page.
  const morePages = reviewed ? [] : (opts.morePages ?? []).filter(page => !samePage(page.url, opts.websiteUrl)).slice(0, MAX_MORE_PAGES);
  // Otherwise staff may have copied this program's heading from the page.
  const heading = reviewed ?? staffHeading(opts.current.programHeading);
  // A focused read is never broadened. The caller has already excluded these.
  const facts = opts.facts ? supportedFacts(opts.facts) : null;
  if (opts.facts && (!facts || opts.catalog || heading || opts.askAgain)) {
    throw new Error("Unsupported fact recheck scope");
  }
  const extraFieldHints = buildExtraFieldHints(heading ? {
    ...opts,
    siteHints: [...(opts.siteHints ?? []),
      "Each named camp heading is a separate item. Copy its exact name and cite the heading. Keep ages under their own heading. Do not combine programs or carry a prior summer’s registration, fees or dates forward.",
      ...(reviewed ? [] : [`One program on this page is headed “${heading}”. Report it as its own item under exactly that name.`])],
  } : opts);
  // The orchestrator serializes work on the same domain. Capture once for
  // identical jobs, retain the real snapshot reference and count spend once.
  const cache = opts.sharedPage && !opts.priorContentFingerprint && !opts.askAgain ? opts.pageCache : undefined;
  // Different scopes never share a read, in either direction.
  const key = JSON.stringify([src.url, src.render, src.catalog, facts, venue ? venueReader : opts.provider.name, opts.responseLimit, opts.partSize ?? null, extraFieldHints, morePages.map(page => page.url)]);
  const cached = cache?.get(key);
  // The admin route has 300 seconds for fetch, model calls and persistence.
  // Relay forwards this signal to the SDK or CLI process group. Start the
  // clock on the first model call so fetch failures remain distinguishable.
  let deadline: AbortSignal | undefined;
  // Each page of a listing is read as it would be alone (pages-apart.ts).
  // A part answered in words is asked once more (ask-again.ts), each page on its own.
  const asked = opts.partSize ? askingAgainWhenUnanswered(opts.provider) : opts.provider;
  const model = morePages.length ? readingPagesApart(asked) : asked;
  const fetchResult = cached ?? await runTraverseFetchAndAssemble(src, {
    provider: {
      name: opts.provider.name,
      async extract(input) {
        deadline ??= AbortSignal.timeout(opts.extractionTimeoutMs ?? (opts.partSize ? readInPartsTimeMs : readTimeMs));
        const signal = input.signal ? AbortSignal.any([input.signal, deadline]) : deadline;
        signal.throwIfAborted();
        return model.extract({ ...input, signal });
      },
    },
    store: opts.store,
    // `runTraverseFetchAndAssemble` never calls `sink` (it only fetches +
    // groups) — a no-op satisfies `TraversePipelineDeps`'s structural
    // requirement without implying any routing happens here.
    sink: async () => null,
    mode: opts.mode,
    // Conditional GET (campfit#77): a per-camp recrawl opts into revalidation.
    // The pipeline applies it ONLY to the plain-HTTP attempt (`revalidate &&
    // !render`), so a `requiresRender` camp and any shell-detection render retry
    // are unaffected — validators are never sent through a renderer (AC / DOD-
    // RENDER). Reuses `opts.store` (the existing filesystem SnapshotStore) for
    // the prior-snapshot validator lookup; no new cache.
    revalidate: true,
    // A page read in parts is a dozen short answers. Sent one at a time they
    // outlast the time one read is given, so several go at once.
    ...(opts.partSize ? { chunkSize: opts.partSize, partsAtOnce } : {}),
    selectProvider: venue ? venueProgramProvider : reviewed ? priorGuideProvider : undefined,
    priorContentFingerprint: opts.priorContentFingerprint ?? null,
    fetchOptions: opts.fetchOptions,
    ...(morePages.length ? { morePages: morePages.map(page => page.url) } : {}),
    extraFieldHints,
    maxContentChars: opts.maxContentChars,
    maxProviderCalls: opts.maxProviderCalls,
    maxTotalTokens: opts.maxTotalTokens,
    log: opts.log,
    now: opts.now,
  });

  if (deadline?.aborted) {
    // Never offer a partial replacement, even if earlier chunks succeeded.
    fetchResult.ok = false;
    fetchResult.extractionError = OUT_OF_ANSWER_TIME;
    delete fetchResult.contentFingerprint;
  }
  if (!cached) cache?.set(key, fetchResult);
  const coverage = summarizeCoverage(fetchResult.coverage);
  const shared = {
    model: fetchResult.model ? `traverse:${fetchResult.model}` : "traverse:unknown",
    ...(fetchResult.preparedArtifact ? { preparedCharacters: fetchResult.preparedArtifact.contentLength } : {}),
    ...(fetchResult.calendarWarning? {calendarWarning:fetchResult.calendarWarning}:{}),
    ...(fetchResult.scheduleDocuments ? { scheduleDocuments: fetchResult.scheduleDocuments } : {}),
    snapshot: { ref: fetchResult.snapshotRef, bodyHash: fetchResult.snapshotBodyHash },
    tokensUsed: cached ? null : fetchResult.tokensUsed,
    providerCalls: cached ? 0 : fetchResult.providerCalls,
    latencyMs: cached ? 0 : fetchResult.latencyMs,
    warnings: fetchResult.warnings,
    ...(fetchResult.contentFingerprint ? { contentFingerprint: fetchResult.contentFingerprint } : {}),
    ...(fetchResult.modelSource ? { modelSource: fetchResult.modelSource } : {}),
    ...(coverage ? { coverage } : {}),
  };

  // Conditional GET (campfit#77 AC1): a trustworthy 304 — the page is unchanged.
  // Return a successful `notModified` result BEFORE item selection,
  // `computeDiff`, and any proposal work. `fetchResult.providerCalls` is 0 and
  // `tokensUsed` is null (extraction never ran — see
  // `fetchAndExtractRevalidating`), carried through `shared`. `snapshot` is the
  // re-served prior's provenance. The caller records crawl freshness only.
  if (fetchResult.notModified || fetchResult.contentUnchanged) {
    const note = fetchResult.contentUnchanged
      ? "content-unchanged: the page text is the text the last complete extraction read; extraction skipped"
      : "not-modified: content unchanged since prior snapshot (304)";
    return {
      ok: true,
      ...(fetchResult.notModified ? { notModified: true } : {}),
      ...(fetchResult.contentUnchanged ? { contentUnchanged: true } : {}),
      error: null,
      proposedChanges: {},
      overallConfidence: 0,
      matchedItemName: null,
      itemCount: 0,
      rawExtraction: {
        via: "traverse-recrawl",
        campId: opts.campId,
        ...(fetchResult.notModified ? { notModified: true } : {}),
        ...(fetchResult.contentUnchanged ? { contentUnchanged: true } : {}),
        warnings: fetchResult.warnings,
      },
      ...shared,
      warnings: [...fetchResult.warnings, note],
    };
  }

  if (!fetchResult.ok) {
    const failure =
      fetchResult.fetchError ?? fetchResult.extractionError ?? "traverse: fetch/extraction failed with no snapshot";
    // The queue persists the error but not raw adapter warnings. Surface only
    // controlled reasons, never a provider response or extracted page text.
    const error = describeExtractionFailure(failure, fetchResult.warnings, fetchResult.coverage);
    return {
      ok: false,
      error,
      proposedChanges: {},
      overallConfidence: 0,
      matchedItemName: null,
      itemCount: fetchResult.items.length,
      rawExtraction: { via: "traverse-recrawl", campId: opts.campId, error, warnings: fetchResult.warnings },
      ...shared,
    };
  }

  const agesOnly = fetchResult.model === sectionReader;
  // The record's further pages count only when each is one this camp was
  // given: a page cannot name another address as the source of its own text.
  const given = new Map(morePages.map(page => [page.url, page.shared === true]));
  const further = (fetchResult.morePages ?? []).every(page => given.has(page.url)) ? fetchResult.morePages ?? [] : [];
  const pages: ReadPage[] = [
    { url: opts.websiteUrl, start: 0, names: fetchResult.pageNames ?? [], shared: opts.sharedPage === true },
    ...further.map(page => ({ url: page.url, start: page.start, names: page.names, shared: given.get(page.url) === true })),
  ];
  const across = pages.length > 1 ? selectAcrossPages(fetchResult.items, pages, opts.campName, heading) : undefined;
  let selection: ItemSelection = agesOnly && (fetchResult.incomplete || !completeProgramAges(fetchResult.items))
    ? { reason: "ambiguous-multi-item", detail: "Could not pair every program heading with a single age range. Check the city’s camp descriptions before retrying." }
    : checkProgram(across?.selection ?? selectTargetItem(fetchResult.items, opts.campName, opts.sharedPage, heading, fetchResult.pageNames), opts.current);
  if (venue && (fetchResult.model !== venueReader || fetchResult.incomplete ||
      primaryCampType(opts.current) !== "SUMMER_DAY" || opts.current.city?.trim().toLowerCase() !== "brighton" ||
      opts.current.schedules.some(week => !week.startDate?.startsWith(summerYear(new Date()) + "-")) ||
      opts.current.schedules.length > 1 || opts.current.pricing.length > 1 ||
      !("item" in selection) || !completeVenueProgram(selection.item))) {
    selection = { reason: "ambiguous-multi-item", detail: "Check this program’s heading, venue, dates, ages and weekly rate on the provider page." };
  }
  if ("reason" in selection) {
    const error = `traverse-recrawl:${selection.reason}: ${selection.detail}`;
    return {
      ok: false,
      error,
      proposedChanges: {},
      overallConfidence: 0,
      matchedItemName: null,
      itemCount: fetchResult.items.length,
      rawExtraction: {
        via: "traverse-recrawl",
        campId: opts.campId,
        error,
        itemCount: fetchResult.items.length,
        warnings: fetchResult.warnings,
      },
      ...shared,
    };
  }

  const item = fillEmptySessionList(selection.item, opts.current);
  const { extracted, confidence, excerpts, locators, rowCitations } = assembledItemToDiffInputs(item);
  // A focused retry uses the page heading for item selection. Generic
  // headings often omit the venue. Flag differences in the crawl log and
  // leave any rename to a full crawl or the editor.
  let keptName = false;
  if ((opts.catalog || heading || facts) && opts.current.name?.trim()) {
    const extractedName = typeof extracted.name === "string" ? extracted.name.trim() : "";
    keptName = !!extractedName && opts.current.name.trim().toLowerCase() !== extractedName.toLowerCase();
    delete extracted.name;
  }
  // The catalog uses the public program name as its session label. Keep
  // citation text separate so an unchanged week does not propose replacing
  // the session or breaking its link to the weekly price.
  if (venue) {
    const session = extracted.schedules?.[0];
    const rate = extracted.pricing?.[0];
    if (session) session.label = opts.campName;
    if (session && rate) rate.label = opts.campName + " · " + session.startDate;
  }
  // Fees named as they will be on approval, so a list that drops a session's own fees is not proposed.
  const feesLeftOut = extracted.pricing && sessionFeesLeftOut(extracted.pricing.map((fee) => fee.label), opts.current);
  if (feesLeftOut) delete extracted.pricing;
  // A single age heading cannot replace multiple bands or grade restrictions.
  const preserveEligibility = (agesOnly || !!venue) && (opts.current.ageGroups.length > 1 ||
    opts.current.ageGroups.some(group => group.minGrade != null || group.maxGrade != null));
  if (preserveEligibility) delete extracted.ageGroups;
  // A focused read proposes only the facts it was asked for. Identity,
  // contacts and every other field wait for the next full read.
  if (facts) {
    for (const field of Object.keys(extracted)) {
      if (!facts.includes(field)) delete (extracted as Record<string, unknown>)[field];
    }
  }
  const diffWarnings: string[] = [];
  const withheld = withholdListChangesFromIncompleteRun(
    computeDiff(
      opts.current,
      extracted,
      confidence,
      excerpts,
      opts.fieldSources ?? {},
      opts.websiteUrl,
      locators,
      rowCitations,
      diffWarnings,
    ),
    fetchResult.incomplete,
  );
  // The page text a COMPLETE read is identified by. An incomplete read has
  // none: it did not see the whole page, so nothing approved from it may
  // later stand for "the page still says this".
  const completeReadFingerprint = fetchResult.incomplete ? undefined : fetchResult.contentFingerprint;
  // A change to a field a reviewer approved from this same page text is not asked again.
  const decided = opts.askAgain
    ? { changes: withheld.changes, decided: [], warnings: [] }
    : withholdDecidedChanges(withheld.changes, opts.fieldSources ?? {}, completeReadFingerprint, opts.campId, opts.reviewKept ?? {});
  const proposedChanges = decided.changes;
  if (facts) for (const field of Object.keys(proposedChanges)) if (!facts.includes(field)) delete proposedChanges[field];
  // Every fact names the page it was read from, by where its quote sits.
  const pageNotes: string[] = feesLeftOut ? [feesLeftOut] : [];
  if (across) {
    const starts = pages.slice(1).map(page => page.start);
    for (const diff of Object.values(proposedChanges)) {
      const at = startsAt(diff.locator ?? diff.rowCitations?.[0]?.locator);
      if (at !== undefined) diff.sourceUrl = pages[pageAt(starts, at)]!.url;
    }
    // A list the listing took from one of its further pages is not replaced
    // by another page's list on a read where that page gave none: the page is
    // still the camp's, and what it listed may only have been missed.
    const rank = (page: number) => (page === 0 ? pages.length : page);
    for (const list of LISTS) {
      const diff = proposedChanges[list];
      const approvedFrom = (opts.fieldSources?.[list] as { sourceUrl?: string } | undefined)?.sourceUrl;
      const was = pages.findIndex((page, index) => index > 0 && page.url === approvedFrom);
      const now = across.listPages[list];
      if (!diff || diff.mode === "populate" || was < 0 || now === undefined || rank(now) <= rank(was)) continue;
      delete proposedChanges[list];
      pageNotes.push(`${list} change withheld: this listing’s ${LIST_WORDS[list]} were approved from ${approvedFrom}, which gave none this time. The ${Array.isArray(diff.new) ? diff.new.length : ""} read from ${pages[now]!.url} were not proposed in their place. Check that page, or remove it from the camp’s pages.`.replace("  ", " "));
    }
    for (const url of across.unmatched) {
      pageNotes.push(`${url} lists several programs and none could be matched to this camp, so nothing was taken from it. Give the camp the page’s own heading for it, or remove the page from the camp’s pages.`);
    }
    const quoted = new Set(item.allProposals.map(proposal => { const at = startsAt(proposal.provenance.locator); return at === undefined ? 0 : pageAt(starts, at); }));
    for (const [index, page] of pages.entries()) {
      if (index > 0 && !quoted.has(index) && !across.unmatched.includes(page.url)) pageNotes.push(`Nothing about this camp was read from ${page.url} this time.`);
    }
  }
  // Keep a prior-season link with the fields it can affect. A reviewer
  // opening the proposal directly may never see the original crawl log.
  // The municipal guide can still advertise last summer as open.
  // Require a current season citation before staging any seasonal changes.
  const held: string[] = [];
  if (fetchResult.calendarWarning) {
    if (agesOnly && proposedChanges.ageGroups) proposedChanges.ageGroups.seasonWarning = fetchResult.calendarWarning;
    const season = summerYear(new Date());
    for (const field of ['registrationStatus', 'registrationOpenDate', 'registrationCloseDate', 'registrationOpenTime', 'schedules', 'pricing']) {
      const diff = proposedChanges[field];
      if (!diff) continue;
      if (fetchResult.pastSeasonOnly || reviewed && !diff.excerpt?.match(/\b20\d{2}\b/g)?.includes(String(season))) {
        held.push(field);
        delete proposedChanges[field];
      } else {
        proposedChanges[field] = { ...diff, seasonWarning: fetchResult.calendarWarning };
      }
    }
  }
  const operatorWarnings = [
    ...(venue ? ["Checked the venue, dates, hours, ages and weekly rate. Check registration separately."] : []),
    ...(agesOnly ? ["Only program headings and ages were checked. The city still advertises an earlier summer. Check again when it posts the new guide."] : []),
    ...(preserveEligibility ? ["Kept the existing eligibility rules. Compare all grade and age groups in the editor."] : []),
    ...(held.length ? ['Kept existing season details. The source does not confirm the upcoming season for ' + held.join(', ') + '.'] : []),
    ...(heading ? [`Matched the provider heading “${heading}” and kept the listing name.`] : []),
    ...(keptName && !heading ? ["The program heading differs. This retry kept the listing name. Check the venue and use a full crawl to review a rename."] : []),
    ...(facts ? ["Rechecked only " + facts.join(", ") + ". The next full read checks everything else."] : []),
    ...(fetchResult.incomplete ? [describeIncompleteness(fetchResult.incomplete)] : []),
    ...diffWarnings,
    ...withheld.warnings,
    ...decided.warnings,
    ...pageNotes,
    ...item.operatorWarnings,
    ...(fetchResult.unreadDates ? [unreadDatesNote(fetchResult.unreadDates)] : []),
    // The listing has no sessions and this page gave none, but the site keeps a page for them.
    // The listing reads an earlier year's page, and the site has this year's.
    ...(fetchResult.seasonPage
      ? [`This camp’s address is an earlier year’s page. The site has one for ${summerYear(new Date())}: ${fetchResult.seasonPage} . If it is this camp, set it as the camp’s website and crawl again.`]
      : []),
    ...(fetchResult.datesPage && !opts.current.schedules.length && !item.schedules.length && !item.partialSchedules?.length
        && !pages.some(page => samePage(page.url, fetchResult.datesPage!.url))
      ? [`No sessions were read. The site links to “${fetchResult.datesPage.label}”: ${fetchResult.datesPage.url} . If that page gives this camp’s dates, add it to the camp’s pages and crawl again.`]
      : []),
  ];

  // What the pages said about registration, when it was said for this
  // season. A focused read asked about other facts; a held season is last year's.
  const stated = item.scalars.registrationStatus;
  const seenRegistration = !facts && stated && !stated.refused && !held.includes("registrationStatus") &&
    typeof stated.candidateValue === "string" && REGISTRATION_STATUSES.includes(stated.candidateValue as RegistrationStatus) &&
    stated.candidateValue !== "UNKNOWN"
    ? stated.candidateValue as RegistrationStatus : undefined;
  return {
    ok: true,
    error: null,
    ...(seenRegistration ? { seenRegistration } : {}),
    proposedChanges,
    overallConfidence: computeOverallConfidence(proposedChanges),
    matchedItemName: itemDisplayName(item),
    itemCount: fetchResult.items.length,
    operatorWarnings,
    ...(fetchResult.incomplete ? { incomplete: fetchResult.incomplete } : {}),
    ...(withheld.withheldFields.length > 0 ? { withheldListFields: withheld.withheldFields } : {}),
    ...(withheld.populatedFields.length > 0 ? { populatedListFields: withheld.populatedFields } : {}),
    ...(decided.decided.length > 0 ? { notProposedAgain: decided.decided.map((entry) => entry.field) } : {}),
    rawExtraction: {
      via: "traverse-recrawl",
      campId: opts.campId,
      itemIndex: item.itemIndex,
      itemName: itemDisplayName(item),
      itemCount: fetchResult.items.length,
      // A focused read keeps the cited evidence for its own facts and the
      // matching context. Anything else the model volunteered is dropped.
      proposals: facts
        ? item.allProposals.filter((p) => sentWithFacts(unindexedPath(p.fieldPath), facts))
        : item.allProposals,
      ...(facts ? { factScope: facts } : {}),
      itemWarnings: item.warnings,
      warnings: fetchResult.warnings,
      // Every page this record was read from, the main page first.
      ...(pages.length > 1 ? { sourcePages: pages.map(page => page.url) } : {}),
      ...(fetchResult.incomplete ? { incomplete: fetchResult.incomplete } : {}),
      ...(withheld.withheldFields.length > 0 ? { withheldListFields: withheld.withheldFields } : {}),
      ...(withheld.populatedFields.length > 0 ? { populatedListFields: withheld.populatedFields } : {}),
      // What a reviewer and a citation check need from the run itself: which
      // text was read (bound to the snapshot), how much of it, and by what.
      ...(fetchResult.preparedArtifact ? { preparedArtifact: fetchResult.preparedArtifact } : {}),
      ...(fetchResult.modelSource ? { modelSource: fetchResult.modelSource } : {}),
      ...(coverage ? { coverage } : {}),
      ...(fetchResult.unreadDates ? { unreadDates: fetchResult.unreadDates } : {}),
      ...(Object.keys(item.refusedValues).length > 0 ? { refusedValues: item.refusedValues } : {}),
      ...(Object.keys(item.conflictingValues).length > 0 ? { conflictingValues: item.conflictingValues } : {}),
      ...(item.droppedEntries.length > 0 ? { droppedEntries: item.droppedEntries } : {}),
      ...(item.multiProgram ? { multiProgram: item.multiProgram } : {}),
      ...(decided.decided.length > 0 ? { alreadyDecided: decided.decided } : {}),
      // Which page text this proposal was read from, for a complete read
      // only; an approval copies it to the field's source so a later crawl of
      // the same text does not re-ask.
      ...(completeReadFingerprint ? { contentFingerprint: completeReadFingerprint } : {}),
    },
    ...shared,
  };
}
