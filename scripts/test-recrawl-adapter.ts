/**
 * test-recrawl-adapter.ts — smoke coverage for
 * `lib/ingestion/traverse-recrawl-adapter.ts` (traverse-recrawl-cutover
 * plan, Task 1.3 / AC5 / AC6 / AC7, Stop-short risk 5). No network, no API
 * key — mirrors `scripts/test-traverse-replay.ts`'s stub-provider /
 * in-memory-snapshot-store / injected-fetch convention (network-free, CI
 * safe).
 *
 * Asserts:
 *  1. A single-item page maps to the target camp unambiguously (Task 1.3
 *     acceptance (a)).
 *  2. A multi-item/shared-listing page matches by the KNOWN camp's own name
 *     among that page's items when exactly one matches (never a
 *     whole-DB/name-keyed guess — Stop-short risk 5).
 *  3. A multi-item page with zero/ambiguous name matches surfaces a clear
 *     "ambiguous" failure and proposes NOTHING — never silently updates the
 *     wrong camp (Task 1.3 acceptance (b), Stop-short risk 5).
 *  4. A change to a field approved within 30 days reaches review on the
 *     re-crawl path flagged `contradictsRecentApproval` (with the approval
 *     date), whatever the extractor's self-reported confidence — the
 *     confidence never decides whether a reviewer sees the change.
 *  5. Admin-authored site hints (`CrawlSiteHint` rows) reach the extraction
 *     provider's `fieldHints` (AC7).
 *  6. Traverse snapshot provenance (`snapshot.ref`/`snapshot.bodyHash`) is
 *     present on a successful recrawl result.
 *  7. The restored neighborhoods enum-constraint (Wave 2 gap (a) closure —
 *     `TraverseRecrawlOptions.neighborhoods`) reaches the extraction
 *     provider's `fieldHints` under the `items[].neighborhood` key, mirroring
 *     the retired `llm-provider.ts` buildPrompt's `nbhdRule` wording, and
 *     coexists with an admin site hint rather than replacing it.
 *
 * Five-call-site smoke coverage (Task 3.2, AC14): the plan's Task 3.2
 * describes exercising `runCrawlPipeline` end-to-end against the real dev
 * Postgres (`verify-admin-platform.ts`'s convention). This worktree has no
 * `.env.local`/`DATABASE_URL` (confirmed: `scripts/load-env.ts` finds no env
 * file here), so that approach is not runnable in this environment — per
 * explicit instruction this coverage stays network-free instead, in two
 * parts:
 *  8. A STRUCTURAL check that all five named re-crawl routes
 *     (`app/api/admin/camps/[campId]/crawl/route.ts`,
 *     `app/api/admin/providers/[providerId]/crawl/route.ts`,
 *     `app/api/admin/crawl/start/route.ts`,
 *     `app/api/admin/crawl/onboard-url/route.ts`,
 *     `app/api/admin/assistant/route.ts`) queue work for the staff worker,
 *     which calls the shared `runCrawlPipeline` (AC1). Read the source
 *     from disk, no DB/network involved.
 *  9. Adapter-level SCENARIO coverage for each route's distinct selection
 *     semantics (per the plan's "Per-route semantics table"), run directly
 *     against `runTraverseRecrawlForCamp` (network-free, stub provider):
 *     - `camps/[campId]/crawl` and `assistant`'s `trigger_camp_crawl`: a
 *       single known campId targeting its own page directly — covered by
 *       test 1 above (structurally identical call shape, per the plan's
 *       table: "zero route-level change expected" for the assistant route).
 *     - `providers/[providerId]/crawl` and `assistant`'s
 *       `trigger_provider_crawl`: bulk N-camps-for-one-provider sharing a
 *       domain — covered by test 2 above (a shared-listing page, matched by
 *       each camp's own name).
 *     - `crawl/start`'s `campIds` sweep: multiple UNRELATED camps/domains in
 *       one run, each isolated from the others' failures — test 10 below.
 *     - `crawl/onboard-url`'s trailing re-crawl of a just-created placeholder
 *       camp (no `fieldSources` history yet) — test 11 below.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";
import type { ExtractionProvider, ProviderExtractionOutput } from "@kontourai/traverse";
import { createInMemorySnapshotStore, type FetchSourceOptions } from "@kontourai/traverse/fetch";
import type { EgressResponseOracle, EgressResolver } from "../lib/security/egress-url-policy";
import { runTraverseRecrawlForCamp } from "../lib/ingestion/traverse-recrawl-adapter";
import { recordRecrawlFreshness } from "../lib/ingestion/recrawl-freshness";
import { computeDiff } from "../lib/ingestion/diff-engine";
import { dispatchKnownCampRecrawl, LOOKOUT_RECRAWL_ENABLED } from "../lib/ingestion/crawl-pipeline";
import { createStubProvider, type StubProposalSpec } from "../tests/fixtures/traverse/stub-provider";
import type { Camp } from "../lib/types";
import {
  D0_FIXED_NOW,
  RECRAWL_EXTRACTED_PRICE_A as EXTRACTED_PRICE_A,
  RECRAWL_EXTRACTED_PRICE_B as EXTRACTED_PRICE_B,
  RECRAWL_PRICE_A as PRICE_A,
  RECRAWL_PRICE_B as PRICE_B,
  RECRAWL_PRICE_C as PRICE_C,
  RELATION_REPLAY_CASES,
  type RelationMode,
} from "./d0-relation-fixtures";

const FIXTURE_DIR = path.join(
  path.dirname(url.fileURLToPath(import.meta.url)),
  "..",
  "tests",
  "fixtures",
  "traverse"
);

function loadFixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURE_DIR, name), "utf8");
}

type OracleFetchOptions = FetchSourceOptions & { egressResponseOracle: EgressResponseOracle; egressResolver: EgressResolver };
const fixtureResolver: EgressResolver = async () => [{ address: "93.184.216.34", family: 4 }];

function makeFixtureFetchOptions(html: string): OracleFetchOptions {
  return {
    sleep: async () => {}, egressResolver: fixtureResolver,
    egressResponseOracle: { responses: [
      { urlSuffix: "/robots.txt", body: "User-agent: *\nDisallow:", headers: { "content-type": "text/plain" }, repeat: true },
      { body: html, headers: { "content-type": "text/html; charset=utf-8" }, repeat: true },
    ] },
  };
}

// The assertion exercises the same dispatcher called by runCrawlPipeline,
// with distinguishable delegates. It fails if either flag branch is inverted,
// bypassed, or calls both coordinators.
{
  let legacyCalls = 0;
  let lookoutCalls = 0;
  const sentinel = (model: string) => ({ ok: true, error: null, proposedChanges: {}, overallConfidence: 0, model, rawExtraction: { proposals: [] }, matchedItemName: null, itemCount: 0, snapshot: { ref: null, bodyHash: null }, tokensUsed: 0, providerCalls: 0, latencyMs: 0, warnings: [] });
  const result = await dispatchKnownCampRecrawl({} as never, {
    enabled: LOOKOUT_RECRAWL_ENABLED,
    legacy: async () => { legacyCalls++; return sentinel("legacy") as never; },
    lookout: async () => { lookoutCalls++; return sentinel("lookout") as never; },
  });
  assert.equal(result.model, LOOKOUT_RECRAWL_ENABLED ? "lookout" : "legacy", "dispatcher returns the selected coordinator result");
  assert.equal(legacyCalls, LOOKOUT_RECRAWL_ENABLED ? 0 : 1, "flag selects legacy exactly when disabled");
  assert.equal(lookoutCalls, LOOKOUT_RECRAWL_ENABLED ? 1 : 0, "flag selects Lookout exactly when enabled");
}

// ─── campfit#77 conditional-GET fixtures ─────────────────────────────────
//
// A response-`headers.get()` shim mirroring `makeFixtureFetch`'s shape.
// `fetchSource` reads validators via `response.headers.get("etag")` /
// `"last-modified"` (lowercase), so keys are stored lowercased.
/**
 * Captures what the injected fetch saw on the MAIN (non-robots) resource — the
 * request headers (to assert `If-None-Match`/`If-Modified-Since` were/weren't
 * sent) and how many times the response body was read (to prove a bodyless 304
 * transferred nothing).
 */
