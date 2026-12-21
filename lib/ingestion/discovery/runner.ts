/**
 * lib/ingestion/discovery/runner.ts — the discovery orchestration (I22 / #52).
 *
 * runDiscovery ties the pieces together for one source run:
 *   1. source.discover()              — raw candidates + provenance
 *   2. Community boundary filter   — out-of-metro candidates excluded (R1/AC1)
 *   3. dedupe classification          — against onboarded providers AND already-
 *                                       queued candidates (R2/AC2)
 *   4. enqueueCandidate               — new + near-duplicate candidates land in
 *                                       the queue with provenance (R4); exact
 *                                       duplicates are skipped.
 *
 * It NEVER creates a Provider — onboarding is a separate, human-triggered action
 * (approveProviderCandidate). The returned summary is the AC1 evidence surface.
 */
import type { Pool, PoolClient } from "pg";

import { getPool } from "@/lib/db";
import { classifyCandidate, normalizeDomain, normalizeName, type DedupeTarget } from "./dedupe";
import { directory } from "../../communities";
import {
  enqueueCandidate,
  ensureProviderCandidateSchema,
  listPendingCandidateDedupeTargets,
  listProviderDedupeTargets,
} from "./candidate-repository";
import type { DiscoverySource, RawProviderCandidate } from "./types";

export interface DiscoveryOutcome {
  candidate: RawProviderCandidate;
  disposition:
    | "enqueued-new"
    | "enqueued-near-duplicate"
    | "skipped-duplicate"
    | "excluded-out-of-metro";
  detail: string | null;
  /** Populated for enqueued dispositions. */
  candidateId?: string;
}

export interface DiscoverySummary {
  sourceKey: string;
  sourceLabel: string;
  communitySlug: string;
  discoveryQuery: string;
  retrievedAt: Date;
  discovered: number;
  excludedOutOfMetro: number;
  enqueuedNew: number;
  enqueuedNearDuplicate: number;
  skippedDuplicate: number;
  outcomes: DiscoveryOutcome[];
}

export interface RunDiscoveryOptions {
  /** When true, classify and report but write nothing. */
  dryRun?: boolean;
  /** A manual workflow must match the exact number of leads on the selected source. */
  expectedCount?: number;
  /** Dry run with no database: boundary and in-run duplicate checks only. */
  offline?: boolean;
  pool?: Pool | PoolClient;
}

interface DedupeState {
  providers: DedupeTarget[];
  queued: DedupeTarget[];
  coveredDomains: Set<string>;
  priorNames: Set<string>;
}

export async function runDiscovery(
  source: DiscoverySource,
  options: RunDiscoveryOptions = {},
): Promise<DiscoverySummary> {
  const dryRun = options.dryRun ?? false;
  if (options.offline && !dryRun) throw new Error("Offline discovery must be a dry run");
  const pool = options.offline ? null : options.pool ?? getPool();

  const result = await source.discover();

  if (options.expectedCount !== undefined) {
    if (!source.respectPriorDecisions || !result.candidates.length || result.candidates.length !== options.expectedCount) {
      throw new Error("Unexpected provider selection");
    }
  }
  const { providers, queued, coveredDomains, priorNames } = pool
    ? await loadDedupeState(source, result.candidates, pool, options.expectedCount === undefined)
    : { providers: [], queued: [], coveredDomains: new Set<string>(), priorNames: new Set<string>() };

  const summary: DiscoverySummary = {
    sourceKey: source.key,
    sourceLabel: source.label,
    communitySlug: source.communitySlug,
    discoveryQuery: result.discoveryQuery,
    retrievedAt: result.retrievedAt,
    discovered: result.candidates.length,
    excludedOutOfMetro: 0,
    enqueuedNew: 0,
    enqueuedNearDuplicate: 0,
    skippedDuplicate: 0,
    outcomes: [],
  };

  for (const raw of result.candidates) {
    // (1) Metro boundary — hard scope. Out-of-metro is excluded, not queued.
    const local = directory.includes(source.communitySlug, raw.city ?? "");
    if (!local) {
      summary.excludedOutOfMetro++;
      summary.outcomes.push({
        candidate: raw,
        disposition: "excluded-out-of-metro",
        detail: `city "${raw.city ?? "(unknown)"}" is outside the ${source.communitySlug} area`,
      });
      continue;
    }

    // (2) Dedupe classification.
    const domain = normalizeDomain(raw.websiteUrl);
    if ((domain && coveredDomains.has(domain)) || priorNames.has(normalizeName(raw.name))) {
      summary.skippedDuplicate++;
      summary.outcomes.push({
        candidate: raw,
        disposition: "skipped-duplicate",
        detail: "An existing record or prior decision matched. Ask an administrator to check coverage.",
      });
      continue;
    }
    const verdict = classifyCandidate({ name: raw.name, domain }, providers, queued);

    if (verdict.kind === "exact-duplicate") {
      summary.skippedDuplicate++;
      summary.outcomes.push({
        candidate: raw,
        disposition: "skipped-duplicate",
        detail: `${verdict.reason} — matches "${verdict.matched.name}"`,
      });
      continue;
    }

    // (3) Enqueue new + near-duplicate candidates with provenance.
    const nearMatch = verdict.kind === "near-duplicate" ? verdict : null;
    if (dryRun || !pool) {
      summary.outcomes.push({
        candidate: raw,
        disposition: nearMatch ? "enqueued-near-duplicate" : "enqueued-new",
        detail: nearMatch ? nearMatch.reason : null,
      });
      // Mirror the write path's in-run dedupe so dry-run reporting matches a
      // real run (a later identical entry reports as skipped-duplicate).
      queued.push({ id: `dry-${queued.length}`, name: raw.name, domain });
    } else {
      const row = await enqueueCandidate(
        {
          name: raw.name,
          websiteUrl: raw.websiteUrl,
          city: raw.city,
          neighborhood: raw.neighborhood ?? null,
          communitySlug: source.communitySlug,
          sourceKey: source.key,
          sourceLabel: source.label,
          provenanceExcerpt: raw.provenanceExcerpt,
          discoveryQuery: result.discoveryQuery,
          retrievedAt: result.retrievedAt,
          possibleDuplicateOfProviderId: nearMatch ? nearMatch.matched.id : null,
          possibleDuplicateOfName: nearMatch ? nearMatch.matched.name : null,
          duplicateReason: nearMatch ? nearMatch.reason : null,
        },
        pool,
      );
      summary.outcomes.push({
        candidate: raw,
        disposition: nearMatch ? "enqueued-near-duplicate" : "enqueued-new",
        detail: nearMatch ? nearMatch.reason : null,
        candidateId: row.id,
      });
      // Fold this candidate into the in-run dedupe set so a later duplicate in
      // the same source list is caught as an exact duplicate.
      queued.push({ id: row.id, name: raw.name, domain });
    }

    if (nearMatch) summary.enqueuedNearDuplicate++;
    else summary.enqueuedNew++;
  }

  return summary;
}

