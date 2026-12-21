import colorado from './colorado-zips.json';
import albuquerque from './albuquerque-zips.json';
import austin from './austin-zips.json';

export type Point = readonly [number, number];
export type VenuePoint = { point: Point; via: 'venue' | 'zip' };
export type Nearby = { origin: Point; zip?: string; miles: number };
export const defaultRadius = 10;

// All of Colorado, but only the Albuquerque and Austin areas (see zip-areas.md).
const areas = { CO: colorado, NM: albuquerque, TX: austin } as Record<'CO' | 'NM' | 'TX', Record<string, number[]>>;
export type ZipState = keyof typeof areas;
const communities = { CO: 'colorado', NM: 'albuquerque', TX: 'austin' } as const;

export function zipState(zip: string): ZipState | undefined {
  if (/^\d{5}$/.test(zip)) return (['CO', 'NM', 'TX'] as const).find(state => areas[state][zip]);
}

export function zipCommunity(zip: string): (typeof communities)[ZipState] | undefined {
  const state = zipState(zip);
  return state && communities[state];
}

// The Census Gazetteer represents ZIP areas, so some mail-only codes have no point.
export function zipPoint(zip: string): Point | undefined {
  const state = zipState(zip);
  const coords = state && areas[state][zip];
  if (coords) return [coords[0], coords[1]];
}

/**
 * The directory around a device position: the market of the closest supported
 * ZIP area center, if one lies within `limit` miles. A position farther from
 * every ZIP gets nothing, never a market hundreds of miles away.
 */
export function nearestCommunity(point: Point, limit = 25): (typeof communities)[ZipState] | undefined {
  let best: { state: ZipState; miles: number } | undefined;
  for (const state of ['CO', 'NM', 'TX'] as const) {
    for (const [lat, lon] of Object.values(areas[state])) {
      const miles = milesBetween(point, [lat, lon]);
      if (miles <= limit && (!best || miles < best.miles)) best = { state, miles };
    }
  }
  return best && communities[best.state];
}

export function milesBetween([lat, lon]: Point, [otherLat, otherLon]: Point) {
  const rad = Math.PI / 180;
  const a = Math.sin((otherLat - lat) * rad / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(otherLat * rad) * Math.sin((otherLon - lon) * rad / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
}

type Located = { location?: VenuePoint };
export function withinRadius<T>(rows: T[], near: Nearby | undefined, camp: (row: T) => Located) {
  if (!near) return { matches: rows, unknown: 0 };
  let unknown = 0;
  const distances = new Map<T, number>();
  const matches = rows.filter(row => {
    const location = camp(row).location;
    if (!location) {
      unknown++;
      return false;
    }
    const distance = milesBetween(near.origin, location.point);
    distances.set(row, distance);
    return distance <= near.miles;
  });
  matches.sort((a, b) => distances.get(a)! - distances.get(b)!);
  return { matches, unknown };
}

export function distanceLabel(near: Nearby, location: VenuePoint) {
  const distance = milesBetween(near.origin, location.point);
  return (distance < 0.1 ? 'Under 0.1 mi' : 'About ' + distance.toFixed(1) + ' mi') +
    (location.via === 'zip' ? ' · Camp ZIP estimate' : '');
}
