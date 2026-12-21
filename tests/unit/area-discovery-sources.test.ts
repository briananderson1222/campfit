import type { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { directory } from "@/lib/communities";
import { DEFAULT_DISCOVERY_SOURCE_KEY, DISCOVERY_SOURCES, getDiscoverySource } from "@/lib/ingestion/discovery";
import { normalizeDomain } from "@/lib/ingestion/discovery/dedupe";
import { runDiscovery } from "@/lib/ingestion/discovery/runner";
import type { DiscoverySource } from "@/lib/ingestion/discovery/types";

const AREAS = [
  { key: "albuquerque-camp-programs", slug: "albuquerque", city: "Albuquerque" },
  { key: "austin-camp-programs", slug: "austin", city: "Austin" },
];

// Any database call fails the test: offline runs must never reach one.
const noDatabase = { query: () => { throw new Error("database used"); } } as unknown as Pool;

describe.each(AREAS)("$key", ({ key, slug, city }) => {
  const source = getDiscoverySource(key)!;

  it("is an opt-in source reviewed in its own area", () => {
    expect(source).toMatchObject({ communitySlug: slug, respectPriorDecisions: true });
    expect(DEFAULT_DISCOVERY_SOURCE_KEY).not.toBe(key);
    expect(directory.includes(slug, city)).toBe(true);
  });

  it("lists distinct first-party leads with notes and no prices", async () => {
    const { candidates } = await source.discover();
    expect(candidates.length).toBeGreaterThanOrEqual(5);
    const domains = candidates.map(c => normalizeDomain(c.websiteUrl));
    expect(new Set(domains).size).toBe(candidates.length);
    expect(new Set(candidates.map(c => c.name)).size).toBe(candidates.length);
    for (const lead of candidates) {
      expect(directory.includes(slug, lead.city ?? ''), lead.name).toBe(true);
      expect(lead.websiteUrl).toMatch(/^https:\/\/[^/]+\/\S+/);
      expect(lead.provenanceExcerpt?.length).toBeGreaterThan(40);
      expect(lead.provenanceExcerpt).not.toMatch(/\$\s?\d|\d\s?USD\b/);
    }
  });

  it("dry-runs offline the same way every time, with no database", async () => {
    const first = await runDiscovery(source, { dryRun: true, offline: true, pool: noDatabase });
    const second = await runDiscovery(source, { dryRun: true, offline: true, pool: noDatabase });
    expect(second).toEqual(first);
    expect(first.retrievedAt.toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(first.communitySlug).toBe(slug);
    expect(first.enqueuedNew).toBe(first.discovered);
    expect(first.outcomes.every(o => !o.candidateId)).toBe(true);
  });
});

describe("offline discovery", () => {
  const stub: DiscoverySource = {
    key: "stub", label: "Stub", communitySlug: "albuquerque",
    async discover() {
      return {
        discoveryQuery: "stub", retrievedAt: new Date(0),
        candidates: [
          { name: "Mesa Camp", websiteUrl: "https://mesa.example/camp", city: "Albuquerque" },
          { name: "Mesa Camp Again", websiteUrl: "https://www.mesa.example/other", city: "Albuquerque" },
          { name: "Front Range Camp", websiteUrl: "https://range.example/camp", city: "Denver" },
        ],
      };
    },
  };

  it("keeps the area boundary and in-file duplicate checks", async () => {
    const summary = await runDiscovery(stub, { dryRun: true, offline: true });
    expect(summary.outcomes.map(o => o.disposition)).toEqual([
      "enqueued-new", "skipped-duplicate", "excluded-out-of-metro",
    ]);
  });

  it("refuses to write", async () => {
    await expect(runDiscovery(stub, { offline: true, pool: noDatabase })).rejects.toThrow("dry run");
  });

  it("leaves the Denver sources and default unchanged", () => {
    expect(DEFAULT_DISCOVERY_SOURCE_KEY).toBe("denver-rec-centers");
    expect(DISCOVERY_SOURCES.filter(s => s.key.startsWith("denver-")).every(s => s.communitySlug === "denver")).toBe(true);
  });
});