interface RecrawlFetchProbe {
  mainRequests: number;
  mainRequestHeaders: Record<string, string>[];
  bodyReads: number;
}

function newProbe(): RecrawlFetchProbe {
  return { mainRequests: 0, mainRequestHeaders: [], bodyReads: 0 };
}

/**
 * A validator-aware injected fetch. Serves `/robots.txt` allow-all, then for the
 * main resource:
 *  - mode `"200"`: always a fresh `200` carrying `etag`/`last-modified` + `html`.
 *  - mode `"304-when-validated"`: a bodyless `304` IFF the request carried the
 *    matching `If-None-Match` AND `If-Modified-Since` (a real conditional-GET
 *    hit); otherwise a fresh `200` (so a missing-validator bug surfaces as a body
 *    read instead of a silent 304). `text()` increments `probe.bodyReads` so a
 *    304 that never reads its body is provable.
 */
function makeValidatorFetchOptions(
  html: string,
  etag: string,
  lastModified: string,
  mode: "200" | "304-when-validated",
  probe: RecrawlFetchProbe
): OracleFetchOptions {
  const responseHeaders = { "content-type": "text/html; charset=utf-8", etag, "last-modified": lastModified };
  return {
    sleep: async () => {}, egressResolver: fixtureResolver,
    egressResponseOracle: { responses: [
      { urlSuffix: "/robots.txt", body: "User-agent: *\nDisallow:", headers: { "content-type": "text/plain" }, repeat: true },
      ...(mode === "304-when-validated" ? [{ status: 304, headers: responseHeaders,
        whenHeaders: { "if-none-match": etag, "if-modified-since": lastModified }, repeat: true }] : []),
      { status: 200, headers: responseHeaders, body: html, repeat: true },
    ] },
  };
}

/** A provider whose `extract()` counts calls then throws — proves, independently of telemetry, that extraction never runs on a 304. */
function makeThrowingProvider(counter: { calls: number }, name = "throwing-on-304"): ExtractionProvider {
  return {
    name,
    async extract(): Promise<ProviderExtractionOutput> {
      counter.calls++;
      throw new Error("extract() must never be called on a 304 (campfit#77 AC1)");
    },
  };
}

/** A minimal-but-complete `Camp` fixture — only the fields each test cares about vary. */
function makeCamp(overrides: Partial<Camp> = {}): Camp {
  return {
    id: "camp-1",
    slug: "mountain-explorers-day-camp",
    name: "Mountain Explorers Day Camp",
    description: "",
    notes: null,
    campType: "SUMMER_DAY",
    category: "OTHER",
    campTypes: [],
    categories: [],
    state: null,
    zip: null,
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    applicationUrl: null,
    contactEmail: null,
    contactPhone: null,
    socialLinks: null,
    interestingDetails: null,
    city: "",
    region: null,
    communitySlug: "denver",
    displayName: "Mountain Explorers Day Camp",
    neighborhood: "",
    address: "",
    latitude: null,
    longitude: null,
    lunchIncluded: false,
    registrationOpenDate: null,
    registrationOpenTime: null,
    registrationCloseDate: null,
    registrationStatus: "UNKNOWN",
    dataConfidence: "PLACEHOLDER",
    lastVerifiedAt: null,
    sourceUrl: null,
    fieldSources: null,
    ageGroups: [],
    schedules: [],
    pricing: [],
    ...overrides,
  };
}

// Traverse's assembled relation shape intentionally has no persistence id.
// campfit#109 reconciles it with stored relation identity in the consumer
// projection while preserving these exact serialized candidate values.

const FIXED_NOW = Date.parse("2000-01-01T00:00:00.000Z");
const SUPPRESSION_WINDOW_MS = 30 * 86_400_000;

function approvalTimestamp(offsetFromBoundaryMs: number): string {
  return new Date(FIXED_NOW - SUPPRESSION_WINDOW_MS + offsetFromBoundaryMs).toISOString();
}

function withFixedNow<T>(run: () => T): T {
  const originalDateNow = Date.now;
  Date.now = () => FIXED_NOW;
  try {
    return run();
  } finally {
    Date.now = originalDateNow;
  }
}

async function withFixedNowAsync<T>(run: () => Promise<T>): Promise<T> {
  const originalDateNow = Date.now;
  Date.now = () => FIXED_NOW;
  try {
    return await run();
  } finally {
    Date.now = originalDateNow;
  }
}

// ─── campfit#108 Wave 0: direct computeDiff behavior lock ───────────────

