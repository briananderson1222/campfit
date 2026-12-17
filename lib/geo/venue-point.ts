import type { Camp } from '../types';
import { venueCity } from '../venue';
import { zipPoint, type VenuePoint } from './nearby';
import points from './venue-points.json';

// Match only the published address and city together, never a program name,
// provider HQ, neighborhood or guessed centroid of a whole city.
export function venuePoint(camp: Pick<Camp, 'city' | 'neighborhood' | 'state' | 'zip' | 'address' | 'latitude' | 'longitude'>): VenuePoint | undefined {
  const { latitude, longitude } = camp;
  const address = camp.address?.trim() ?? '';
  if (/\b(?:p\.?\s*o\.?\s+box|multiple locations|various locations)\b/i.test(address)) return;
  if (latitude != null && longitude != null && Number.isFinite(latitude) && Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && (latitude || longitude)) {
    return { point: [latitude, longitude], via: 'venue' };
  }
  if (camp.state && !/^(CO|Colorado)$/i.test(camp.state.trim())) return;
  const key = (venueCity(camp) + '|' + address).toLowerCase();
  const position = (points as Record<string, number[]>)[key];
  if (position) return { point: [position[0], position[1]], via: 'venue' };
  // A five-digit street number is not a ZIP.
  const embedded = address.match(/\b(?:CO\.?|Colorado)\s+(\d{5})(?:-\d{4})?\)?$/i)?.[1];
  const recorded = camp.zip?.trim().match(/^(\d{5})(?:-\d{4})?$/)?.[1];
  if (recorded && embedded && recorded !== embedded) return;
  const point = zipPoint(recorded || embedded || '');
  if (point) return { point, via: 'zip' };
}
