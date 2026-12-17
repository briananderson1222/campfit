import { primaryCampType, type Camp } from './types';

type Listing = Pick<Camp, 'id' | 'slug' | 'name' | 'campType' | 'campTypes' | 'schedules'>;

/** The first session a family could still attend, already limited to current sessions. */
export function nextSession(listing: Pick<Camp, 'schedules'>) {
  return [...listing.schedules].sort((a, b) => a.startDate.localeCompare(b.startDate))[0] ?? null;
}

// A family on the summer page is most likely missing the school-break
// program, and the reverse. Then whatever starts soonest. Undated last.
export function orderProviderListings<T extends Listing>(current: Pick<Camp, 'campType' | 'campTypes'>, listings: T[]): T[] {
  const type = primaryCampType(current);
  const rank = (listing: T) => [
    primaryCampType(listing) === type ? 1 : 0,
    nextSession(listing)?.startDate ?? '9999',
    listing.name.toLowerCase(),
    listing.id,
  ] as const;
  return [...listings].sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  });
}
