import type { PoolClient } from 'pg';
import { getDiscoverySource, runDiscovery, type RawProviderCandidate } from '../lib/ingestion/discovery';
import { normalizeDomain, normalizeName } from '../lib/ingestion/discovery/dedupe';

// The remaining "Lead only" rows of the December 21 southwest report. The
// three Albuquerque leads queueCommunityLeads already queued are left out.
// Each URL is selected from its area's source file; nothing is fetched.
export const REMAINING_COMMUNITY_LEADS = {
  'albuquerque-camp-programs': [
    'https://ymcacnm.org/summer-day-camp/',
    'https://bgccnm.org/summer-programs',
    'https://www.nmnaturalhistory.dca.nm.gov/learn/young-explorer-camps/',
    'https://keshetarts.org/education/youth-dance-camps/',
    'https://www.rgnc.org/index.php/nature-discovery-for-kids-2026/',
    'https://www.childrens-choice.org/summer-camps/',
    'https://animalhumanenm.org/education/camp-humane/',
    'https://albuquerque.cervantes.es/en/cervanteskids_spanish/spanish_summer_camp_children.htm',
    'https://laesperanzacdc.com/programs/summer-camp/',
    'https://www.clsabq.com/summer-camp/',
    'https://www.covenantschools.com/summer-camp/',
    'https://www.menaulschool.org/academics/summer-programs/panther-camp/',
    'https://www.rgec.org/summer/',
    'https://maxwellmuseum.unm.edu/education/k-12/summer-camp',
    'https://www.salamacademy.org/academics/summer-school/',
    'https://ndi-nm.org/hiland-theater/the-hiland-theater-summer-programs/',
    'https://www.harwoodartcenter.org/summer-art-camp/',
    'https://www.flamencoworks.org/summercamp',
    'https://www.aysmusic.org/summer-string-fling/',
    'https://www.abqcanvasandcoffee.com/store/c220/kids-art-classes-albuquerque-summer-2026',
    'https://www.nmyoungactors.org/classes/summer-workshops/',
    'https://www.stitchologyabq.com/summer-camps',
    'https://cottonwoodgulch.org/programs/summer-treks/',
    'https://www.ultimateninjagym.com/events',
    'https://www.newmexicoutd.com/2026-new-mexico-united-winter-camp/',
    'https://www.milb.com/albuquerque/community/youth-skills-clinic',
    'https://www.thelittlegym.com/new-mexico-albuquerque/camps/',
    'https://www.outposticearena.com/camps/',
    'https://www.platinumhorses.com/horse-camp',
    'https://www.precisiongymnastics.net/camps-events',
    'https://enchantedequinenm.com/services/',
    'https://recservices.unm.edu/recreation/rad-camp/about-us.html',
    'https://ess.unm.edu/programs/k-12-opportunities/ess-summer-programs/index.html',
  ],
  'austin-camp-programs': [
    'https://www.bgcaustin.org/events/summer-camp/',
    'https://thinkeryaustin.org/camp/',
    'https://austin.madscience.org/parents-camps',
    'https://www.codingwithkids.com/austin/',
    'https://www.snapology.com/texas-austin/snapology-event/summer-camps-may-26-may-29-2026/',
    'https://www.brentwoodchristian.org/programs/summer-camps/',
    'https://www.kidsactingstudio.com/summer-camps-by-location',
    'https://austinyachtclub.net/austin-yacht-club-junior-sailing-program/',
    'https://avilasoccer.com/camps/',
    'https://boulderingproject.com/market/austin-texas/',
    'https://www.camp512.com/summer-camp',
    'https://www.atxkidsclub.org/summer-camp.html',
    'https://www.roundrocktexas.gov/city-departments/parks-and-recreation/recreation/summer-camps/',
    'https://austinzoo.org/summer-camp/',
    'https://jumpgymnastics.com/campjump/',
  ],
} as const;

export const remainingLeadsMarker = (sourceKey: string) => `communities-2027-dec21-leads-rest-${sourceKey}`;

export interface RemainingLeadsOutcome {
  sourceKey: string;
  communitySlug: string;
  outcome: 'done' | 'queued';
  /** URLs a local listing from an earlier release step already covers. */
  covered: string[];
  queued: string[];
  skipped: string[];
}

// A release step before this one may already list a program from a lead,
// possibly with a registration link on another host. Its provider name or
// either link in the same area counts as covered, even when archived.
async function coveredByListing(db: PoolClient, communitySlug: string, leads: RawProviderCandidate[]) {
  const { rows } = await db.query<{ org: string | null; name: string; url: string | null; source: string | null; provider: string | null; domain: string | null }>(
    `SELECT c."organizationName" org, c.name, c."websiteUrl" url, c."sourceUrl" source, p.name provider, p.domain
     FROM "Camp" c LEFT JOIN "Provider" p ON p.id=c."providerId" WHERE c."communitySlug"=$1`, [communitySlug]);
  const names = new Set<string>();
  const hosts = new Set<string>();
  for (const r of rows) {
    for (const n of [r.org, r.name, r.provider]) if (n) names.add(normalizeName(n));
    for (const h of [normalizeDomain(r.url), normalizeDomain(r.source), r.domain]) if (h) hosts.add(h);
  }
  return new Set(leads.filter(l => names.has(normalizeName(l.name)) || hosts.has(normalizeDomain(l.websiteUrl) ?? ''))
    .map(l => l.websiteUrl!));
}

// Queue the leads for staff review once per area. It never creates providers
// or listings, approves nothing and never reopens a lead staff settled or
// removed: the marker stays after the first run, and runDiscovery skips a
// lead that matches a provider, listing or prior decision.
export async function queueRemainingCommunityLeads(db: PoolClient): Promise<RemainingLeadsOutcome[]> {
  const outcomes: RemainingLeadsOutcome[] = [];
  for (const [sourceKey, urls] of Object.entries(REMAINING_COMMUNITY_LEADS)) {
    const source = getDiscoverySource(sourceKey);
    if (!source?.respectPriorDecisions) throw new Error(`Missing lead source ${sourceKey}`);
    const result = await source.discover();
    const wanted = new Set<string>(urls);
    const selected = result.candidates.filter(c => c.websiteUrl && wanted.has(c.websiteUrl));
    if (wanted.size !== urls.length || selected.length !== wanted.size)
      throw new Error(`Unexpected provider selection for ${sourceKey}`);
    const outcome: RemainingLeadsOutcome = { sourceKey, communitySlug: source.communitySlug, outcome: 'done', covered: [], queued: [], skipped: [] };
    await db.query('BEGIN');
    try {
      const marker = await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ($1) ON CONFLICT DO NOTHING`, [remainingLeadsMarker(sourceKey)]);
      if (marker.rowCount) {
        outcome.outcome = 'queued';
        const covered = await coveredByListing(db, source.communitySlug, selected);
        outcome.covered = [...covered];
        const candidates = selected.filter(c => !covered.has(c.websiteUrl!));
        if (candidates.length) {
          const summary = await runDiscovery({ ...source, discover: async () => ({ ...result, candidates }) },
            { pool: db, expectedCount: candidates.length });
          for (const o of summary.outcomes)
            (o.candidateId ? outcome.queued : outcome.skipped).push(o.candidate.websiteUrl!);
        }
      }
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
    outcomes.push(outcome);
  }
  return outcomes;
}