function testComputeDiffBehaviorTable() {
  const sourceUrl = "https://example.test/camps";
  const excerpt = "Weekly camp prices";

  const strictSuperset = computeDiff(
    makeCamp({ pricing: [PRICE_A] }),
    { pricing: [PRICE_A, PRICE_B] },
    { pricing: 0.91 },
    { pricing: excerpt },
    {},
    sourceUrl
  );
  assert.deepEqual(strictSuperset, {
    pricing: {
      old: [PRICE_A],
      new: [PRICE_A, PRICE_B],
      confidence: 0.91,
      mode: "add_items",
      excerpt,
      sourceUrl,
    },
  });

  const replacement = computeDiff(
    makeCamp({ pricing: [PRICE_A, PRICE_B] }),
    { pricing: [PRICE_A, PRICE_C] },
    { pricing: 0.92 },
    { pricing: excerpt },
    {},
    sourceUrl
  );
  assert.deepEqual(replacement, {
    pricing: {
      old: [PRICE_A, PRICE_B],
      new: [PRICE_A, PRICE_C],
      confidence: 0.92,
      mode: "update",
      excerpt,
      sourceUrl,
    },
  });

  const populate = computeDiff(
    makeCamp({ pricing: [] }),
    { pricing: [PRICE_A] },
    { pricing: 0.93 },
    { pricing: excerpt },
    {},
    sourceUrl
  );
  assert.deepEqual(populate, {
    pricing: {
      old: [],
      new: [PRICE_A],
      confidence: 0.93,
      mode: "populate",
      excerpt,
      sourceUrl,
    },
  });

  // Preserve the explicit empty-current policy characterization. The
  // canonical crawl pipeline no longer manufactures this shape in D0.
  const productionEmptyCurrent = computeDiff(
    makeCamp({ pricing: [] }),
    { pricing: [EXTRACTED_PRICE_A] },
    { pricing: 0.93 },
    { pricing: excerpt },
    {},
    sourceUrl
  );
  assert.equal(
    productionEmptyCurrent.pricing?.mode,
    "populate",
    "an honestly empty current relation must remain populate"
  );

  // Stored ids are persistence metadata. The id-less same item is retained,
  // so the one genuinely new item makes the now-reachable mode additive.
  const hydratedDomainIdentity = computeDiff(
    makeCamp({ pricing: [PRICE_A] }),
    { pricing: [EXTRACTED_PRICE_A, EXTRACTED_PRICE_B] },
    { pricing: 0.93 },
    { pricing: excerpt },
    {},
    sourceUrl
  );
  assert.equal(
    hydratedDomainIdentity.pricing?.mode,
    "add_items",
    "id-bearing current vs id-less extracted [A] -> [A, B] must use domain identity"
  );

  assert.deepEqual(
    computeDiff(
      makeCamp({ pricing: [PRICE_A, PRICE_B] }),
      { pricing: [PRICE_B, PRICE_A] },
      { pricing: 0.94 },
      { pricing: excerpt },
      {},
      sourceUrl
    ),
    {},
    "pure outer-array reorder must produce no proposal"
  );

  const exactSerialized = computeDiff(
    makeCamp({ name: "Old name", campTypes: ["SUMMER_DAY"], pricing: [PRICE_A] }),
    { name: "New name", campTypes: ["SUMMER_DAY", "SCHOOL_BREAK"], pricing: [PRICE_A, PRICE_B] },
    { name: 0.81, campTypes: 0.82, pricing: 0.83 },
    { name: "Camp title", campTypes: "Program types", pricing: excerpt },
    {},
    sourceUrl
  );
  assert.equal(
    JSON.stringify(exactSerialized),
    '{"name":{"old":"Old name","new":"New name","confidence":0.81,"mode":"update","excerpt":"Camp title","sourceUrl":"https://example.test/camps"},"campTypes":{"old":["SUMMER_DAY"],"new":["SUMMER_DAY","SCHOOL_BREAK"],"confidence":0.82,"mode":"update","excerpt":"Program types","sourceUrl":"https://example.test/camps"},"pricing":{"old":[{"id":"price-a","label":"Standard week","amount":425,"unit":"PER_WEEK","durationWeeks":null,"ageQualifier":null,"discountNotes":null}],"new":[{"id":"price-a","label":"Standard week","amount":425,"unit":"PER_WEEK","durationWeeks":null,"ageQualifier":null,"discountNotes":null},{"id":"price-b","label":"Extended week","amount":525,"unit":"PER_WEEK","durationWeeks":null,"ageQualifier":null,"discountNotes":null}],"confidence":0.83,"mode":"add_items","excerpt":"Weekly camp prices","sourceUrl":"https://example.test/camps"}}',
    "representative multi-field recrawl output must preserve property presence and order byte-for-byte"
  );

  assert.deepEqual(
    computeDiff(makeCamp({ city: "Denver" }), { city: "Boulder" }, { city: 0.299999 }),
    { city: { old: "Denver", new: "Boulder", confidence: 0.299999, mode: "update" } },
    "a low self-reported confidence must still reach review"
  );
  assert.deepEqual(
    computeDiff(makeCamp({ city: "Denver" }), { city: "Boulder" }, {}),
    { city: { old: "Denver", new: "Boulder", mode: "update" } },
    "a missing confidence must reach review with confidence absent, and missing provenance must remain omitted"
  );

  const insideApproval = approvalTimestamp(1);
  const justInsideRecentApprovalWindow = { city: { approvedAt: insideApproval } };
  const justOutsideRecentApprovalWindow = { city: { approvedAt: approvalTimestamp(-1) } };
  withFixedNow(() => {
    assert.deepEqual(
      computeDiff(makeCamp({ city: "Denver" }), { city: "Boulder" }, { city: 0.79 }, {}, justInsideRecentApprovalWindow),
      { city: { old: "Denver", new: "Boulder", confidence: 0.79, contradictsRecentApproval: true, recentApprovalAt: insideApproval, mode: "update" } },
      "a change to a scalar approved just inside 30 days must surface, flagged"
    );
    assert.deepEqual(
      computeDiff(makeCamp({ city: "Denver" }), { city: "Boulder" }, { city: 0.79 }, {}, justOutsideRecentApprovalWindow),
      { city: { old: "Denver", new: "Boulder", confidence: 0.79, mode: "update" } },
      "a change to a scalar approved just outside 30 days must surface unflagged"
    );
  });

  console.log("✓ computeDiff characterization: strict superset/replacement/populate/reorder, exact serialization, confidence never gating, recent-approval flag boundaries, and provenance omission");

  // Keep the pre-fix RED assertion last: every characterization above must
  // pass before the baseline fails on the one known behavior defect.
  const duplicateOnly = computeDiff(
    makeCamp({ pricing: [PRICE_A] }),
    { pricing: [PRICE_A, PRICE_A] },
    { pricing: 0.95 },
    { pricing: excerpt },
    {},
    sourceUrl
  );
  assert.deepEqual(duplicateOnly, {
    pricing: {
      old: [PRICE_A],
      new: [PRICE_A, PRICE_A],
      confidence: 0.95,
      mode: "update",
      excerpt,
      sourceUrl,
    },
  }, "duplicate-only growth must be update because it contains no novel candidate");

  const duplicateCurrentNotRetained = computeDiff(
    makeCamp({ pricing: [PRICE_A, PRICE_A] }),
    { pricing: [PRICE_A, PRICE_B, PRICE_C] },
    { pricing: 0.96 },
    { pricing: excerpt },
    {},
    sourceUrl
  );
  assert.equal(
    duplicateCurrentNotRetained.pricing?.mode,
    "update",
    "[A, A] -> [A, B, C] must be update because candidate multiplicity does not retain both A occurrences"
  );

  const duplicateCurrentRetained = computeDiff(
    makeCamp({ pricing: [PRICE_A, PRICE_A] }),
    { pricing: [PRICE_A, PRICE_A, PRICE_B] },
    { pricing: 0.97 },
    { pricing: excerpt },
    {},
    sourceUrl
  );
  assert.equal(
    duplicateCurrentRetained.pricing?.mode,
    "add_items",
    "[A, A] -> [A, A, B] must be add_items because both A occurrences are retained and B is novel"
  );

  console.log("✓ accepted deltas: duplicate-only [A] -> [A, A] is update; duplicate-current retention uses multiset counts; genuine additions remain add_items");
}

function testSharedD0RelationReplayCorpus() {
  const originalDateNow = Date.now;
  Date.now = () => D0_FIXED_NOW;
  try {
    const cases = RELATION_REPLAY_CASES.filter((entry) =>
      entry.fixtureRefs.includes("scripts/test-recrawl-adapter.ts")
    );
    for (const fixture of cases) {
      const changes = computeDiff(
        makeCamp({ [fixture.field]: fixture.current } as unknown as Partial<Camp>),
        { [fixture.field]: fixture.candidate },
        { [fixture.field]: fixture.confidence },
        {},
        fixture.approvedAt ? { [fixture.field]: { approvedAt: fixture.approvedAt } } : {},
      );
      const mode = (changes[fixture.field]?.mode ??
        (fixture.noneReason === "suppressed" ? "suppressed" : "none")) as RelationMode;
      assert.equal(mode, fixture.expectedPost, fixture.id);
    }
    console.log(`✓ shared D0 relation replay corpus: ${cases.length} recrawl classifier cases`);
  } finally {
    Date.now = originalDateNow;
  }
}

// ─── 1. Single-item page targets the known camp unambiguously ────────────

async function testTimedOutExtraction() {
  let cancelled = false;
  const result = await runTraverseRecrawlForCamp({
    campId: "camp-1",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ city: "" }),
    extractionTimeoutMs: 10,
    provider: {
      name: "stalled-runtime",
      async extract({ signal }) {
        assert.ok(signal);
        await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, 1000);
          signal.addEventListener("abort", () => {
            cancelled = true;
            clearTimeout(timer);
            resolve();
          }, { once: true });
        });
        throw new Error("private runtime message");
      },
    },
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(loadFixture("avid4-healthy.html")),
    log: () => {},
  });
  assert.ok(cancelled);
  assert.equal(result.ok, false);
  assert.equal(result.error, "No usable answer. The model ran out of time.");
  assert.deepEqual(result.proposedChanges, {});
  assert.equal(result.contentFingerprint, undefined);
}

async function testSingleItemPageTargetsKnownCamp() {
  const html = loadFixture("avid4-healthy.html");
  const specs: StubProposalSpec[] = [
    { fieldPath: "items[].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
    { fieldPath: "items[].city", candidateValue: "Boulder", needle: "Boulder, Colorado" },
  ];

  const result = await runTraverseRecrawlForCamp({
    campId: "camp-1",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ city: "" }),
    provider: createStubProvider(specs, { model: "stub-recrawl-single" }),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(html),
    log: () => {},
  });

  assert.equal(result.ok, true, "single-item page must succeed");
  assert.equal(result.itemCount, 1);
  assert.equal(result.matchedItemName, "Mountain Explorers Day Camp");
  assert.ok(result.proposedChanges["city"], "city populate must be proposed");
  assert.equal(result.proposedChanges["city"].mode, "populate");
  assert.ok(result.snapshot.ref, "snapshot ref must be present on a captured fetch");
  assert.ok(result.snapshot.bodyHash, "snapshot bodyHash must be present on a captured fetch");

  console.log("✓ single-item page targets the known camp directly, with snapshot provenance");
}

// ─── 2. Multi-item page matches by the KNOWN camp's own name ─────────────

