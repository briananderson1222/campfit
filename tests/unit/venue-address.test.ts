import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addressIssues, addressRank, embeddedPlace, type VenueRecord } from '@/lib/venue-address';
import { addressPlaceholder, mappableAddress, pendingVenue, streetAddress, WITHHELD_VENUE } from '@/lib/venue';
import { venuePoint } from '@/lib/geo/venue-point';

describe('pendingVenue', () => {
  it.each([
    ['Arsenal Football Development Soccer Camp, Austin', 'Arsenal coaches lead drills and games. The required kit costs extra. Austin field to be announced.', ''],
    ['Fundación Real Madrid Soccer Summer Camp, Austin', 'Fundación Real Madrid coaches teach passing. Austin field to be announced.', null],
    ['Kidventure Austin Summer Day Camp', 'Austin-area summer day camp from Kidventure; 2027 dates and locations to be announced.', ''],
    ['Arsenal Football Development Soccer Camp', 'Venue to be announced (the page says Location TBD).', ''],
    ['Camp', 'The provider lists the venue as TBD.', ''],
    ['Camp Invention at Poudre School District (site to be announced)', null, ''],
    ['Camp', 'In Grand Junction, but the official page gives the site as to be announced.', ''],
    ['Camp Invention at Hutto ISD', 'The district has announced dates but has yet to name the host school.', ''],
    ['Camp', 'Site To Be Determined', null],
    ['Camp', 'Sites: Rio Rancho, NE Heights (location TBD) and Santa Fe.', ''],
    ['Camp', null, 'Location TBD'],
    ['Camp', 'The 2027 meeting location in Golden is still to be announced.', ''],
    ['Camp', 'The Golden meeting address is still pending.', ''],
    ['Camp', null, 'TBD'],
    ['Camp', null, 'To be determined.'],
    ['Camp', null, 'Locations to be announced'],
    ['Camp', 'Austin field to be announced.', 'Austin'],
  ])('flags %s', (name, description, address) => {
    expect(pendingVenue(name, description, address)).toBe(true);
  });

  it.each([
    ['Real Madrid Foundation Soccer Summer Camp', 'At Kraemer Fields, Monday–Friday.', '2811 Karsten Ct SE'],
    ['Camp', 'Summer 2027 dates are to be announced soon.', ''],
    ['Camp', 'Scheduled for the week of June 7, with the line-up to be announced in January.', ''],
    ['Camp', 'Partner school sites are to be announced.', '4300 Westbank Dr'],
    ['Camp', 'Program to be announced', ''],
    ['Camp', 'Location in Golden and dates are TBD.', ''],
    ['Camp', 'Location in Golden. Dates are still pending.', ''],
    ['Camp', 'The meeting location in Golden is still to be announced.', '12 Oak Rd'],
    ['Camp', null, ''],
    ['Camp', null, null],
    ['Stablesite camp', 'Trail rides', ''],
  ])('keeps %s', (name, description, address) => {
    expect(pendingVenue(name, description, address)).toBe(false);
  });
});

it('reads what an address says instead of a venue', () => {
  expect(addressPlaceholder('Multiple locations')).toBe('multiple');
  expect(addressPlaceholder('Various Austin sites')).toBe('multiple');
  expect(addressPlaceholder('Various, see column T')).toBe('multiple');
  expect(addressPlaceholder('Locations vary by week')).toBe('multiple');
  expect(addressPlaceholder('See website')).toBe('note');
  expect(addressPlaceholder('PO Box 12')).toBe('mailing');
  expect(addressPlaceholder('All Saints Church, 1 Main St')).toBeUndefined();
  expect(addressPlaceholder('Kraemer Fields')).toBeUndefined();
  expect(streetAddress('2811 Karsten Ct SE')).toBe(true);
  expect(streetAddress('PO Box 12')).toBe(false);
  expect(streetAddress('Kraemer Fields')).toBe(false);
  for (const address of ['District 51', '80206', 'Denver, CO 80206', 'See website 2027']) {
    expect(streetAddress(address)).toBe(false);
  }
  expect(streetAddress('School, 120 3rd St')).toBe(true);
});

it('finds the city, state and ZIP written in an address', () => {
  expect(embeddedPlace('1 Main St, Austin, TX 78701')).toEqual({ city: 'Austin', state: 'TX', zip: '78701' });
  expect(embeddedPlace('1 Road Denver CO 80206-1234')).toEqual({ city: undefined, state: 'CO', zip: '80206' });
  expect(embeddedPlace('Kraemer Fields, Albuquerque N.M.')).toEqual({ city: 'Albuquerque', state: 'NM', zip: undefined });
  expect(embeddedPlace('1 Main St, 80206')).toEqual({ city: undefined, state: undefined, zip: '80206' });
  for (const address of ['1 Colorado Blvd', 'Camp at St. Vrain, Colorado', '80206 Main Street', '', null]) {
    expect(embeddedPlace(address)).toBeUndefined();
  }
});

