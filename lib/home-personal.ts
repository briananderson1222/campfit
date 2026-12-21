import { communityLabel, stateOf, statewide } from './communities';
import { describePreferences, type Preferences } from './follow-filters';
import { placesPath } from './places';
import { searchKey as recentKey, structured, type RecentSearch } from './recent-searches';
import { routes } from './routes';
import type { Community } from './types';

export type FollowRow = { communitySlug: string; filters: Preferences };
export type AreaShortcut = { slug: string; href: string; label: string; count: number };
export type SavedSearch = { area: string; href: string; name: string; label: string; filters: Preferences; recent?: true };

/** Label and count for a directory with published listings, or nothing. */
function livePlaces(communities: readonly Pick<Community, 'communitySlug' | 'displayName' | 'count'>[]) {
  const live = new Map(communities.filter((c) => c.count > 0).map((c) => [c.communitySlug, c]));
  const colorado = [...live.values()].filter((c) => stateOf(c.communitySlug).statewide === statewide)
    .reduce((sum, c) => sum + c.count, 0);
  return (slug: string) => {
    if (slug === statewide) return colorado ? { label: 'Colorado', count: colorado } : undefined;
    const area = live.get(slug);
    return area && { label: slug === 'denver' ? 'Denver area' : communityLabel(slug, area.displayName), count: area.count };
  };
}

/** A link that reopens an area with these filters: statewide places ride in the URL, the rest restore on arrival. */
function searchLink(area: string, saved: Preferences, name: string, recent: boolean): SavedSearch | undefined {
  if (saved?.campId || saved?.updates) return;
  const filters = structured(saved);
  let label: string;
  try {
    label = describePreferences(filters);
  } catch {
    return;
  }
  if (label === 'All camps') return;
  const base = area === statewide ? placesPath({ cities: filters.cities, areas: filters.areas }) : routes.community(area);
  return { area, href: base + (recent ? '#recent-search' : '#saved-search'), name, label, filters, ...(recent && { recent: true as const }) };
}
// Postgres returns JSON keys in its own order: compare searches by content.
const searchKey = (s: Pick<SavedSearch, 'area' | 'filters'>) => recentKey(s);

/**
 * Home page shortcuts from a parent's own follows: each live area once, most
 * recent first, then their filtered searches. Camp follows add only their area.
 * Areas without published listings are left out, never linked.
 */
export function personalShortcuts(rows: readonly FollowRow[], communities: readonly Community[]) {
  const place = livePlaces(communities);
  const areas = new Map<string, AreaShortcut>();
  const searches = new Map<string, SavedSearch>();
  for (const { communitySlug: slug, filters } of rows) {
    const found = place(slug);
    if (!found) continue;
    if (!areas.has(slug)) areas.set(slug, { slug, href: routes.community(slug), ...found });
    const search = searchLink(slug, filters, found.label, false);
    if (search && !searches.has(searchKey(search))) searches.set(searchKey(search), search);
  }
  return { areas: [...areas.values()].slice(0, 6), searches: [...searches.values()].slice(0, 3) };
}

/** This tab's recent searches first, then followed ones, each once, live areas only. */
export function continueExploring(recent: readonly RecentSearch[], followed: readonly SavedSearch[], communities: readonly Community[]) {
  const place = livePlaces(communities);
  const rows = new Map<string, SavedSearch>();
  for (const r of recent) {
    const found = place(r.area);
    const search = found && searchLink(r.area, r.filters, found.label, true);
    if (search && !rows.has(searchKey(search))) rows.set(searchKey(search), search);
  }
  for (const search of followed) if (!rows.has(searchKey(search))) rows.set(searchKey(search), search);
  return [...rows.values()].slice(0, 4);
}
