import zips from './colorado-zips.json';

export type Point = readonly [number, number];
export type VenuePoint = { point: Point; via: 'venue' | 'zip' };
export type Nearby = { origin: Point; zip?: string; miles: number };
export const defaultRadius = 10;

// The Census Gazetteer represents ZIP areas, so some mail-only codes have no point.
export function zipPoint(zip: string): Point | undefined {
  const coords = /^\d{5}$/.test(zip) ? (zips as Record<string, number[]>)[zip] : undefined;
  if (coords) return [coords[0], coords[1]];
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
