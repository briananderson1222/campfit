import { expect, it } from 'vitest';
import { distanceLabel, milesBetween, nearestCommunity, withinRadius, zipCommunity, zipPoint, type Nearby, type VenuePoint } from '@/lib/geo/nearby';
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

it('maps Colorado and only Albuquerque- and Austin-area ZIPs to communities', () => {
  expect(zipPoint('87102')).toEqual([35.08236, -106.64677]);
  expect(zipPoint('78701')).toEqual([30.27057, -97.74259]);
  for (const zip of ['87102', '87124', '87048', '87031', '87001']) expect(zipCommunity(zip)).toBe('albuquerque');
  for (const zip of ['78701', '78664', '78626', '78640', '76574']) expect(zipCommunity(zip)).toBe('austin');
  for (const zip of ['80206', '81657']) expect(zipCommunity(zip)).toBe('colorado');
  // Belen, Santa Fe, Las Cruces, San Marcos, Dallas, a PO Box-only code and malformed input.
  for (const zip of ['87002', '87501', '88001', '78666', '75201', '87103', '8710', '787010', 'constructor', '__proto__']) {
    expect(zipCommunity(zip)).toBeUndefined();
    expect(zipPoint(zip)).toBeUndefined();
  }
});

it('places New Mexico and Texas venues only when the state and ZIP agree', () => {
  const nm = {...base, city: 'Albuquerque', state: 'NM'};
  const point = venuePoint({...nm, zip: '87102'});
  expect(point).toEqual({via: 'zip', point: zipPoint('87102')});
  for (const state of ['New Mexico', 'new  mexico', 'N.M.', ' nm ', '', null]) {
    expect(venuePoint({...nm, state, zip: '87102'})).toEqual(point);
  }
  expect(venuePoint({...nm, address: '1 Road Albuquerque, N.M. 87102-1234'})).toEqual(point);
  expect(venuePoint({...nm, address: '1 Road Albuquerque New Mexico 87102'})).toEqual(point);
  expect(venuePoint({...nm, zip: '80206'})).toBeUndefined();
  expect(venuePoint({...base, zip: '87102'})).toBeUndefined();
  expect(venuePoint({...base, state: 'Colorado', address: '1 Road Albuquerque NM 87102'})).toBeUndefined();
  expect(venuePoint({...base, state: null, address: '1 Road Denver NM 80206'})).toBeUndefined();
  expect(venuePoint({...base, state: null, address: '1 Road Denver CO 87102'})).toBeUndefined();
  expect(venuePoint({...nm, address: '1 Road Albuquerque NM 87102', zip: '87110'})).toBeUndefined();
  expect(venuePoint({...nm, state: 'constructor', zip: '87102'})).toBeUndefined();
  expect(venuePoint({...nm, zip: '87501'})).toBeUndefined();
  expect(venuePoint({...nm, address: 'PO Box 1', zip: '87102'})).toBeUndefined();
  expect(venuePoint({...nm, city: 'Denver', address: '1100 Fillmore St'})).toBeUndefined();
  expect(venuePoint({...nm, latitude: 35.1, longitude: -106.6})).toEqual({via: 'venue', point: [35.1, -106.6]});
  const tx = {...base, city: 'Austin', state: 'TX'};
  const austin = {via: 'zip', point: zipPoint('78701')};
  for (const state of ['Texas', 'Tex.', ' tx ', null]) expect(venuePoint({...tx, state, zip: '78701'})).toEqual(austin);
  expect(venuePoint({...tx, address: '1 Congress Ave, Austin, Texas 78701-1234'})).toEqual(austin);
  expect(venuePoint({...tx, state: null, address: '1 Congress Ave Austin Tex. 78701'})).toEqual(austin);
  expect(venuePoint({...tx, zip: '87102'})).toBeUndefined();
  expect(venuePoint({...tx, zip: '78666'})).toBeUndefined();
  expect(venuePoint({...nm, zip: '78701'})).toBeUndefined();
  expect(venuePoint({...base, state: null, address: '1 Road Austin CO 78701'})).toBeUndefined();
  expect(venuePoint({...tx, address: '1 Road Austin TX 78701', zip: '78702'})).toBeUndefined();
  expect(venuePoint({...tx, city: 'Denver', address: '1100 Fillmore St'})).toBeUndefined();
});

it('places a device position in its own nearby market, never one hundreds of miles away', () => {
  expect(nearestCommunity([39.7392, -104.9903])).toBe('colorado');
  expect(nearestCommunity([38.82, -102.35])).toBe('colorado');
  expect(nearestCommunity([35.0844, -106.6504])).toBe('albuquerque');
  expect(nearestCommunity([30.2672, -97.7431])).toBe('austin');
  for (const elsewhere of [[35.687, -105.938], [31.7619, -106.485], [39.0997, -94.5786], [32.7767, -96.797], [0, 0]] as const) {
    expect(nearestCommunity(elsewhere)).toBeUndefined();
  }
});
