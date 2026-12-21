/**
 * lib/ingestion/discovery/index.ts — the discovery-source registry (I22 / #52).
 *
 * Mirrors lib/ingestion/sources.ts's INGESTION_SOURCES pattern: a flat registry
 * the CLI resolves a `--source` key against. Curated sources are selected independently.
 */
import { denverRecCenterSource } from "./sources/denver-rec-centers";
import programs from '@/data/discovery/denver-camp-programs.json';
import referrals from '@/data/discovery/denver-camp-referrals.json';
import albuquerque from '@/data/discovery/albuquerque-camp-programs.json';
import austin from '@/data/discovery/austin-camp-programs.json';
import type { DiscoverySource, RawProviderCandidate } from "./types";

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

// New areas are opt-in only (--source); the default and the manual workflow stay
// on Denver. A fixed check date keeps an offline dry run's report identical.
function checkedPages(key: string, label: string, communitySlug: string, leads: RawProviderCandidate[]): DiscoverySource {
  return {
    key, label, communitySlug, respectPriorDecisions: true,
    async discover() {
      return {
        candidates: leads.map(entry => ({ ...entry })),
        discoveryQuery: "Official camp program pages checked December 20–21, 2026",
        retrievedAt: new Date("2026-12-21T00:00:00.000Z"),
      };
    },
  };
}
const albuquerquePrograms = checkedPages("albuquerque-camp-programs", "Albuquerque camp programs", "albuquerque", albuquerque);
const austinPrograms = checkedPages("austin-camp-programs", "Austin camp programs", "austin", austin);

export const DISCOVERY_SOURCES: DiscoverySource[] = [denverRecCenterSource, denverPrograms, denverReferrals, albuquerquePrograms, austinPrograms];

export function getDiscoverySource(key: string): DiscoverySource | undefined {
  return DISCOVERY_SOURCES.find((s) => s.key === key);
}

export const DEFAULT_DISCOVERY_SOURCE_KEY = denverRecCenterSource.key;

export * from "./types";
export * from "./runner";
export * from "./candidate-repository";
