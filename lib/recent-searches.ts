import { describePreferences, parsePreferences, type Preferences } from './follow-filters';
import type { browseOptions } from './camp-search';
import { AGE_RANGES, type CampFilters } from './types';

// Recent searches live in this tab only, under the signed-in account. Each is
// an area and its structured filters: never typed text or a location.
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined;
export type RecentSearch = { area: string; filters: Preferences };
const prefix = 'campfit:recent-searches:v1:';
const limit = 5;

export function tabStore(): Store {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

// Only these filters, each of its own type: never a camp id, typed text or a location.
const text = ['category', 'campType', 'city', 'neighborhood', 'aftercare', 'dayHours', 'dateView'] as const;
const lists = ['cities', 'areas'] as const;
const numbers = ['sessionYear', 'maxCost', 'grade'] as const;

/** Known filter fields of the right type, in key order, so equal searches compare equal. */
export function structured(input: unknown): Preferences {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const out: Record<string, unknown> = {};
  for (const key of [...text, ...lists, ...numbers, 'week'].sort()) {
    const value = source[key];
    if ((text as readonly string[]).includes(key) ? typeof value === 'string' && value.length <= 80
      : (lists as readonly string[]).includes(key) ? Array.isArray(value) && value.length > 0 && value.length <= 20
        && value.every((v) => typeof v === 'string' && v.length <= 80)
      : (numbers as readonly string[]).includes(key) ? Number.isInteger(value)
      : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) out[key] = value;
  }
  return out as Preferences;
}
export const searchKey = (s: RecentSearch) => JSON.stringify([s.area, structured(s.filters)]);

export function readRecent(store: Store, account: string): RecentSearch[] {
  if (!account) return [];
  try {
    const rows: unknown = JSON.parse(store?.getItem(prefix + account) ?? '[]');
    return Array.isArray(rows)
      ? rows.filter((r) => typeof r?.area === 'string' && /^[a-z0-9-]{1,64}$/.test(r.area))
          .map((r) => ({ area: r.area as string, filters: structured(r.filters) })).slice(0, limit)
      : [];
  } catch {
    return [];
  }
}

export function rememberSearch(store: Store, account: string, area: string, chosen: Preferences) {
  const search = { area, filters: structured(chosen) };
  if (!account || describePreferences(search.filters) === 'All camps') return false;
  try {
    const rows = [search, ...readRecent(store, account).filter((r) => searchKey(r) !== searchKey(search))].slice(0, limit);
    store?.setItem(prefix + account, JSON.stringify(rows));
    return !!store;
  } catch {
    return false;
  }
}

/**
 * Filters a home page recent link left for this area, once, within a minute.
 * Offered values only; unlike a follow, "schedule pending" can reopen.
 */
export function takeRecentRestore(store: Store, area: string, options: ReturnType<typeof browseOptions>, now = Date.now()): CampFilters | undefined {
  try {
    const raw = store?.getItem('pendingRecent');
    if (!raw) return;
    store?.removeItem('pendingRecent');
    const { data, expires } = JSON.parse(raw);
    if (data?.area !== area || !(expires > now)) return;
    const parsed = parsePreferences(data.filters, options, { pending: true });
    if (!parsed) return;
    const { grade, ...rest } = parsed;
    return { ...rest, ageGroup: AGE_RANGES.find((a) => a.minGrade === grade) };
  } catch {
    return undefined;
  }
}

/** One account, or every account in this tab (sign-out). */
export function clearRecent(store: (Store & Partial<Pick<Storage, 'key' | 'length'>>) | undefined, account?: string) {
  try {
    if (account) return store?.removeItem(prefix + account);
    const keys = Array.from({ length: store?.length ?? 0 }, (_, i) => store?.key?.(i)).filter((k) => k?.startsWith(prefix));
    for (const k of keys) store?.removeItem(k!);
  } catch {
    /* Restricted storage held nothing. */
  }
}