async function testMultiItemPageMatchesByName() {
  const html = loadFixture("avid4-multi-item.html");
  const specs: StubProposalSpec[] = [
    { fieldPath: "items[0].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
    { fieldPath: "items[1].name", candidateValue: "Junior Rangers Day Camp", needle: "Junior Rangers Day Camp" },
    { fieldPath: "items[0].pricing[0].amount", candidateValue: 425, needle: "$425 per week" },
    { fieldPath: "items[0].pricing[0].unit", candidateValue: "PER_WEEK", needle: "$425 per week" },
    { fieldPath: "items[1].pricing[0].amount", candidateValue: 450, needle: "$450 per week" },
    { fieldPath: "items[1].pricing[0].unit", candidateValue: "PER_WEEK", needle: "$450 per week" },
  ];

  const result = await runTraverseRecrawlForCamp({
    campId: "camp-2",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Junior Rangers Day Camp",
    current: makeCamp({ id: "camp-2", name: "Junior Rangers Day Camp", slug: "junior-rangers-day-camp" }),
    provider: createStubProvider(specs, { model: "stub-recrawl-multi" }),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(html),
    log: () => {},
  });

  assert.equal(result.ok, true, "a multi-item page with exactly one name match must succeed");
  assert.equal(result.itemCount, 2);
  assert.equal(result.matchedItemName, "Junior Rangers Day Camp", "must match the KNOWN camp's own item, not the other one on the shared page");
  assert.ok(result.proposedChanges["pricing"], "pricing must be proposed from the matched item");
  assert.deepEqual(
    (result.proposedChanges["pricing"].new as { amount: number }[])[0].amount,
    450,
    "matched item's own price (450), never the OTHER item's (425)"
  );

  console.log("✓ multi-item/shared-listing page matches the known camp by its own name, never the sibling item's fields");
}

// ─── 3. Multi-item page with no/ambiguous name match refuses to guess ────

async function testMultiItemPageAmbiguousFailsLoud() {
  const html = loadFixture("avid4-multi-item.html");
  const specs: StubProposalSpec[] = [
    { fieldPath: "items[0].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
    { fieldPath: "items[1].name", candidateValue: "Junior Rangers Day Camp", needle: "Junior Rangers Day Camp" },
    { fieldPath: "items[0].pricing[0].amount", candidateValue: 425, needle: "$425 per week" },
    { fieldPath: "items[0].pricing[0].unit", candidateValue: "PER_WEEK", needle: "$425 per week" },
  ];

  const result = await runTraverseRecrawlForCamp({
    campId: "camp-3",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Some Unrelated Camp Entirely",
    current: makeCamp({ id: "camp-3", name: "Some Unrelated Camp Entirely", slug: "some-unrelated-camp" }),
    provider: createStubProvider(specs, { model: "stub-recrawl-ambiguous" }),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(html),
    log: () => {},
  });

  assert.equal(result.ok, false, "zero name matches on a shared listing page must fail, not silently pick an item");
  assert.match(result.error ?? "", /^traverse-recrawl:ambiguous-multi-item:/);
  assert.deepEqual(result.proposedChanges, {}, "no proposal fields on an ambiguous match — never a wrong-camp write");
  assert.equal(result.matchedItemName, null);

  console.log("✓ multi-item page with no confident name match surfaces a loud ambiguous failure, proposes nothing");
}

// ─── 4. A change to a recently-approved field reaches review, flagged ────

async function testSuppressionFires() {
  return withFixedNowAsync(async () => {
    const html = loadFixture("avid4-healthy.html");
    const justInsideSuppressionWindow = approvalTimestamp(1);

    // Low-confidence re-proposal (0.5) of a field approved just inside 30 days
    // used to be dropped silently. It must now reach review, flagged as
    // contradicting the recent approval.
    const lowConfSpecs: StubProposalSpec[] = [
      { fieldPath: "items[].name", candidateValue: "Mountain Explorer Day Camp (Typo)", needle: "Mountain Explorers Day Camp", confidence: 0.5 },
    ];
    const suppressed = await runTraverseRecrawlForCamp({
      campId: "camp-4",
      websiteUrl: "https://avid4.com/day-camps/colorado/",
      campName: "Mountain Explorers Day Camp",
      current: makeCamp({ id: "camp-4" }),
      fieldSources: { name: { approvedAt: justInsideSuppressionWindow } },
      provider: createStubProvider(lowConfSpecs, { model: "stub-suppress" }),
      store: createInMemorySnapshotStore(),
      mode: "live-with-capture",
      fetchOptions: makeFixtureFetchOptions(html),
      log: () => {},
    });
    assert.equal(suppressed.ok, true);
    assert.ok(
      "name" in suppressed.proposedChanges,
      "a low-confidence re-proposal of a field approved <30 days ago must still reach review"
    );
    assert.equal(suppressed.proposedChanges["name"].contradictsRecentApproval, true);
    assert.equal(suppressed.proposedChanges["name"].recentApprovalAt, justInsideSuppressionWindow);
    assert.equal(suppressed.proposedChanges["name"].confidence, 0.5);

    // Same scenario at high confidence: proposed and flagged the same way —
    // the flag is a fact about the approval history, not about confidence.
    const highConfSpecs: StubProposalSpec[] = [
      { fieldPath: "items[].name", candidateValue: "Mountain Explorer Day Camp (Renamed)", needle: "Mountain Explorers Day Camp", confidence: 0.95 },
    ];
    const notSuppressed = await runTraverseRecrawlForCamp({
      campId: "camp-4",
      websiteUrl: "https://avid4.com/day-camps/colorado/",
      campName: "Mountain Explorers Day Camp",
      current: makeCamp({ id: "camp-4" }),
      fieldSources: { name: { approvedAt: justInsideSuppressionWindow } },
      provider: createStubProvider(highConfSpecs, { model: "stub-not-suppress" }),
      store: createInMemorySnapshotStore(),
      mode: "live-with-capture",
      fetchOptions: makeFixtureFetchOptions(html),
      log: () => {},
    });
    assert.equal(notSuppressed.ok, true);
    assert.ok(
      "name" in notSuppressed.proposedChanges,
      "a HIGH-confidence re-proposal must be proposed within the 30-day window"
    );
    assert.equal(notSuppressed.proposedChanges["name"].new, "Mountain Explorer Day Camp (Renamed)");
    assert.equal(notSuppressed.proposedChanges["name"].contradictsRecentApproval, true);

    console.log("✓ a change to a recently-approved field reaches review on the re-crawl path, flagged contradictsRecentApproval at any confidence");
  });
}

// ─── 4b. campfit#157: a partially extracted price list never replaces live tiers ─

async function testPartialPricingNeverReplacesLiveTiers() {
  const html = `<html><body><main><h1>Mountain Explorers Day Camp</h1>
    <p>Standard rate: $350 per week</p><p>Members $300</p></main></body></html>`;
  const livePricing = [
    { id: "price-std", label: "Standard rate: $350 per week", amount: 350, unit: "PER_WEEK" as const, durationWeeks: null, ageQualifier: null, discountNotes: null },
    { id: "price-mem", label: "Members $300", amount: 300, unit: "PER_WEEK" as const, durationWeeks: null, ageQualifier: null, discountNotes: null },
  ];
  // Only the first tier states its unit on the page.
  const specs: StubProposalSpec[] = [
    { fieldPath: "items[0].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
    { fieldPath: "items[0].pricing[0].amount", candidateValue: 350, needle: "$350 per week" },
    { fieldPath: "items[0].pricing[0].unit", candidateValue: "PER_WEEK", needle: "$350 per week" },
    { fieldPath: "items[0].pricing[1].amount", candidateValue: 300, needle: "Members $300" },
  ];
  const result = await runTraverseRecrawlForCamp({
    campId: "camp-partial-price",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "camp-partial-price", pricing: livePricing as unknown as Camp["pricing"] }),
    provider: createStubProvider(specs, { model: "stub-partial-price" }),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(html),
    log: () => {},
  });
  assert.equal(result.ok, true, result.error ?? "");
  assert.ok(
    !("pricing" in result.proposedChanges),
    "a price list missing a tier's unit must not become a pricing diff — approving [$350] would DELETE the live Members tier"
  );
  const warnings = result.operatorWarnings ?? [];
  assert.ok(warnings.some((w) => w.includes('"Members $300" dropped: no unit')), `dropped tier must be named: ${JSON.stringify(warnings)}`);
  assert.ok(warnings.some((w) => w.startsWith("pricing change withheld")), "the withheld pricing change must be recorded");
  console.log("✓ campfit#157: a partially extracted price list is withheld (no replace diff that would delete a live tier), with operator warnings");
}

// ─── Traverse 2.0+: an incomplete extraction withholds list updates ───
//
// The page states the existing $425 tier and a new $395 tier, then more text
// that the content cap cuts off. Traverse reports the run partial
// (content-truncated). The camp also holds a $525 tier the read text does not
// mention; it may sit in the unread text. A list from a partial read can
// neither replace the live list (it would delete the $525 tier) nor be merged
// into it safely, so the pricing update is withheld and named. The scalar is
// still proposed. The control run (no cap) proves the pricing change exists
// when the page is read in full.

async function testIncompleteRunWithholdsListUpdates() {
  const filler = "Further sessions, the extended-week rate and aftercare details are listed below. ".repeat(80);
  const html = `<html><body><main><h1>Mountain Explorers Day Camp</h1>
    <p>Boulder, Colorado</p><p>$425 per week</p><p>$395 early bird</p><p>${filler}</p></main></body></html>`;
  const livePricing = [
    { id: "price-std", label: "$425 per week", amount: 425, unit: "PER_WEEK" as const, durationWeeks: null, ageQualifier: null, discountNotes: null },
    { id: "price-ext", label: "$525 per week", amount: 525, unit: "PER_WEEK" as const, durationWeeks: null, ageQualifier: null, discountNotes: null },
  ];
  const specs: StubProposalSpec[] = [
    { fieldPath: "items[0].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
    { fieldPath: "items[0].city", candidateValue: "Boulder", needle: "Boulder, Colorado" },
    { fieldPath: "items[0].pricing[0].amount", candidateValue: 425, needle: "$425 per week" },
    { fieldPath: "items[0].pricing[0].unit", candidateValue: "PER_WEEK", needle: "$425 per week" },
    { fieldPath: "items[0].pricing[1].amount", candidateValue: 395, needle: "$395 early bird" },
    { fieldPath: "items[0].pricing[1].unit", candidateValue: "PER_WEEK", needle: "$395 early bird" },
  ];
  const run = (maxContentChars?: number) => runTraverseRecrawlForCamp({
    campId: "camp-incomplete",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "camp-incomplete", city: "", pricing: livePricing as unknown as Camp["pricing"] }),
    provider: createStubProvider(specs, { model: "stub-incomplete" }),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(html),
    maxContentChars,
    log: () => {},
  });

  const complete = await run();
  assert.equal(complete.ok, true, complete.error ?? "");
  assert.equal(complete.incomplete, undefined, "a fully read page is not marked incomplete");
  assert.equal(complete.proposedChanges.pricing?.mode, "update", "control: the read list replaces the live list when the page was read in full");
  assert.equal(complete.rawExtraction.withheldListFields, undefined, "a complete run withholds nothing");

  const partial = await run(400);
  assert.equal(partial.ok, true, partial.error ?? "");
  assert.equal(partial.incomplete?.reason, "content-truncated", `run must be marked incomplete: ${JSON.stringify(partial.warnings)}`);
  assert.equal(partial.proposedChanges.city?.new, "Boulder", "a scalar read from the page is still proposed");
  assert.ok(!("pricing" in partial.proposedChanges), "no list update from an incomplete run");
  assert.deepEqual(partial.rawExtraction.withheldListFields, ["pricing"], "the proposal names the withheld list for the review page");
  const warnings = partial.operatorWarnings ?? [];
  assert.ok(warnings.some((w) => w.startsWith("extraction incomplete (content-truncated)")), `operator must see the incomplete run: ${JSON.stringify(warnings)}`);
  assert.ok(warnings.some((w) => w.startsWith("pricing change withheld")), "the withheld list change is named in the crawl log");
  console.log("✓ Traverse partial run: marked incomplete, list updates withheld and named, scalars kept");
}

