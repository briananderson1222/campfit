import { describe, expect, it } from 'vitest';
import locations2027 from '@/data/venue-repairs/locations-2027.json';
import { organizationKey, suggestFixes, type FixFacts } from '@/lib/admin/catalog-fix-rules';

const provider = (id: string, name: string, websiteUrl: string | null, domain: string | null = null) => ({
  id, name, websiteUrl, domain, updatedAt: '2026-01-01',
});
const camp = (over: Partial<FixFacts> = {}): FixFacts => ({
  id: 'c', area: 'denver', updatedAt: '2026-01-01', websiteUrl: 'https://www.riverarts.org/camp',
  applicationUrl: null, organizationName: 'River Arts', providerId: null, providerName: null, providerArea: null,
  pending: [], upcomingYears: [], providers: [provider('p', 'River Arts, LLC', 'https://riverarts.org')],
  ...over,
});
const actions = (f: FixFacts) => suggestFixes(f, 2027).map((x) => x.action);

it('compares organization names without case, punctuation or legal suffix', () => {
  expect(organizationKey('The River Arts, Inc.')).toBe('river arts');
  expect(organizationKey('Rivér Arts & Crafts LLC')).toBe('river arts and crafts');
  expect(organizationKey('Co')).toBe('');
});

it('links a provider only on an exact official domain and organization, never a shared platform', () => {
  expect(actions(camp())).toEqual(['link-provider']);
  expect(actions(camp({ providers: [provider('p', 'River Arts', null, 'www.riverarts.org')] }))).toEqual(['link-provider']);
  // A generic provider in the same community is replaced. A real or out-of-area one is not.
  expect(actions(camp({ providerId: 'g', providerName: 'Registration', providerArea: 'denver' }))).toEqual(['link-provider']);
  expect(actions(camp({ providerId: 'g', providerName: 'Registration', providerArea: 'austin' }))).toEqual([]);
  expect(actions(camp({ providerId: 'x', providerName: 'Other Studio', providerArea: 'denver' }))).toEqual([]);
  for (const over of [
    { organizationName: null },
    { organizationName: 'River Arts Center' },
    { websiteUrl: 'https://shop.riverarts.org/camp' },
    { websiteUrl: 'https://docs.google.com/forms/d/e/abc/viewform' },
    { websiteUrl: 'https://riverarts.wixsite.com/camp', providers: [provider('p', 'River Arts', 'https://riverarts.wixsite.com')] },
    { providers: [provider('p', 'River Arts', 'https://riverarts.org'), provider('q', 'River Arts Two', 'https://riverarts.org/two')] },
    { providers: [provider('p', 'River Arts', 'https://riverarts.org'), provider('q', 'River Arts', 'https://riverarts.net')] },
    { providers: [provider('p', 'Registration', 'https://riverarts.org')], organizationName: 'Registration' },
  ])
    expect(actions(camp(over))).toEqual([]);
  expect(suggestFixes(camp({ pending: ['providerId'] }), 2027)[0].held).toBeTruthy();
});

it('removes only a past-season registration link that has no session still to come', () => {
  const booking = (over: Partial<FixFacts>) => camp({ providers: [], applicationUrl: 'https://reg.example/book?season=2021', ...over });
  expect(actions(booking({}))).toEqual(['clear-booking']);
  expect(actions(booking({ applicationUrl: 'https://reg.example/book?startdate=2021-12-29&enddate=2027-01-05' }))).toEqual([]);
  expect(actions(booking({ applicationUrl: 'https://reg.example/book?year=2021&season=2027' }))).toEqual([]);
  expect(suggestFixes(camp({ hasAccess: true }), 2027)[0]?.held).toContain('access');
  expect(actions(booking({ applicationUrl: 'https://reg.example/book?season=2027' }))).toEqual([]);
  expect(actions(booking({ applicationUrl: 'https://reg.example/book/2026' }))).toEqual([]);
  expect(actions(booking({ upcomingYears: [2021] }))).toEqual([]);
  expect(actions(booking({ websiteUrl: 'https://reg.example/book?season=2021' }))).toEqual([]);
  expect(actions(booking({ upcomingYears: [2027] }))).toEqual(['clear-booking']);
});

describe('reviewed venue fills', () => {
  const [{ repairs }] = locations2027.filter((b) => b.release === 'venue-repairs-2027-denver-dec21');
  const named = repairs.find((r) => r.expectedAddress && r.address.startsWith(r.expectedAddress + ', '))!;
  const replaced = repairs.find((r) => r.expectedAddress && !r.address.toLowerCase().startsWith(r.expectedAddress.toLowerCase()))!;
  const listing = (r: typeof named, over: Partial<NonNullable<FixFacts['venue']>> = {}) =>
    camp({
      providers: [], websiteUrl: r.url,
      venue: { slug: r.slug, city: r.city, address: r.expectedAddress, state: null, zip: null, edited: [], flags: [], ...over },
    });
  const fill = (f: FixFacts) => suggestFixes(f, 2027).find((x) => x.action === 'fill-venue');

  it('adds the street to a venue name staff entered, and never replaces another value', () => {
    expect(fill(listing(named, { edited: ['address'] }))).toMatchObject({
      fields: [['address', named.address], ['state', named.state], ['zip', named.zip]],
    });
    expect(fill(listing(named, { address: 'Another school' }))).toBeUndefined();
    expect(fill(listing(named, { address: null }))).toBeUndefined();
    expect(fill(listing(replaced))).toBeUndefined();
  });

  it('offers the fix beside a flag about fees or dates, and holds back for one about the venue', () => {
    const plain = fill(listing(named))!;
    const flagged = fill(listing(named, { flags: ['Confirm location-specific rates on the Denver location page. https://river.example/venue'] }))!;
    expect(flagged.fields).toEqual(plain.fields);
    expect(flagged.basis).not.toBe(plain.basis);
    for (const note of ['The camp moved', 'Check the address', 'Which campus?', 'Confirm the venue'])
      expect(fill(listing(named, { flags: ['Confirm the fee', note] }))).toBeUndefined();
  });
});
