/** Exclude private paths, invite tokens, search terms and comparison lists. */
export function publicEvent<T extends { url: string }>(event: T, origin: string) {
  const url = new URL(event.url, origin);
  if (url.origin !== origin || !/^\/(?:about|bot|contact|privacy|terms|c\/[a-z0-9-]+(?:\/(?:calendar|compare|camps\/[a-z0-9-]+))?)?\/?$/.test(url.pathname))
    return null;
  return { ...event, url: url.origin + url.pathname };
}

export const activityLabels = {
  search_recovered: 'Searches with matches after an empty result',
  search_widen_city: 'Empty searches with matches in other cities',
  search_widen_week: 'Empty searches with matches in other weeks',
  search_save: 'Search to save', search_provider: 'Search to provider',
  search_plan: 'Search to session pick', match_return: 'New matches opened',
  home: 'Home views', directory: 'Area views', detail: 'Camp views',
  calendar: 'Calendar views', compare: 'Comparison views', open_filters: 'Filter opens',
  search_results: 'Searches with matches', search_empty: 'Searches without matches',
  open_session: 'Session clicks', camp_saved: 'Successful saves',
  provider_visit: 'Provider clicks', calendar_export: 'Calendar download clicks',
};
export type Activity = keyof typeof activityLabels;

export function pageActivity(path: string): Activity | null {
  if (path === '/') return 'home';
  const match = /^\/c\/[a-z0-9-]+(?:\/(calendar|compare|camps\/[a-z0-9-]+))?\/?$/.exec(path);
  if (!match) return null;
  if (!match[1]) return 'directory';
  return match[1] === 'calendar' || match[1] === 'compare' ? match[1] : 'detail';
}
