import { venuePoint } from '@/lib/geo/venue-point';
import { SUMMER_WEEKS } from '@/lib/types';
import { filterCamps } from '@/lib/camp-search';
import { browseCamp } from '@/lib/browse-camp';
import { directory as site, statewide } from '@/lib/communities';
import { cache } from 'react';
import { getDirectoryCamps } from '@/lib/camp-repository';
import { requestedPlaces, type PlaceQuery } from '@/lib/places';
import { requestedCity, venueCities } from '@/lib/venue';
import { CampExplorer } from '@/components/camp-explorer';
import { publicDateChecks } from '@/lib/session-date-checks';
import { seasonSessions, seasonCoverage } from '@/lib/season-coverage';

import { routes } from '@/lib/routes';
import { checkedDays, listingRank } from '@/lib/listing-evidence';
import { isVerifiedRankingEnabled } from '@/lib/trust';
import { mixedAvailabilityFor } from '@/lib/session-availability-repository';

export const directory = cache(async (slug: string) => {
  const camps = await getDirectoryCamps(slug);
  // One batched read, only while CAMPFIT_AVAILABILITY is fully on (lib/session-availability-repository.ts).
  const [checks, mixed] = await Promise.all([publicDateChecks(camps), mixedAvailabilityFor(camps)]);
  const coverage = seasonCoverage(camps, checks);
  const listings = camps.map((c) => ({
    ...browseCamp(c), location: venuePoint(c), dateChecks: checkedDays(c, checks),
    ...(mixed.has(c.id) && { availabilityMixed: true as const }),
  }));
  const rank = isVerifiedRankingEnabled()
    ? listingRank
    : (c: (typeof listings)[number]) => (seasonSessions(c).length ? 0 : 1);
  listings.sort((a, b) => rank(a) - rank(b));
  return { camps, listings, coverage };
});

export async function DirectoryView({
  community,
  query,
  calendar = false,
}: {
  community: string;
  query: PlaceQuery & { week?: string };
  calendar?: boolean;
}) {
  const { listings, coverage } = await directory(community);
  const { week: requested, city } = query;
  const places = community === statewide ? requestedPlaces(query, venueCities(listings)) : undefined;
  if (places === null)
    return (
      <div className="mx-auto max-w-xl p-8">
        <h1 className="section-heading">One of these places is unavailable</h1>
        <a className="btn-primary mt-4" href={routes.community(statewide)}>
          Choose Colorado cities
        </a>
      </div>
    );
  const initialCity = places ? undefined : requestedCity(listings, city);
  const week = SUMMER_WEEKS.find((w) => w.start === requested)?.start;
  const visible = week || initialCity || places?.cities || places?.areas
    ? filterCamps(listings, {week, city:initialCity, ...places}) : listings;
  const listing = !calendar && visible.length ? site.itemList(
    visible.map((camp) => ({
      name: camp.name,
      path: routes.campDetail(camp.communitySlug, camp.slug),
    })),
  ) : null;
  return (
    <>
      {listing && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(listing).replace(/</g, '\\u003c') }}
        />
      )}
      <CampExplorer
        key={JSON.stringify([week, initialCity, places, calendar])}
        initialPlaces={places}
        calendar={calendar}
        initialCity={initialCity}
        initialWeek={week}
        camps={listings}
        coverage={coverage}
      />
    </>
  );
}
