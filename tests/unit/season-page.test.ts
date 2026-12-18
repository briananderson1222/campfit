/**
 * A listing saved under an earlier year's address (season-page.ts): the
 * crawl looks once for this season's page and names it for staff.
 */
import { expect, it } from 'vitest';
import type { ExtractionProvider } from '@kontourai/traverse';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { isSeasonPage, seasonAddress } from '@/lib/ingestion/season-page';
import { runTraverseRecrawlForCamp } from '@/lib/ingestion/traverse-recrawl-adapter';
import { summerYear, type Camp } from '@/lib/types';

const season = summerYear(new Date());

it('names the same address for this season only when the path has one earlier, recent year', () => {
  expect(seasonAddress('https://camp.example/pages/junior-chef-summer-camps-2025#top', 2027)).toBe('https://camp.example/pages/junior-chef-summer-camps-2027');
  expect(seasonAddress('https://camp.example/2026/summer?week=2026', 2027)).toBe('https://camp.example/2027/summer?week=2026');
  for (const url of ['https://camp.example/summer', 'https://camp.example/summer-2027', 'https://camp.example/summer-2028', 'https://camp.example/2025/camps-2026',
    'https://camp.example/summer-2019', 'https://camp.example/room-20255', 'not a url']) {
    expect(seasonAddress(url, 2027), url).toBeUndefined();
  }
});

it('takes a page as this season’s only when its own title or heading says so', () => {
  expect(isSeasonPage('<html><head><title>Summer Camps 2027</title></head><body><h1>Camps</h1></body></html>', 2027)).toBe(true);
  expect(isSeasonPage('<html><head><title>Camps</title></head><body><main><h1>Junior Chef 2027</h1></main></body></html>', 2027)).toBe(true);
  expect(isSeasonPage('<html><head><title>Page not found</title></head><body><h1>Summer</h1><p>2027 dates soon</p></body></html>', 2027)).toBe(false);
  expect(isSeasonPage('<html><head><title>Summer Camps 20271</title></head><body></body></html>', 2027)).toBe(false);
});

const old = `https://chef.example.test/pages/junior-chef-${season - 2}`;
const html = (year: number) => `<html><head><title>Junior Chef ${year}</title></head><body><main><h1>Junior Chef ${year}</h1><p>Half-day cooking camps for grades 3 to 8.</p></main></body></html>`;
const camp = { id: 'camp-1', slug: 'junior-chef', name: 'Junior Chef', description: '', campType: 'SUMMER_DAY', category: 'COOKING', campTypes: ['SUMMER_DAY'], categories: ['COOKING'],
  websiteUrl: old, city: '', communitySlug: 'denver', neighborhood: '', address: '', registrationStatus: 'UNKNOWN', ageGroups: [], schedules: [], pricing: [] } as unknown as Camp;
const provider: ExtractionProvider = {
  name: 'stub:season',
  async extract() {
    const say = (fieldPath: string, candidateValue: unknown, excerpt: string) => ({ fieldPath, candidateValue, confidence: 0.9, provenance: { excerpt, locator: 'provisional' }, extractor: 'stub:season' });
    return { proposals: [say('items[0].name', 'Junior Chef', 'Junior Chef'), say('items[0].description', 'Half-day cooking camps for grades 3 to 8.', 'Half-day cooking camps for grades 3 to 8.')], raw: { response: '{}', model: 'season' } };
  },
};
const crawl = (responses: unknown[]) => runTraverseRecrawlForCamp({
  campId: 'camp-1', websiteUrl: old, campName: 'Junior Chef', current: camp, provider, store: createInMemorySnapshotStore(), mode: 'live-with-capture', log: () => {},
  fetchOptions: {
    sleep: async () => {},
    egressResolver: async () => [{ address: '93.184.216.34', family: 4 }],
    egressResponseOracle: { responses: [{ urlSuffix: '/robots.txt', body: 'User-agent: *\nDisallow:', headers: { 'content-type': 'text/plain' }, repeat: true }, ...responses] },
  } as never,
});
const page = (urlSuffix: string, body: string, status = 200) => ({ urlSuffix, status, body, headers: { 'content-type': 'text/html; charset=utf-8' }, repeat: true });

it('tells staff where this season’s page is, and reads nothing from it', async () => {
  const result = await crawl([page(`/junior-chef-${season}`, html(season)), page(`/junior-chef-${season - 2}`, html(season - 2))]);
  expect(result.ok).toBe(true);
  expect(result.operatorWarnings?.join('\n')).toContain(`The site has one for ${season}: https://chef.example.test/pages/junior-chef-${season} .`);
  expect(result.proposedChanges.websiteUrl).toBeUndefined();
});

it('says nothing when the site has no such page, or the page there is not this season’s', async () => {
  const missing = await crawl([page(`/junior-chef-${season}`, 'Not found', 404), page(`/junior-chef-${season - 2}`, html(season - 2))]);
  expect(missing.ok).toBe(true);
  expect(missing.operatorWarnings?.join('\n') ?? '').not.toContain('The site has one for');
  const other = await crawl([page(`/junior-chef-${season}`, html(season - 2)), page(`/junior-chef-${season - 2}`, html(season - 2))]);
  expect(other.operatorWarnings?.join('\n') ?? '').not.toContain('The site has one for');
});