// ─── TRAVERSE_CHUNK_SIZE reaches extract() on the recrawl path ───

async function testChunkSizeReachesExtraction() {
  const paragraphs = Array.from({ length: 100 }, (_, i) => `<p>Session ${i + 1}: outdoor exploring, climbing and river games for the whole week.</p>`).join("");
  const html = `<html><body><main><h1>Mountain Explorers Day Camp</h1>${paragraphs}</main></body></html>`;
  const specs: StubProposalSpec[] = [
    { fieldPath: "items[0].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
  ];
  const run = async (chunkSize: string | undefined, catalog = false) => {
    const previous = process.env.TRAVERSE_CHUNK_SIZE;
    if (chunkSize === undefined) delete process.env.TRAVERSE_CHUNK_SIZE;
    else process.env.TRAVERSE_CHUNK_SIZE = chunkSize;
    try {
      return await runTraverseRecrawlForCamp({
        catalog, campId: "camp-chunks", websiteUrl: "https://avid4.com/day-camps/colorado/", campName: "Mountain Explorers Day Camp",
        current: makeCamp({ id: "camp-chunks" }), provider: createStubProvider(specs, { model: "stub-chunks" }),
        store: createInMemorySnapshotStore(), mode: "live-with-capture", fetchOptions: makeFixtureFetchOptions(html), log: () => {},
      });
    } finally {
      if (previous === undefined) delete process.env.TRAVERSE_CHUNK_SIZE;
      else process.env.TRAVERSE_CHUNK_SIZE = previous;
    }
  };
  const byDefault = await run(undefined);
  const retry = await run(undefined, true);
  assert.ok(retry.providerCalls > 1, "focused retries split a dense catalog before the default limit");
  const small = await run("1000");
  assert.equal(byDefault.providerCalls, 1, "the page fits one default-size chunk");
  assert.ok(small.providerCalls > 1, `a 1000-char chunk size splits the page into several calls (got ${small.providerCalls})`);
  console.log(`✓ TRAVERSE_CHUNK_SIZE reaches extract(): ${byDefault.providerCalls} call(s) by default, ${small.providerCalls} at 1000 chars`);
}

// ─── 5. AC7: admin-authored site hints reach the provider's fieldHints ───

async function testSiteHintsReachProviderCall(catalog = false) {
  const html = loadFixture("avid4-healthy.html");
  let capturedFieldHints: Record<string, string> | undefined;

  const capturingProvider: ExtractionProvider = {
    name: "capturing-stub",
    async extract(input): Promise<ProviderExtractionOutput> {
      capturedFieldHints = input.fieldHints;
      return { proposals: [], raw: { response: "{}", model: "capturing-stub" } };
    },
  };

  const hintText = "Prices for this domain are listed in the FAQ accordion, not the pricing table.";
  const result = await runTraverseRecrawlForCamp({
    campId: "camp-5",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "camp-5" }),
    siteHints: [hintText],
    neighborhoods: ["West Park"],
    catalog,
    provider: capturingProvider,
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(html),
    log: () => {},
  });

  assert.ok(capturedFieldHints, "the provider must receive a fieldHints object");
  const values = Object.values(capturedFieldHints ?? {});
  assert.ok(values.includes(hintText), "the admin-authored site hint text must reach the provider's fieldHints");
  assert.equal("items[].neighborhood" in capturedFieldHints, !catalog);
  // The static per-field hints (traverse-schema.ts's CAMP_FIELD_HINTS) must
  // still be present too — the site hint AUGMENTS, never replaces them.
  assert.ok(
    Object.keys(capturedFieldHints ?? {}).some((k) => k.startsWith("items[]")),
    "the static CAMP_FIELD_HINTS entries must still be present alongside the site hint"
  );
  // No proposals from an empty extraction result → a clean "0 items" failure, not a crash.
  assert.equal(result.ok, false);
  assert.equal(result.error, "traverse-recrawl:no-items: traverse extracted zero items from this page");

  console.log("✓ AC7: admin-authored CrawlSiteHint rows reach the extraction provider's fieldHints, merged with the static per-field hints");
}

// ─── 7. Wave 2 gap (a): neighborhoods enum-constraint reaches the provider ─