async function loadDedupeState(
  source: DiscoverySource,
  candidates: RawProviderCandidate[],
  pool: Pool | PoolClient,
  bootstrap: boolean,
): Promise<DedupeState> {
  // Production already has the queue. Only local callers may bootstrap legacy databases.
  if (bootstrap) await ensureProviderCandidateSchema(pool);

  // Dedupe targets are loaded once up front; near-duplicate matching stays
  // against the onboarded-provider snapshot, while exact matching also folds in
  // candidates enqueued earlier in THIS run so intra-run duplicates are caught.
  const providers = await listProviderDedupeTargets(source.communitySlug, pool);
  const queued = await listPendingCandidateDedupeTargets(source.communitySlug, pool);

  // A domain another area's provider uses is covered: never attach names or
  // IDs from another moderator's territory to a local suggestion. A
  // multi-city provider with its own branch here is matched against that
  // local branch instead (the `providers` targets above).
  const domains = candidates.map(c => normalizeDomain(c.websiteUrl)).filter(Boolean);
  const coveredDomains = new Set((await pool.query<{ domain: string }>(
    `SELECT domain FROM "Provider" p WHERE p."communitySlug" <> $1 AND p.domain = ANY($2::text[])
       AND NOT EXISTS (SELECT 1 FROM "Provider" l WHERE l."communitySlug" = $1
         AND l.domain = p.domain AND l."archivedAt" IS NULL)
     UNION SELECT domain FROM "ProviderCandidate" WHERE "communitySlug" <> $1
       AND domain = ANY($2::text[]) AND status = 'PENDING'`, [source.communitySlug, domains],
  )).rows.map(row => row.domain));

  // A camp can exist without a linked provider. Treat even archived sites and
  // reviewed candidates as covered, without surfacing records from another area.
  const priorNames = new Set<string>();
  if (source.respectPriorDecisions) {
    const prior = await pool.query<{ name: string; domain: string | null; url: string | null }>(`
      SELECT name, domain, "websiteUrl" AS url FROM "Provider" WHERE "archivedAt" IS NOT NULL
      UNION ALL SELECT name, domain, "websiteUrl" FROM "ProviderCandidate" WHERE status <> 'PENDING'
      UNION ALL SELECT name, NULL, "websiteUrl" FROM "Camp"`);
    for (const row of prior.rows) {
      const host = normalizeDomain(row.url);
      if (row.domain) coveredDomains.add(row.domain);
      if (host) coveredDomains.add(host);
      priorNames.add(normalizeName(row.name));
    }
  }

  return { providers, queued, coveredDomains, priorNames };
}
