import type { Camp } from '../types';
import { addressPlaceholder, venueCity } from '../venue';
import { zipPoint, zipState, type VenuePoint, type ZipState } from './nearby';
import points from './venue-points.json';

const stateNames = new Map<string, ZipState>([['co', 'CO'], ['colorado', 'CO'], ['nm', 'NM'], ['new mexico', 'NM'], ['tx', 'TX'], ['tex', 'TX'], ['texas', 'TX']]);
const normalState = (name: string) => name.trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ');

// Match only the published address and city together, never a program name,
// provider HQ, neighborhood or guessed centroid of a whole city.
export function venuePoint(camp: Pick<Camp, 'city' | 'neighborhood' | 'state' | 'zip' | 'address' | 'latitude' | 'longitude'>): VenuePoint | undefined {
  const { latitude, longitude } = camp;
  const address = camp.address?.trim() ?? '';
  if (/\b(?:p\.?\s*o\.?\s+box|multiple locations|various locations)\b/i.test(address)) return;
  // A private location never gives away its exact point. A recorded ZIP still gives an estimate.
  if (addressPlaceholder(address) !== 'withheld' && latitude != null && longitude != null && Number.isFinite(latitude) && Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && (latitude || longitude)) {
    return { point: [latitude, longitude], via: 'venue' };
  }
  const state = camp.state?.trim() ? stateNames.get(normalState(camp.state)) : undefined;
  if (camp.state?.trim() && !state) return;
  // The street table only holds Colorado venues.
  const key = (venueCity(camp) + '|' + address).toLowerCase();
  const position = state && state !== 'CO' ? undefined : (points as Record<string, number[]>)[key];
  if (position) return { point: [position[0], position[1]], via: 'venue' };
  // A five-digit street number is not a ZIP.
  const embedded = address.match(/\b(CO\.?|Colorado|N\.?M\.?|New\s+Mexico|Tex(?:\.|as)?|TX)\s+(\d{5})(?:-\d{4})?\)?$/i);
  const recorded = camp.zip?.trim().match(/^(\d{5})(?:-\d{4})?$/)?.[1];
  if (recorded && embedded && recorded !== embedded[2]) return;
  const zip = recorded || embedded?.[2] || '';
  const area = zipState(zip);
  if (!area || (state && state !== area) || (embedded && stateNames.get(normalState(embedded[1])) !== area)) return;
  const point = zipPoint(zip);
  if (point) return { point, via: 'zip' };
}