describe('addressIssues', () => {
  const denver: VenueRecord = { name: 'Art Camp', type: 'SUMMER_DAY', community: 'denver', city: 'Denver', address: '1101 Fillmore St', state: 'CO', zip: '80206' };
  const austin: VenueRecord = { name: 'Soccer Camp', type: 'SUMMER_DAY', community: 'austin', city: 'Austin', address: '1 Congress Ave', state: 'TX', zip: '78701' };
  const labels = (row: VenueRecord) => addressIssues(row).map((issue) => issue.group + ': ' + issue.label);

  it('leaves a good address and a ZIP-only listing alone', () => {
    expect(addressIssues(denver)).toEqual([]);
    expect(addressIssues(austin)).toEqual([]);
    expect(addressIssues({ ...denver, address: '1101 Fillmore St, Denver, CO 80206' })).toEqual([]);
    expect(labels({ ...denver, address: '' })).toEqual(['missing: No address']);
    expect(addressIssues({ ...denver, type: 'VIRTUAL', address: '' })).toEqual([]);
    // Legacy Colorado rows often have no recorded state.
    expect(addressIssues({ ...denver, state: null })).toEqual([]);
  });

  it('keeps the venue city checks staff already use', () => {
    expect(labels({ ...denver, city: '' })).toEqual(['city: City missing']);
    expect(labels({ ...denver, neighborhood: 'Outside of Denver' })).toEqual(['city: Check for multiple locations']);
    expect(labels({ ...denver, city: 'Estes Park' })).toEqual(['city: Outside the usual area']);
  });

  it('separates placeholders from a venue name', () => {
    expect(labels({ ...austin, address: '', zip: null, venueNote: 'Austin field to be announced.' })).toEqual(['pending: Venue to be announced']);
    expect(labels({ ...austin, address: 'Multiple locations' })).toEqual(['multiple: Several sites in one listing']);
    expect(labels({ ...austin, address: 'Westlake High School' })).toEqual(['name: Venue name only']);
    expect(labels({ ...austin, address: 'PO Box 9' })).toEqual(['name: Mailing address only']);
  });

  it('flags a ZIP, city or state that disagrees with the record or the area', () => {
    expect(labels({ ...denver, address: '1 Road Denver CO 80206', zip: '80401' })).toEqual(['conflict: Address ZIP 80206, recorded 80401']);
    expect(labels({ ...denver, address: '1 Main St, Boulder, CO 80302', zip: null })).toEqual(['conflict: Address city Boulder, recorded Denver']);
    expect(labels({ ...denver, state: 'NM', zip: '87102' })).toEqual([
      'conflict: NM venue in the Denver list', 'conflict: ZIP 87102 is in NM, Denver list']);
    expect(labels({ ...austin, zip: '78666' })).toEqual(['conflict: ZIP 78666 is outside the Austin area']);
    expect(labels({ ...austin, zip: '7870' })).toEqual(['conflict: ZIP 7870 is not a ZIP']);
    expect(labels({ ...austin, address: '1 Congress Ave, Austin, NM 78701' })).toEqual(['conflict: Address state NM, recorded TX']);
    expect(addressRank(addressIssues({ ...austin, zip: '78666' }))).toBeLessThan(addressRank(addressIssues({ ...austin, address: '' })));
    expect(addressRank([])).toBe(6);
  });
});

it('flags the 2027 Austin and Albuquerque seeds that name no venue, and only those', () => {
  const seeds = ['austin-2027', 'albuquerque-2027'].flatMap((file) =>
    JSON.parse(readFileSync('data/sessions/' + file + '.json', 'utf8')) as { slug: string; name: string; description?: string; address?: string }[]);
  const pending = seeds.filter((s) => pendingVenue(s.name, s.description ?? null, s.address ?? null)).map((s) => s.slug);
  expect(pending).toEqual(expect.arrayContaining([
    'austin-arsenal-soccer-camp', 'austin-real-madrid-foundation-soccer-camp', 'austin-kidventure-summer-day-camp',
    'austin-camp-invention-hutto', 'albuquerque-arsenal-soccer-camp']));
  expect(pending).not.toContain('albuquerque-real-madrid-foundation-soccer-camp');
  for (const slug of pending) expect(streetAddress(seeds.find((s) => s.slug === slug)!.address)).toBe(false);
});

it('leaves search estimates as they were', () => {
  const base = { latitude: null, longitude: null, address: '', city: 'Denver', neighborhood: '', state: null, zip: '80206' };
  expect(venuePoint(base)?.via).toBe('zip');
});

describe('a location the provider keeps private', () => {
  it('is a finished answer, not a gap or a pending venue', () => {
    for (const address of [WITHHELD_VENUE, 'Address provided upon registration', 'Exact location shared with enrolled families.']) {
      expect(addressPlaceholder(address)).toBe('withheld');
      expect(streetAddress(address)).toBe(false);
      expect(pendingVenue('Camp', 'Location to be announced', address)).toBe(false);
      expect(addressIssues({ name: 'Camp', community: 'denver', city: 'Denver', address })).toEqual([]);
    }
    for (const address of ['Shared Space Studio', '12 Enrollment Way', 'Registration office', 'Location TBD'])
      expect(addressPlaceholder(address)).not.toBe('withheld');
  });

  it('is never sent to a map or placed at an exact point', () => {
    expect(mappableAddress(WITHHELD_VENUE)).toBe('');
    expect(mappableAddress(' 1 Main St ')).toBe('1 Main St');
    const camp = { latitude: 37.3, longitude: -107.9, address: WITHHELD_VENUE, city: 'Durango', neighborhood: '', state: 'CO', zip: null };
    expect(venuePoint(camp)).toBeUndefined();
    expect(venuePoint({ ...camp, zip: '81301' })?.via).toBe('zip');
  });
});
