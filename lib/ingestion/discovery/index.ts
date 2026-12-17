/**
 * lib/ingestion/discovery/index.ts — the discovery-source registry (I22 / #52).
 *
 * Mirrors lib/ingestion/sources.ts's INGESTION_SOURCES pattern: a flat registry
 * the CLI resolves a `--source` key against. Curated sources are selected independently.
 */
import { denverRecCenterSource } from "./sources/denver-rec-centers";
import programs from '@/data/discovery/denver-camp-programs.json';
import referrals from '@/data/discovery/denver-camp-referrals.json';
import type { DiscoverySource } from "./types";

const denverPrograms: DiscoverySource = {
  key: "denver-camp-programs",
  label: "Denver metro camp programs",
  communitySlug: "denver",
  respectPriorDecisions: true,
  async discover() {
    return {
      candidates: programs.map(entry => ({ ...entry })),
      discoveryQuery: "Official camp program pages checked December 16, 2026 after a CampUp directory comparison",
      retrievedAt: new Date(),
    };
  },
};

const denverReferrals: DiscoverySource = {
  key: "denver-camp-referrals",
  label: "Denver camp referrals",
  communitySlug: "denver",
  respectPriorDecisions: true,
  async discover() {
    return {
      candidates: referrals.map(entry => ({ ...entry })),
      discoveryQuery: "Provider program pages, registration forms and handbook checked December 16, 2026",
      retrievedAt: new Date(),
    };
  },
};

export const DISCOVERY_SOURCES: DiscoverySource[] = [denverRecCenterSource, denverPrograms, denverReferrals];

export function getDiscoverySource(key: string): DiscoverySource | undefined {
  return DISCOVERY_SOURCES.find((s) => s.key === key);
}

export const DEFAULT_DISCOVERY_SOURCE_KEY = denverRecCenterSource.key;

export * from "./types";
export * from "./runner";
export * from "./candidate-repository";
