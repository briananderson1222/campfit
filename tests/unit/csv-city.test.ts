import { expect, it } from 'vitest';
import { CsvIngestionAdapter } from '@/lib/ingestion/csv-adapter';

const adapter = new CsvIngestionAdapter([], 'summer', 2027);
function city(Location: string, other: Record<string, string> = {}) {
  return adapter.normalize({ Name: 'Camp', Location, ...other })?.city;
}

it.each([
  '101 Ulster Court (Lowry)',
  'Graland Country Day School',
  'Celebration Community Church',
  'Odyssey School of Denver',
  'Denver Zoo',
  'TBD',
  '',
  'Denver, CO; Arvada, CO',
  'Denver, CO / Arvada, CO',
  'Denver, CO, Arvada, CO',
  'Evergreen, CO (Camp Blue Sky), Bailey (Camp Windy Peak)',
  'Tomahawk Ranch (Bailey) Sky High Ranch (Woodland Park)',
  '123 S Parker',
])('leaves the city blank for staff review when the location is ambiguous (%s)', location => {
  expect(city(location, { Capacity: '35' })).toBe('');
});

it.each([
  ['4000 East Quincy Avenue\nEnglewood, Colorado 80113', 'Englewood'],
  ['Central Park (4605 Quebec St. Denver, CO. 80216)', 'Denver'],
  ['Celebration Community Church, 1650 S Birch St. Denver, CO', 'Denver'],
  ['101 Ulster Court, Denver, CO 80230', 'Denver'],
  ['Graland Country Day School\n55 Clermont Street | Denver, CO 80220', 'Denver'],
  ['2630 W Belleview Ave Ste 160\nLittleton, CO, 80123', 'Littleton'],
  ['3810 Pierce Street, Wheat Ridge', 'Wheat Ridge'],
  ['610 S Jason St, Denver 80223', 'Denver'],
  ['Estes Park, CO', 'Estes Park'],
  ['Durango', 'Durango'],
  ['Colorado Springs, CO 80903', 'Colorado Springs'],
  ['123 Colorado Blvd, Lakewood, CO', 'Lakewood'],
  ['2822 E 17th Ave Denver', 'Denver'],
  ['Garfield Lake Park (3600 W Mississippi Ave, Denver, CO 80219). You can park next to the grass.', 'Denver'],
])('extracts the city from %s', (location, expected) => {
  expect(city(location)).toBe(expected);
});

it('uses the exact city column before trying to read an address', () => {
  expect(city('Studio', { ' CITY ': '  Fort Collins  ' })).toBe('Fort Collins');
  expect(city('Studio', { City: 'TBD' })).toBe('');
});
