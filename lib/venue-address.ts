import { areaName, directory, pilotFor, stateFor } from './communities';
import { zipState } from './geo/nearby';
import { addressPlaceholder, pendingVenue, streetAddress, venueCity } from './venue';

// How staff read a camp's venue: one cheap, offline check per listing. It only
// compares what the record already says (address, city, ZIP, state and the
// directory area). It never geocodes and never fills a value in.

export const addressGroups = {
  city: 'City',
  conflict: 'City, ZIP or state conflict',
  pending: 'Venue to be announced',
  multiple: 'Several sites',
  name: 'Venue name only',
  missing: 'No address',
} as const;
export type AddressGroup = keyof typeof addressGroups;
export const addressGroup = (value: unknown): AddressGroup | undefined =>
  typeof value === 'string' && Object.hasOwn(addressGroups, value) ? (value as AddressGroup) : undefined;

export type AddressIssue = { group: AddressGroup; label: string };

export type VenueRecord = {
  name: string;
  type?: string | null;
  community: string;
  city?: string | null;
  neighborhood?: string | null;
  address?: string | null;
  state?: string | null;
  zip?: string | null;
  /** The description may identify a pending venue when no street is given. */
  venueNote?: string | null;
};

const states: Record<string, 'CO' | 'NM' | 'TX'> = {
  co: 'CO', colo: 'CO', colorado: 'CO', nm: 'NM', 'n m': 'NM', 'new mexico': 'NM', tx: 'TX', tex: 'TX', texas: 'TX',
};
const stateCode = (value: string | null | undefined) =>
  value?.trim() ? states[value.trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ')] ?? value.trim().toUpperCase() : undefined;
const sameCity = (a: string, b: string) => {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '').replace(/^(?:saint|st)/, 'st').replace(/^mount|^mt/, 'mt');
  return norm(a) === norm(b);
};

/** City, state and ZIP written at the end of an address, as in "1 Main St, Austin, TX 78701". */
export function embeddedPlace(address: string | null | undefined) {
  const value = address?.trim().replace(/[).\s]+$/, '') ?? '';
  // A state needs a city or ZIP beside it, so "Camp at St. Vrain, Colorado"
  // or "1 Colorado Blvd" is never read as a stated place.
  const tail = value.match(/(?:,\s*([A-Za-z][A-Za-z .'-]*?)\s*,?)?\s+(CO|Colo|Colorado|N\.?\s?M|New\s+Mexico|Tex|Texas|TX)\.?(?:\s+(\d{5})(?:-\d{4})?)?$/i);
  if (tail && (tail[1] || tail[3])) return { city: tail[1]?.trim() || undefined, state: stateCode(tail[2]), zip: tail[3] };
  const zip = value.match(/,\s*(\d{5})(?:-\d{4})?$/)?.[1];
  return zip ? { city: undefined, state: undefined, zip } : undefined;
}

export function addressIssues(row: VenueRecord): AddressIssue[] {
  const issues: AddressIssue[] = [];
  const add = (group: AddressGroup, label: string) => issues.push({ group, label });
  const area = areaName(row.community);
  const city = row.city?.trim() ?? '';

  // Venue city, as staff have always checked it.
  if (!city) add('city', 'City missing');
  else if (!venueCity(row) || /multiple|,|\//i.test(row.neighborhood || '')) add('city', 'Check for multiple locations');
  else if (!directory.includes(row.community, city)) add('city', 'Outside the usual area');
  // An online program has no venue to check.
  if (row.type === 'VIRTUAL') return issues;

  const address = row.address?.trim() ?? '';
  const placeholder = addressPlaceholder(address);
  if (pendingVenue(row.name, row.venueNote ?? null, address)) add('pending', 'Venue to be announced');
  // A private location is a complete answer, so there is nothing to check.
  else if (placeholder === 'withheld') return issues;
  else if (placeholder === 'multiple') add('multiple', 'Several sites in one listing');
  else if (placeholder === 'note') add('missing', 'Address is a note, not a venue');
  else if (placeholder === 'mailing') add('name', 'Mailing address only');
  else if (!address) add('missing', 'No address');
  else if (!streetAddress(address)) add('name', 'Venue name only');

  // Compare only what the record states. A ZIP alone stays a usable estimate.
  const listed = stateFor(row.community);
  const inside = embeddedPlace(address);
  const recordedZip = row.zip?.trim() ?? '';
  const zip = recordedZip.match(/^(\d{5})(?:-\d{4})?$/)?.[1];
  const recordedState = stateCode(row.state);
  if (recordedZip && !zip) add('conflict', 'ZIP ' + recordedZip + ' is not a ZIP');
  if (zip && inside?.zip && zip !== inside.zip) add('conflict', 'Address ZIP ' + inside.zip + ', recorded ' + zip);
  if (inside?.city && city && !sameCity(inside.city, city)) add('conflict', 'Address city ' + inside.city + ', recorded ' + city);
  if (inside?.state && recordedState && inside.state !== recordedState) add('conflict', 'Address state ' + inside.state + ', recorded ' + recordedState);
  const state = recordedState ?? inside?.state;
  if (state && state !== listed) add('conflict', state + ' venue in the ' + area + ' list');
  for (const code of new Set([zip, inside?.zip].filter(Boolean) as string[])) {
    const zipArea = zipState(code);
    if (zipArea && zipArea !== listed) add('conflict', 'ZIP ' + code + ' is in ' + zipArea + ', ' + area + ' list');
    // Colorado's table is statewide but omits mail-only codes; the pilot tables
    // cover only their area, so a missing code there is outside it.
    else if (!zipArea && pilotFor(row.community)) add('conflict', 'ZIP ' + code + ' is outside the ' + area + ' area');
  }
  return issues;
}

const order: AddressGroup[] = ['city', 'conflict', 'pending', 'multiple', 'name', 'missing'];
/** Lower is checked first: conflicts are cheap to fix and mislead families most. */
export const addressRank = (issues: AddressIssue[]) =>
  Math.min(order.length, ...issues.map((issue) => order.indexOf(issue.group)));
