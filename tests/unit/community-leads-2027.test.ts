import { describe, expect, it } from 'vitest';
import albuquerque from '@/data/discovery/albuquerque-camp-programs.json';
import austin from '@/data/discovery/austin-camp-programs.json';
import { directory } from '@/lib/communities';
import { getDiscoverySource } from '@/lib/ingestion/discovery';
import { REMAINING_COMMUNITY_LEADS, remainingLeadsMarker } from '@/scripts/community-leads-2027';

const files = { 'albuquerque-camp-programs': albuquerque, 'austin-camp-programs': austin } as const;
const earlier = ['https://golobos.com/summer-camps/', 'https://www.solforestschool.com/programs-1',
  'https://www.tai-albuquerque.org/youth-summer-camps'];

describe('remaining community leads', () => {
  it('selects 48 distinct leads, none the earlier batch queued', () => {
    const all = Object.values(REMAINING_COMMUNITY_LEADS).flat();
    expect(REMAINING_COMMUNITY_LEADS['albuquerque-camp-programs']).toHaveLength(33);
    expect(REMAINING_COMMUNITY_LEADS['austin-camp-programs']).toHaveLength(15);
    expect(new Set(all).size).toBe(48);
    for (const url of earlier) expect(all).not.toContain(url);
  });

  it('finds each URL exactly once in its own area source file, inside that area', async () => {
    for (const [key, urls] of Object.entries(REMAINING_COMMUNITY_LEADS)) {
      const source = getDiscoverySource(key)!;
      expect(source.respectPriorDecisions).toBe(true);
      const leads = (await source.discover()).candidates;
      const other = Object.entries(files).filter(([k]) => k !== key).flatMap(([, f]) => f.map(e => e.websiteUrl));
      for (const url of urls) {
        const matches = leads.filter(l => l.websiteUrl === url);
        expect(matches, url).toHaveLength(1);
        expect(matches[0].provenanceExcerpt, url).toBeTruthy();
        expect(directory.includes(source.communitySlug, matches[0].city ?? ''), url).toBe(true);
        expect(other, url).not.toContain(url);
      }
    }
  });

  it('uses one marker per area, distinct from the first lead batch', () => {
    const markers = Object.keys(REMAINING_COMMUNITY_LEADS).map(remainingLeadsMarker);
    expect(new Set(markers).size).toBe(2);
    expect(markers).not.toContain('communities-2027-dec21-leads');
  });
});