async function testNeighborhoodHintReachesProviderCall() {
  const html = loadFixture("avid4-healthy.html");
  let capturedFieldHints: Record<string, string> | undefined;

  const capturingProvider: ExtractionProvider = {
    name: "capturing-stub-neighborhoods",
    async extract(input): Promise<ProviderExtractionOutput> {
      capturedFieldHints = input.fieldHints;
      return { proposals: [], raw: { response: "{}", model: "capturing-stub-neighborhoods" } };
    },
  };

  const neighborhoods = ["Baker", "Highland", "RiNo"];
  const siteHintText = "Registration links are behind a 'Programs' tab, not the homepage nav.";

  const result = await runTraverseRecrawlForCamp({
    campId: "camp-6",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "camp-6" }),
    siteHints: [siteHintText],
    neighborhoods,
    provider: capturingProvider,
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(html),
    log: () => {},
  });

  assert.ok(capturedFieldHints, "the provider must receive a fieldHints object");
  const neighborhoodHint = (capturedFieldHints ?? {})["items[].neighborhood"];
  assert.ok(neighborhoodHint, "a dedicated items[].neighborhood field hint must be present");
  assert.ok(
    neighborhoods.every((n) => neighborhoodHint!.includes(n)),
    "the neighborhood hint must list every known neighborhood name"
  );
  assert.match(
    neighborhoodHint!,
    /one of these known neighborhoods, or null if not found/,
    "must mirror the retired llm-provider.ts buildPrompt's nbhdRule wording"
  );
  // The admin site hint must still coexist alongside the neighborhood hint —
  // the neighborhoods seam augments extraFieldHints, it doesn't replace it.
  const values = Object.values(capturedFieldHints ?? {});
  assert.ok(values.includes(siteHintText), "an admin site hint passed alongside neighborhoods must still reach the provider");
  // No proposals from an empty extraction result → a clean "0 items" failure, not a crash.
  assert.equal(result.ok, false);
  assert.equal(result.error, "traverse-recrawl:no-items: traverse extracted zero items from this page");

  console.log("✓ Wave 2 gap (a): the restored neighborhoods enum-constraint reaches the provider's fieldHints under items[].neighborhood, alongside admin site hints");
}

// ─── 8. AC1: all five named re-crawl routes still funnel through the ONE
// shared runCrawlPipeline choke point (structural, no DB/network) ─────────

const ROOT_DIR = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "..");

const FIVE_CALL_SITE_ROUTES = [
  "app/api/admin/camps/[campId]/crawl/route.ts",
  "app/api/admin/providers/[providerId]/crawl/route.ts",
  "app/api/admin/crawl/start/route.ts",
  "app/api/admin/crawl/onboard-url/route.ts",
  "app/api/admin/assistant/route.ts",
] as const;

