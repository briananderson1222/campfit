import { expect, it } from 'vitest';
import { distanceLabel, milesBetween, withinRadius, zipPoint, type Nearby, type VenuePoint } from '@/lib/geo/nearby';
import { venuePoint } from '@/lib/geo/venue-point';

const base = { latitude: null, longitude: null, address: '', city: 'Denver', neighborhood: '', state: 'CO', zip: null };
const near: Nearby = { origin: zipPoint('80206')!, miles: 10, zip: '80206' };

it('uses mapped Colorado ZIP areas and rejects missing or malformed codes', () => {
  expect(near.origin).toEqual([39.73037, -104.95251]);
  for (const zip of ['8020', '802060', '80206  ', '12345', '00000','valueOf','__proto__']) {
    expect(zipPoint(zip)).toBeUndefined();
  }
  expect(milesBetween([0,0], [0,1])).toBeCloseTo(69.09, 1);
});

it('only uses the street estimate when the public city and address match', () => {
  const site = {...base, address:'1100 FILLMORE ST'};
  expect(venuePoint(site)?.via).toBe('venue');
  expect(venuePoint({...site, city:'Golden'})).toBeUndefined();
  expect(venuePoint({...site, address:'1101 Fillmore St'})).toBeUndefined();
  expect(venuePoint({...site, neighborhood:'Outside of Denver'})).toBeUndefined();
  expect(venuePoint({...site, state:'UT'})).toBeUndefined();
  expect(venuePoint({...base, latitude:39, longitude:-105})).toEqual({via:'venue', point:[39,-105]});
  expect(venuePoint({...base, latitude:120, longitude:90})).toBeUndefined();
  expect(venuePoint({...base, latitude:0, longitude:0})).toBeUndefined();
});

it('labels ZIP estimates and does not infer a location from a house number, conflicting ZIPs or a PO box', () => {
  expect(venuePoint({...base,address:'80206 Main Street'})).toBeUndefined();
  expect(venuePoint({...base,address:'PO Box 123',zip:'80206'})).toBeUndefined();
  expect(venuePoint({...base,address:'1 Road Denver CO 80206',zip:'80401'})).toBeUndefined();
  const point = venuePoint({...base, zip:'80206-1234'})!;
  expect(point).toEqual(venuePoint({...base,address:'1 Road Denver CO 80206'}));
  expect(distanceLabel(near,point)).toContain('Camp ZIP estimate');
});

it('includes the radius boundary, sorts before pagination and counts unlocated matches separately', () => {
  const rows: { location?: VenuePoint }[] = ['80401', '80202', '', '80206'].map(zip => ({ location: venuePoint({...base,zip}) }));
  const result = withinRadius(rows, {...near,miles:milesBetween(near.origin, zipPoint('80202')!)}, r => r);
  expect(result.matches).toEqual([rows[3], rows[1]]);
  expect(result.unknown).toBe(1);
  expect(withinRadius(rows,undefined,r=>r).matches).toBe(rows);
});
