import { describe, expect, it } from 'vitest';
import data from '@/data/sessions/colorado-invention-2027.json';
import { directory } from '@/lib/communities';
import { zipState } from '@/lib/geo/nearby';
import { careDrafts, sessionDraftSources } from '@/lib/admin/aftercare-drafts';

type Listing = (typeof data.listings)[number] & { zip?: string; siteToBeAnnounced?: true };
const listings = data.listings as Listing[];
const DATE = /^2027-\d{2}-\d{2}$/;
const TIME = /^(1[0-2]|[1-9]):[0-5]\d (AM|PM)$/;
const PAGE = /^https:\/\/www\.invent\.org\/program-search\/camp-invention\/co51\/\d{5}$/;

describe('Colorado Camp Invention 2027', () => {
  it('accounts for all 47 official pages exactly once', () => {
    const pages = [...listings.flatMap((l) => l.pages), ...data.excluded.map((e) => e.page)];
    expect(pages).toHaveLength(47);
    expect(new Set(pages).size).toBe(47);
    for (const page of pages) expect(page).toMatch(PAGE);
    const reasons = data.excluded.map((e) => e.reason);
    expect(reasons.filter((r) => r === 'outside-areas')).toHaveLength(6);
    expect(reasons.filter((r) => r === 'preregistration-only')).toHaveLength(3);
    expect(reasons.filter((r) => r === 'already-listed')).toHaveLength(7);
    // The seven already in Denver's existing multi-site listing.
    expect(data.excluded.filter((e) => e.reason === 'already-listed').every((e) => directory.includes('denver', e.city))).toBe(true);
  });

  it('lists 27 ready sessions and 4 district programs whose site is to be announced, one listing per school', () => {
    const tba = listings.filter((l) => l.siteToBeAnnounced);
    const ready = listings.filter((l) => !l.siteToBeAnnounced);
    expect(ready.flatMap((l) => l.sessions)).toHaveLength(27);
    expect(ready).toHaveLength(24);
    expect(tba.map((l) => [l.communitySlug, l.city, l.venue])).toEqual([
      ['boulder', 'Longmont', 'St. Vrain Valley School District'],
      ['durango', 'Durango', 'Durango School District'],
      ['grand-valley', 'Grand Junction', 'Mesa County Valley School District 51'],
      ['northern-colorado', 'Fort Collins', 'Poudre School District'],
    ]);
    for (const l of tba) {
      // No invented venue: the page names only the district and city.
      expect(l.address, l.slug).toBe('');
      expect(l.zip, l.slug).toBeUndefined();
      expect(l.name).toMatch(/\(site to be announced\)$/);
      expect(l.description).toMatch(/site is to be announced/);
      expect(l.note).toMatch(/no address or ZIP/);
      expect(l.sessions).toHaveLength(1);
    }
    for (const l of ready) {
      expect(l.address, l.slug).not.toBe('');
      expect(zipState(l.zip!), l.slug).toBe('CO');
      expect(l.note).toContain(`${l.address}, ${l.city} ${l.zip}`);
    }
    const schools = listings.map((l) => `${l.communitySlug}|${l.venue}`);
    expect(new Set(schools).size).toBe(listings.length);
  });

  it('keeps each area, city, official page, grade range, time and price', () => {
    for (const l of listings) {
      expect(l).toMatchObject({ provider: 'Camp Invention', site: 'https://www.invent.org/programs/camp-invention',
        state: 'CO', category: 'STEM', campType: 'SUMMER_DAY', checkedOn: '2026-12-21' });
      expect(directory.includes(l.communitySlug, l.city), `${l.slug} ${l.city}`).toBe(true);
      expect(l.slug.startsWith(l.communitySlug + '-camp-invention-'), l.slug).toBe(true);
      expect(l.slug).not.toMatch(/20\d\d/);
      expect(l.name).toBe(`Camp Invention at ${l.venue}${l.siteToBeAnnounced ? ' (site to be announced)' : ''}`);
      // The first week's page is the listing link; every other week is in the staff note.
      expect(l.url).toBe(l.pages[0]);
      expect(l.calendar).toBe(l.pages[0]);
      expect(l.pages).toHaveLength(l.sessions.length);
      for (const page of l.pages.slice(1)) expect(l.note).toContain(page);
      expect(l.note.includes('Additional week pages')).toBe(l.pages.length > 1);
      for (const s of l.sessions) {
        expect(s.startDate).toMatch(DATE);
        expect(s.endDate).toMatch(DATE);
        expect(s.startDate < s.endDate).toBe(true);
        expect(s.startTime).toMatch(TIME);
        expect(s.endTime).toMatch(TIME);
        expect(s.price.unit).toBe('PER_SESSION');
        expect(s.price.amount).toBeGreaterThanOrEqual(290);
        expect(s.price.amount).toBeLessThanOrEqual(365);
        expect(s.price.label).toBe(`Base price, grades ${l.minGrade === 0 ? 'K' : l.minGrade}–${l.maxGrade}`);
      }
    }
    const grades = Object.fromEntries(listings.map((l) => [l.slug, [l.minGrade, l.maxGrade]]));
    expect(grades['boulder-camp-invention-blue-mountain-elementary']).toEqual([1, 6]);
    expect(Object.values(grades).filter(([lo, hi]) => lo === 0 && hi === 6)).toHaveLength(27);
    expect(listings.filter((l) => l.sessions.length === 2).map((l) => l.slug)).toEqual([
      'boulder-camp-invention-aspen-ridge-preparatory', 'boulder-camp-invention-angevine-middle', 'summit-county-camp-invention-frisco-elementary',
    ]);
    const frisco = listings.find((l) => l.slug === 'summit-county-camp-invention-frisco-elementary')!;
    expect(frisco.sessions.map((s) => [s.label, s.startDate, s.endDate])).toEqual([
      ['Gear-Up · Week 1', '2027-06-07', '2027-06-11'], ['Discover · Week 2', '2027-06-14', '2027-06-18'],
    ]);
    expect(listings.find((l) => l.slug === 'denver-camp-invention-northridge-elementary')!.sessions[0])
      .toMatchObject({ startDate: '2027-06-01', endDate: '2027-06-04', startTime: '8:30 AM', endTime: '3:45 PM', price: { amount: 335 } });
  });

  it('never shares a slug or name with another prepared draft', () => {
    const others = [...careDrafts, ...sessionDraftSources.flatMap((s) => s.drafts)];
    const slugs = new Set(others.map((d) => d.slug));
    const names = new Set(others.map((d) => d.name.toLowerCase()));
    expect(new Set(listings.map((l) => l.slug)).size).toBe(listings.length);
    expect(new Set(listings.map((l) => l.name.toLowerCase())).size).toBe(listings.length);
    for (const l of listings) {
      expect(slugs.has(l.slug), l.slug).toBe(false);
      expect(names.has(l.name.toLowerCase()), l.name).toBe(false);
    }
  });
});