async function testAllFiveCallSitesInvokeSharedPipeline() {
  for (const relPath of FIVE_CALL_SITE_ROUTES) {
    const source = fs.readFileSync(path.join(ROOT_DIR, relPath), "utf8");
    assert.match(source, /import\s*{[^}]*\bqueueStaffCrawl\b[^}]*}\s*from\s*['"]@\/lib\/admin\/staff-crawl['"]/,
      `${relPath} must import the staff crawl queue`);
    assert.match(source, /await\s+queueStaffCrawl\s*\(/, `${relPath} must enqueue the requested crawl`);
    assert.doesNotMatch(source, /\brunCrawlPipeline\s*\(/, `${relPath} must leave execution to the worker`);
    // None of the five may call the retired per-camp extraction path directly.
    assert.doesNotMatch(
      source,
      /extractCampDataFromUrl|llm-extractor/,
      `${relPath} must not reference the retired hand-rolled extraction path directly`
    );
  }
  const worker = fs.readFileSync(path.join(ROOT_DIR, "lib/admin/staff-crawl-worker.ts"), "utf8");
  assert.match(worker, /import\s*{[^}]*\brunCrawlPipeline\b[^}]*}\s*from\s*['"]@\/lib\/ingestion\/crawl-pipeline['"]/);
  assert.match(worker, /const request = await claimStaffCrawl\([\s\S]*?await runCrawlPipeline\(\{\s*\.\.\.staffCrawlOptions\(request\)/,
    "the worker must pass the claimed request to the shared crawl pipeline");
  assert.doesNotMatch(worker, /extractCampDataFromUrl|llm-extractor/);
  console.log(`✓ AC1: all ${FIVE_CALL_SITE_ROUTES.length} named re-crawl routes still funnel through the shared runCrawlPipeline choke point`);
}

// ─── 9. crawl/start's campIds sweep: multiple unrelated camps in one run,
// isolated from each other's outcome ───────────────────────────────────────

async function testCampIdsSweepIsolatesFailures() {
  const healthyHtml = loadFixture("avid4-healthy.html");
  const multiHtml = loadFixture("avid4-multi-item.html");

  // Camp A: a normal single-item page — succeeds.
  const campA = await runTraverseRecrawlForCamp({
    campId: "sweep-camp-a",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "sweep-camp-a", city: "" }),
    provider: createStubProvider(
      [
        { fieldPath: "items[].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
        { fieldPath: "items[].city", candidateValue: "Boulder", needle: "Boulder, Colorado" },
      ],
      { model: "stub-sweep-a" }
    ),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(healthyHtml),
    log: () => {},
  });

  // Camp B: an unrelated shared-listing page whose items don't match this
  // camp's own name — fails as ambiguous, in the SAME sweep run.
  const campB = await runTraverseRecrawlForCamp({
    campId: "sweep-camp-b",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Some Other Sweep Camp Entirely",
    current: makeCamp({ id: "sweep-camp-b", name: "Some Other Sweep Camp Entirely", slug: "some-other-sweep-camp" }),
    provider: createStubProvider(
      [
        { fieldPath: "items[0].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
        { fieldPath: "items[1].name", candidateValue: "Junior Rangers Day Camp", needle: "Junior Rangers Day Camp" },
      ],
      { model: "stub-sweep-b" }
    ),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(multiHtml),
    log: () => {},
  });

  assert.equal(campA.ok, true, "camp A must succeed independently of camp B's outcome");
  assert.ok(campA.proposedChanges["city"], "camp A's own city change must be proposed");
  assert.equal(campB.ok, false, "camp B must fail (ambiguous) independently of camp A's success");
  assert.deepEqual(campB.proposedChanges, {}, "camp B's failure must not leak any of camp A's proposed fields");
  assert.notEqual(campA.matchedItemName, campB.matchedItemName);

  console.log("✓ crawl/start's campIds sweep: multiple unrelated camps in one run succeed/fail independently, no cross-camp leakage");
}

// ─── 10. crawl/onboard-url's trailing re-crawl of a just-created camp ─────

async function testOnboardUrlTrailingRecrawlPopulatesPlaceholderCamp() {
  const html = loadFixture("avid4-healthy.html");
  const specs: StubProposalSpec[] = [
    { fieldPath: "items[].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
    { fieldPath: "items[].city", candidateValue: "Boulder", needle: "Boulder, Colorado" },
  ];

  // Mirrors onboard-url's shape: a brand-new Camp row just INSERTed with
  // dataConfidence='PLACEHOLDER' and no fieldSources history yet (nothing has
  // ever been approved for it), immediately re-crawled.
  const result = await runTraverseRecrawlForCamp({
    campId: "onboard-new-camp-1",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({
      id: "onboard-new-camp-1",
      dataConfidence: "PLACEHOLDER",
      city: "",
    }),
    fieldSources: undefined,
    provider: createStubProvider(specs, { model: "stub-onboard-trailing" }),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeFixtureFetchOptions(html),
    log: () => {},
  });

  assert.equal(result.ok, true, "the trailing re-crawl of a just-created placeholder camp must succeed");
  assert.ok(result.proposedChanges["city"], "a populate-mode proposal must be produced (no prior approval history to suppress against)");
  assert.equal(result.proposedChanges["city"].mode, "populate");

  console.log("✓ crawl/onboard-url's trailing re-crawl of a newly-created placeholder camp populates cleanly with no suppression history");
}

// ─── 11. AC6 (campfit#53 spa-ingestion): requiresRender fails closed ─────
//
// A Vercel-route recrawl (this adapter's ONLY execution context — see its
// file doc) of a Provider.requiresRender:true camp must surface a typed
// invalid-config FetchError, never a crash and never a silently-accepted
// empty-shell "success". No `fetchOptions.renderImpl` is configured here,
// mirroring every real Vercel route's `TraversePipelineDeps`/`CrawlOptions`
// today (crawl-pipeline.ts never sets one for the camp strategy).

async function testRequiresRenderFailsClosedWithNoRenderer() {
  const result = await runTraverseRecrawlForCamp({
    campId: "camp-requires-render-1",
    websiteUrl: "https://spa-provider.example/camp",
    campName: "SPA Provider Camp",
    current: makeCamp({ id: "camp-requires-render-1" }),
    requiresRender: true,
    provider: createStubProvider([], { model: "stub-requires-render" }),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    // Deliberately NO fetchOptions.renderImpl — mirrors every Vercel route.
    log: () => {},
  });

  assert.equal(result.ok, false, "a requiresRender camp recrawled with no renderImpl configured must fail (never a silent success)");
  assert.ok(result.error?.startsWith("invalid-config:"), `expected a typed invalid-config error, got: ${result.error}`);
  assert.equal(result.itemCount, 0, "no items were ever grouped — the fetch itself never happened");
  assert.equal(Object.keys(result.proposedChanges).length, 0, "no changes are ever proposed from a failed, unrendered fetch");

  console.log("✓ AC6: Provider.requiresRender with no renderImpl configured fails closed with a typed invalid-config error, never a crash or silent empty-shell success");
}

// ─── 12. campfit#77 AC1: conditional GET — 304 skips extraction, records
// crawl freshness, zero provider calls ────────────────────────────────────

async function testConditionalGet304SkipsExtractionAndRefreshesFreshness() {
  const html = loadFixture("avid4-healthy.html");
  const etag = '"v1-abc"';
  const lastModified = "Wed, 01 Jan 2025 00:00:00 GMT";
  const store = createInMemorySnapshotStore();

  // Run 1 — seed: a fresh 200 that captures a snapshot WITH validators
  // (etag/last-modified). An empty store means no conditional GET is attempted,
  // so this is a plain first fetch.
  const seedProbe = newProbe();
  const seedSpecs: StubProposalSpec[] = [
    { fieldPath: "items[].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
    { fieldPath: "items[].city", candidateValue: "Boulder", needle: "Boulder, Colorado" },
  ];
  const seed = await runTraverseRecrawlForCamp({
    campId: "camp-304",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "camp-304", city: "" }),
    provider: createStubProvider(seedSpecs, { model: "stub-304-seed" }),
    store,
    mode: "live-with-capture",
    fetchOptions: makeValidatorFetchOptions(html, etag, lastModified, "200", seedProbe),
    log: () => {},
  });
  assert.equal(seed.ok, true, "seed run must succeed and capture a snapshot with validators");
  assert.equal(seed.notModified ?? false, false, "the seeding 200 is not a 304");
  assert.ok(seed.snapshot.bodyHash, "seed run must capture a snapshot bodyHash");

  // Run 2 — the store now holds a validated prior: a conditional GET must send
  // If-None-Match/If-Modified-Since and receive a bodyless 304. The provider
  // throws-on-call so any accidental extraction is caught independently of
  // telemetry.
  const probe = newProbe();
  const providerCounter = { calls: 0 };
  const result = await runTraverseRecrawlForCamp({
    campId: "camp-304",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "camp-304", city: "" }),
    // Same provider identity as the seed: the fingerprint covers it, so a
    // different model would (correctly) be asked to read the page again.
    provider: makeThrowingProvider(providerCounter, "stub-extraction-provider:stub-304-seed"),
    store,
    mode: "live-with-capture",
    fetchOptions: makeValidatorFetchOptions(html, etag, lastModified, "304-when-validated", probe),
    // What the crawl pipeline passes: the fingerprint the seed's complete
    // extraction recorded. A 304 skips extraction only when the re-served
    // body is the text that extraction read.
    priorContentFingerprint: seed.contentFingerprint,
    log: () => {},
  });

  assert.ok(seed.contentFingerprint, "a completed extraction reports the fingerprint of the text it read");
  assert.equal(providerCounter.calls, 0, "extract() must never be called on a 304 (throwing-provider counter proves it)");
  assert.equal(result.ok, true, "a 304 is a successful freshness check");
  assert.equal(result.notModified, true, "a 304 must surface notModified: true");
  assert.equal(result.providerCalls, 0, "zero provider calls on a 304 (telemetry)");
  assert.equal(result.tokensUsed, null, "no tokens used on a 304 — extraction never ran");
  assert.deepEqual(result.proposedChanges, {}, "a 304 proposes nothing");
  assert.equal(result.itemCount, 0, "a 304 selects/groups no items");
  assert.equal(result.matchedItemName, null, "a 304 matches no item");
  assert.ok(result.snapshot.bodyHash, "the re-served prior snapshot's provenance is present");
  assert.equal(result.snapshot.bodyHash, seed.snapshot.bodyHash, "the 304 re-serves the byte-identical prior snapshot");

  // Freshness seam: recordRecrawlFreshness writes ONLY lastCrawledAt (crawl
  // freshness), never lastVerifiedAt/dataConfidence — asserted directly against
  // a fake pool with a fixed clock (AC1 amendment, issue #77).
  const checkedAt = new Date("2026-07-10T12:00:00.000Z");
  const queries: { text: string; values: unknown[] }[] = [];
  const fakePool = {
    query: async (text: string, values: unknown[]) => {
      queries.push({ text, values });
      return { rowCount: 1 };
    },
  };
  const updated = await recordRecrawlFreshness(fakePool as never, { campId: "camp-304", checkedAt });
  assert.equal(updated, true, "a present camp row reports updated: true");
  assert.equal(queries.length, 1, "exactly one UPDATE is issued");
  assert.match(queries[0].text, /UPDATE "Camp" SET "lastCrawledAt" = COALESCE\(\$1::timestamptz, now\(\)\) WHERE id = \$2/, "writes lastCrawledAt for the exact camp id, parameterized");
  assert.doesNotMatch(queries[0].text, /lastVerifiedAt|dataConfidence/, "must NEVER touch lastVerifiedAt/dataConfidence — verification authority is untouched (AC1 amendment)");
  assert.deepEqual(queries[0].values, [checkedAt, "camp-304"], "exact checkedAt + campId params");
  const missingPool = { query: async () => ({ rowCount: 0 }) };
  assert.equal(
    await recordRecrawlFreshness(missingPool as never, { campId: "gone", checkedAt }),
    false,
    "a missing/deleted camp row is observable as updated: false"
  );

  console.log("✓ campfit#77 AC1: an unchanged page (304) sends validators, transfers no body, runs zero provider calls, skips extraction/selection/diff/proposal, and records crawl freshness (lastCrawledAt only)");
}

// ─── 13. campfit#77 AC2: a changed page's fresh 200 behaves exactly as today ─

async function testConditionalGet200PreservesChangedPageBehavior() {
  const html = loadFixture("avid4-healthy.html");
  const specs: StubProposalSpec[] = [
    { fieldPath: "items[].name", candidateValue: "Mountain Explorers Day Camp", needle: "Mountain Explorers Day Camp" },
    { fieldPath: "items[].city", candidateValue: "Boulder", needle: "Boulder, Colorado" },
  ];

  // Baseline: the pre-#77 plain path. An EMPTY store means no conditional GET is
  // attempted even though the adapter now opts in — byte-for-byte the old fetch.
  const baselineProbe = newProbe();
  const baseline = await runTraverseRecrawlForCamp({
    campId: "camp-200",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "camp-200", city: "" }),
    provider: createStubProvider(specs, { model: "stub-200-baseline" }),
    store: createInMemorySnapshotStore(),
    mode: "live-with-capture",
    fetchOptions: makeValidatorFetchOptions(html, '"old"', "Wed, 01 Jan 2025 00:00:00 GMT", "200", baselineProbe),
    log: () => {},
  });
  assert.equal(baseline.ok, true, "baseline plain-path recrawl succeeds");
  assert.ok(baseline.proposedChanges["city"], "baseline produces the city populate");

  // Revalidating changed-200: seed a prior (old etag/last-modified), then serve a
  // fresh 200 with a NEW etag. Validators ARE sent, but a changed 200 does NOT
  // short-circuit — full fetch -> extract -> computeDiff runs, with output
  // identical to the baseline plain path.
  const store = createInMemorySnapshotStore();
  const seedProbe = newProbe();
  await runTraverseRecrawlForCamp({
    campId: "camp-200",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "camp-200", city: "" }),
    provider: createStubProvider(specs, { model: "stub-200-seed" }),
    store,
    mode: "live-with-capture",
    fetchOptions: makeValidatorFetchOptions(html, '"old"', "Wed, 01 Jan 2025 00:00:00 GMT", "200", seedProbe),
    log: () => {},
  });

  const probe = newProbe();
  const providerCounter = { calls: 0 };
  const changedStub = createStubProvider(specs, { model: "stub-200-changed" });
  const countingProvider: ExtractionProvider = {
    name: "counting-changed-200",
    async extract(input): Promise<ProviderExtractionOutput> {
      providerCounter.calls++;
      return changedStub.extract(input);
    },
  };
  const changed = await runTraverseRecrawlForCamp({
    campId: "camp-200",
    websiteUrl: "https://avid4.com/day-camps/colorado/",
    campName: "Mountain Explorers Day Camp",
    current: makeCamp({ id: "camp-200", city: "" }),
    provider: countingProvider,
    store,
    mode: "live-with-capture",
    // A NEW etag => the server treats the page as changed, returns a fresh 200.
    fetchOptions: makeValidatorFetchOptions(html, '"new"', "Thu, 02 Jan 2025 00:00:00 GMT", "200", probe),
    log: () => {},
  });

  assert.equal(changed.notModified ?? false, false, "a fresh 200 is not notModified");
  assert.ok(providerCounter.calls > 0, "a changed 200 calls the provider (full extraction ran)");
  assert.deepEqual(
    changed.proposedChanges,
    baseline.proposedChanges,
    "a changed 200 produces byte-identical proposedChanges to the pre-#77 plain path (AC2 regression lock)"
  );
  assert.equal(changed.matchedItemName, baseline.matchedItemName, "the matched item is unchanged from the plain path");
  // Note: duplicate-only array growth => `update` remains locked by #108's
  // testComputeDiffBehaviorTable above (unchanged, not re-asserted here).

  console.log("✓ campfit#77 AC2: a changed page's fresh 200 still sends validators, reads the body, runs full extraction, and produces output identical to the pre-#77 plain path");
}

