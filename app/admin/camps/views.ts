// Saved views of the Camps list. Each one answers a single question about
// public camps in one season, so staff find it in the same place as the list.
export const campViews = {
  public: 'Public camps',
  verification: 'Needs verification',
  verified: 'Verified',
  dates: 'Missing dates',
  hours: 'Missing hours',
  care: 'Check aftercare',
  ages: 'Missing ages or grades',
  stale: 'No crawl in 30 days',
  retries: 'Repeated crawl problems',
  prices: 'Missing prices',
  status: 'Unknown registration',
  venues: 'Check venue city',
  unlinked: 'No provider',
  openings: 'Opening dates',
  sources: 'AI source checks',
} as const;

export type CampView = keyof typeof campViews;

export function campView(value: unknown): CampView | undefined {
  return typeof value === 'string' && Object.hasOwn(campViews, value) ? (value as CampView) : undefined;
}

/** The view an earlier Season readiness link asked for. `all` was every public camp. */
export function viewForFilter(filter: unknown): CampView {
  return campView(filter) ?? 'public';
}

export function campViewHref(view: CampView, params: Record<string, string | number | undefined> = {}) {
  const query = new URLSearchParams({ view });
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return '/admin/camps?' + query;
}
