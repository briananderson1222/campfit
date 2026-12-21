/**
 * Provider insights: the rules for what may be counted and what may be shown
 * (docs/provider-season.md, migration 066). Pure and free of server imports.
 *
 * - Counting: allowlisted values only. A referral names a public listing by
 *   community and slug (and a session only when the clicked link names one).
 *   An empty search names a community, optionally a summer week and an
 *   activity. Nothing else leaves the browser.
 * - Showing: fixed four-week windows of complete Monday–Sunday weeks. A count
 *   under FLOOR is "Under 10"; zero is shown only when collection ran for the
 *   whole window, otherwise "not enough data". A breakdown is shown only when
 *   every part reaches FLOOR, and no total is shown beside a partial list, so
 *   nothing hidden can be recovered by subtraction.
 */
export const COLLECT_SWITCH = 'CAMPFIT_PROVIDER_INSIGHTS_COLLECT';

/**
 * The page tells the browser whether to send insight signals: the root layout
 * renders data-insights="on" on <html> only while collection is "on". Missing
 * or anything else means off. No scope, IDs or other settings are shipped.
 */
export function insightsEnabled(root: { dataset: DOMStringMap } | null | undefined) {
  return root?.dataset.insights === 'on';
}

export const FLOOR = 10;
export const WINDOW_WEEKS = 4;
export const RETENTION_DAYS = 90;

const DAY_MS = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// A Monday. Windows are consecutive, non-overlapping 28-day blocks from here,
// so two published totals never differ by a single week's count.
const EPOCH = Date.parse('2024-01-01T00:00:00Z');

/** The latest complete fixed four-week block (Monday–Sunday weeks) before `today`, a Denver civil date. */
export function insightWindow(today: string) {
  const now = Date.parse(today + 'T00:00:00Z');
  const span = WINDOW_WEEKS * 7;
  const block = Math.floor((now - EPOCH) / DAY_MS / span) - 1;
  const start = EPOCH + block * span * DAY_MS;
  const end = start + (span - 1) * DAY_MS;
  const weeks = Array.from({ length: WINDOW_WEEKS }, (_, i) => ({
    start: iso(start + i * 7 * DAY_MS),
    end: iso(start + i * 7 * DAY_MS + 6 * DAY_MS),
  }));
  return { start: iso(start), end: iso(end), weeks, days: WINDOW_WEEKS * 7 };
}

export type CollectionDay = { day: string; everywhere: boolean; listings: string[]; communities: string[] };

/**
 * Whether collection covered this listing (or, with only a community, this
 * area) on every day of the window. Coverage of other listings never counts.
 */
export function covered(days: CollectionDay[], subject: { id?: string; communitySlug: string }, window: { start: string; end: string; days: number }) {
  const hits = new Set(
    days
      .filter((d) => d.day >= window.start && d.day <= window.end)
      .filter((d) => d.everywhere || (subject.id !== undefined && d.listings.includes(subject.id)) || d.communities.includes(subject.communitySlug))
      .map((d) => d.day),
  );
  return hits.size >= window.days;
}

export type Shown = { kind: 'count'; value: number } | { kind: 'low' } | { kind: 'none' };

export function shown(total: number, covered: boolean): Shown {
  if (!covered) return total >= FLOOR ? { kind: 'count', value: total } : { kind: 'none' };
  if (total === 0) return { kind: 'count', value: 0 };
  return total < FLOOR ? { kind: 'low' } : { kind: 'count', value: total };
}

export function shownText(value: Shown) {
  return value.kind === 'count' ? value.value.toLocaleString('en-US') : value.kind === 'low' ? 'Under 10' : '—';
}

/** All parts, or none: a single small part beside a shown total would be recoverable. */
export function breakdown(parts: number[], covered: boolean): number[] | null {
  return covered && parts.length > 0 && parts.every((n) => n >= FLOOR) ? parts : null;
}

/** Area combinations that reach the floor, largest first. No totals: they would expose the omitted ones. */
export function demandRows<T extends { total: number }>(rows: T[], limit = 6): T[] {
  return rows.filter((r) => r.total >= FLOOR).sort((a, b) => b.total - a.total).slice(0, limit);
}

const SLUG = /^[a-z0-9-]{1,120}$/;
const SESSION = /^[A-Za-z0-9_-]{1,64}$/;
const WEEK = /^20\d{2}-\d{2}-\d{2}$/;
const ACTIVITY = /^[A-Z_]{1,20}$/;

type Headers = { get(name: string): string | null };

export type Signal =
  | { kind: 'referral'; area: string; listing: string; session: string }
  | { kind: 'demand'; area: string; week: string; activity: string };

/** Read one signal from request headers, against the allowlists. Anything unexpected is refused. */
export function readSignal(
  headers: Headers,
  allow: { areas: readonly string[]; weeks: readonly string[]; activities: readonly string[] },
): Signal | null {
  const kind = headers.get('x-campfit-insight');
  const area = headers.get('x-campfit-area') ?? '';
  if (!allow.areas.includes(area)) return null;
  if (kind === 'referral') {
    const listing = headers.get('x-campfit-listing') ?? '';
    const session = headers.get('x-campfit-session') ?? '';
    if (!SLUG.test(listing) || (session && !SESSION.test(session))) return null;
    return { kind, area, listing, session };
  }
  if (kind === 'demand') {
    const week = headers.get('x-campfit-week') ?? '';
    const activity = headers.get('x-campfit-activity') ?? '';
    if ((week && (!WEEK.test(week) || !allow.weeks.includes(week))) ||
        (activity && (!ACTIVITY.test(activity) || !allow.activities.includes(activity)))) return null;
    if (!week && !activity) return null;
    return { kind, area, week, activity };
  }
  return null;
}

/** The public camp page a referral may come from: /c/<community>/camps/<slug>. */
export function listingPath(path: string) {
  const match = /^\/c\/([a-z0-9-]+)\/camps\/([a-z0-9-]+)\/?$/.exec(path);
  return match ? { area: match[1], listing: match[2] } : null;
}

/**
 * In-memory abuse limit for one server instance. Keys are one-way hashes the
 * caller derives per day; nothing is stored or logged. A repeat click on the
 * same listing within 30 minutes counts once, and one key may add at most
 * `max` signals per ten minutes.
 */
export function createLimiter(max = 20, size = 10000) {
  const windows = new Map<string, { count: number; reset: number }>();
  const recent = new Map<string, number>();
  return function admit(key: string, item: string, now = Date.now()) {
    if (windows.size > size) windows.clear();
    if (recent.size > size) recent.clear();
    const repeat = recent.get(key + '|' + item);
    if (repeat && repeat > now) return false;
    const slot = windows.get(key);
    if (slot && slot.reset > now) {
      if (slot.count >= max) return false;
      slot.count++;
    } else windows.set(key, { count: 1, reset: now + 600000 });
    recent.set(key + '|' + item, now + 1800000);
    return true;
  };
}