// ─── 14. campfit#77 DOD-RENDER: rendered recrawls never use HTTP validators ─

async function testConditionalGetDoesNotApplyToRenderedRecrawl() {
  const html = loadFixture("avid4-healthy.html");
  const etag = '"render-prior"';
  const lastModified = "Wed, 01 Jan 2025 00:00:00 GMT";
  const store = createInMemorySnapshotStore();

  // Seed a validated prior snapshot for this camp, so we can prove a rendered
  // recrawl neither sends nor reuses those HTTP validators.
  const seedProbe = newProbe();
  await runTraverseRecrawlForCamp({
    campId: "camp-render",
    websiteUrl: "https://spa-provider.example/camp",
    campName: "SPA Provider Camp",
    current: makeCamp({ id: "camp-render", name: "SPA Provider Camp", slug: "spa-provider-camp" }),
    provider: createStubProvider(
      [{ fieldPath: "items[].name", candidateValue: "SPA Provider Camp", needle: "Mountain Explorers Day Camp" }],
      { model: "stub-render-seed" }
    ),
    store,
    mode: "live-with-capture",
    fetchOptions: makeValidatorFetchOptions(html, etag, lastModified, "200", seedProbe),
    log: () => {},
  });

  // Recrawl the SAME camp as requiresRender:true with NO renderImpl — every
  // Vercel route's real configuration. A validator probe is injected; the render
  // path must never issue an HTTP conditional GET with it.
  const probe = newProbe();
  const result = await runTraverseRecrawlForCamp({
    campId: "camp-render",
    websiteUrl: "https://spa-provider.example/camp",
    campName: "SPA Provider Camp",
    current: makeCamp({ id: "camp-render", name: "SPA Provider Camp", slug: "spa-provider-camp" }),
    requiresRender: true,
    provider: createStubProvider([], { model: "stub-render" }),
    store,
    mode: "live-with-capture",
    fetchOptions: makeValidatorFetchOptions(html, etag, lastModified, "304-when-validated", probe),
    log: () => {},
  });

  assert.equal(result.ok, false, "a requiresRender camp with no renderImpl still fails closed");
  assert.ok(result.error?.startsWith("invalid-config:"), `expected a typed invalid-config error, got: ${result.error}`);
  assert.equal(result.notModified ?? false, false, "a rendered recrawl is never notModified — revalidation does not apply to render:true");
  assert.equal(result.itemCount, 0, "no items were grouped from a failed rendered fetch");

  console.log("✓ campfit#77 DOD-RENDER: a rendered recrawl never sends/reuses HTTP validators and retains fail-closed semantics even with a validated prior snapshot in the store");
}

// ─── 15. campfit#77 wiring: crawl-pipeline routes a notModified recrawl to the
// crawl-freshness seam and skips proposal/provider work (structural — the full
// DB path is exercised by the DB-backed integration suite, NOT_VERIFIED here
// with no TEST_DATABASE_URL) ───────────────────────────────────────────────

async function testCrawlPipelineWiresNotModifiedToFreshnessSeam() {
  const source = fs.readFileSync(path.join(ROOT_DIR, "lib/ingestion/crawl-pipeline.ts"), "utf8");
  assert.match(
    source,
    /import\s*{[^}]*\brecordRecrawlFreshness\b[^}]*}\s*from\s*['"]\.\/recrawl-freshness['"]/,
    "crawl-pipeline must import the crawl-freshness seam"
  );
  assert.match(
    source,
    /else if \(result\.notModified \|\| result\.contentUnchanged\)/,
    "crawl-pipeline must branch on result.notModified BEFORE the changed-page proposal block"
  );
  assert.match(
    source,
    /const freshnessUpdated = await recordRecrawlFreshness\(pool, \{ campId: camp\.id \}\)/,
    "the notModified branch must record crawl freshness (lastCrawledAt) for the exact camp, and consume the boolean return"
  );
  assert.match(
    source,
    /if \(!freshnessUpdated\) \{\s*console\.warn\(\s*`\[crawl\] freshness update skipped: camp \$\{camp\.id\} no longer exists/,
    "a missing/deleted camp row (false return) must be surfaced via a warning, not silently swallowed (review finding L1)"
  );
  console.log("✓ campfit#77 wiring: crawl-pipeline routes a notModified recrawl to recordRecrawlFreshness before any proposal/provider work, consumes the boolean return, and warns on a deleted-camp miss (full DB path NOT_VERIFIED here — see the DB integration suite)");
}

// ─── Run ────────────────────────────────────────────────────────────────

async function main() {
  testComputeDiffBehaviorTable();
  testSharedD0RelationReplayCorpus();
  await testTimedOutExtraction();
  await testSingleItemPageTargetsKnownCamp();
  await testMultiItemPageMatchesByName();
  await testMultiItemPageAmbiguousFailsLoud();
  await testSuppressionFires();
  await testPartialPricingNeverReplacesLiveTiers();
  await testIncompleteRunWithholdsListUpdates();
  await testChunkSizeReachesExtraction();
  await testSiteHintsReachProviderCall();
  await testSiteHintsReachProviderCall(true);
  await testNeighborhoodHintReachesProviderCall();
  await testAllFiveCallSitesInvokeSharedPipeline();
  await testCampIdsSweepIsolatesFailures();
  await testOnboardUrlTrailingRecrawlPopulatesPlaceholderCamp();
  await testRequiresRenderFailsClosedWithNoRenderer();
  await testConditionalGet304SkipsExtractionAndRefreshesFreshness();
  await testConditionalGet200PreservesChangedPageBehavior();
  await testConditionalGetDoesNotApplyToRenderedRecrawl();
  await testCrawlPipelineWiresNotModifiedToFreshnessSeam();
  console.log("\ntraverse recrawl adapter verification passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
