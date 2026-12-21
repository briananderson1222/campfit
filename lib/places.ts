import { selectedValues } from '@kontourai/directory';
import { areas, inColorado, statewide } from './communities';
import { routes } from './routes';
import type { CampFilters } from './types';

export type Places = Pick<CampFilters, 'cities' | 'areas'>;
export type PlaceQuery = { city?: string | string[]; area?: string | string[] };

export function placesPath(places: Places, calendar = false) {
  const params = new URLSearchParams();
  for (const name of places.cities ?? []) params.append('city', name);
  for (const slug of places.areas ?? []) params.append('area', slug);
  const base = calendar ? routes.communityCalendar(statewide) : routes.community(statewide);
  return base + (params.size ? '?' + params : '');
}

/** A city's camps in the directory that holds them: statewide for Colorado, else the community's own. */
export function cityPath(community: string, city: string) {
  return inColorado(community) ? placesPath({ cities: [city] }) : routes.community(community) + '?' + new URLSearchParams({ city });
}

export function requestedPlaces(query: PlaceQuery, cities: string[]): Places | null {
  const parse = (offered: string[], value?: string | string[]) =>
    value === undefined ? undefined : selectedValues(offered, typeof value === 'string' ? [value] : value);
  const selected = parse(cities, query.city);
  const regions = parse(
    areas.map((a) => a.slug),
    query.area,
  );
  if (selected === null || regions === null) return null;
  return { cities: selected, areas: regions };
}
