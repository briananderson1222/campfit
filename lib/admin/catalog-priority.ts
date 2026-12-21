import { listingZone, zoneLabel } from '@/lib/date-format';
import { clockMinutes } from '@/lib/ingestion/session-time';
import { upcomingOpening } from '@/lib/public-availability';
import { civilToday } from '@/lib/registration-events';
import type { RegistrationStatus } from '@/lib/types';

// Pure ordering for catalog checks. No database, model or network read, so
// the panel can group and sort the report it was handed.

/** Within this many camp-local days a finding counts as upcoming. */
export const UPCOMING_DAYS = 45;
/** Within this many days the date indicator is emphasized. */
export const SOON_DAYS = 14;

export type DateMark = { date: string; days: number; text: string };
/** The next registration opening and session, in the camp's own community zone. */
export type FindingTiming = { opens?: DateMark; session?: DateMark & { ongoing: boolean } };

type TimingCamp = {
  communitySlug: string;
  registrationStatus: RegistrationStatus;
  registrationOpenDate: string | null;
  registrationOpenTime: string | null;
  registrationCloseDate: string | null;
};
type Session = { startDate: string; endDate: string | null };

const between = (from: string, to: string) =>
  Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const shortDay = (date: string) => day.format(new Date(date + 'T12:00:00Z'));

/** "9:00 AM", or null when the stored text is not one clock time. */
function clock(value: string | null) {
  const minutes = clockMinutes(value);
  if (minutes === null) return null;
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/**
 * Upcoming dates for one public listing. The stored opening is a wall time in
 * the camp's community zone, so the time shows with that zone (MT or CT) and
 * only when the zone is known. Ended and impossible windows give nothing.
 */
export function campTiming(camp: TimingCamp, sessions: Session[], now = new Date()): FindingTiming | undefined {
  const zone = listingZone(camp);
  const today = civilToday(zone ?? 'America/Denver', now);
  const out: FindingTiming = {};
  const opening = upcomingOpening(camp, now);
  if (opening) {
    const time = clock(camp.registrationOpenTime);
    const label = zoneLabel(zone);
    const days = between(today, opening);
    out.opens = {
      date: opening,
      days,
      text: 'Opens ' + (days === 0 ? 'today' : shortDay(opening)) + (time && label ? ' · ' + time + ' ' + label : ''),
    };
  }
  const next = sessions
    .filter((s) => s.startDate && s.startDate !== '1970-01-01' && (!s.endDate || s.endDate >= s.startDate))
    .filter((s) => (s.endDate || s.startDate) >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  if (next) {
    const ongoing = next.startDate <= today;
    out.session = {
      date: next.startDate,
      days: ongoing ? 0 : between(today, next.startDate),
      ongoing,
      text: ongoing ? 'In session' : 'Starts ' + shortDay(next.startDate),
    };
  }
  return out.opens || out.session ? out : undefined;
}

/** Days to the nearer of the next opening and session, or Infinity. */
export function soonest(timing: FindingTiming | undefined) {
  return Math.min(timing?.opens?.days ?? Infinity, timing?.session?.days ?? Infinity);
}

// Infinity - Infinity is NaN, so compare rather than subtract.
const order = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);

export const upcoming = (f: { timing?: FindingTiming }) => soonest(f.timing) <= UPCOMING_DAYS;

type Groupable = { id: string; area: string; timing?: FindingTiming; group?: { key: string; name: string } };
export type FindingGroup<T> = { key: string; name?: string; camps: number; soon: number; findings: T[] };

/**
 * One group per linked provider in the camp's own community. Unlinked,
 * generic and other-community listings carry no group and stay alone, so
 * unrelated camps never share a heading. The area is part of the key as well.
 * Groups and their rows run soonest first, then in report order.
 */
export function groupFindings<T extends Groupable>(findings: T[]): FindingGroup<T>[] {
  const groups = new Map<string, FindingGroup<T> & { first: number }>();
  findings.forEach((f, i) => {
    const key = f.group ? 'provider:' + f.area + ':' + f.group.key : 'camp:' + f.id;
    const g = groups.get(key) ?? { key, name: f.group?.name, camps: 0, soon: Infinity, findings: [], first: i };
    if (!g.findings.some((x) => x.id === f.id)) g.camps++;
    g.findings.push(f);
    g.soon = Math.min(g.soon, soonest(f.timing));
    groups.set(key, g);
  });
  return [...groups.values()]
    .sort((a, b) => order(a.soon, b.soon) || a.first - b.first)
    .map(({ first: _first, ...g }) => ({
      ...g,
      findings: g.findings
        .map((f, i) => ({ f, i }))
        .sort((a, b) => order(soonest(a.f.timing), soonest(b.f.timing)) || a.i - b.i)
        .map(({ f }) => f),
    }));
}

/** Whole groups, soonest first, until `limit` rows are shown. A group is never split. */
export function pageGroups<T>(groups: FindingGroup<T>[], limit: number) {
  const page: FindingGroup<T>[] = [];
  let rows = 0;
  for (const g of groups) {
    if (rows >= limit) break;
    page.push(g);
    rows += g.findings.length;
  }
  return { page, left: groups.reduce((n, g) => n + g.findings.length, 0) - rows };
}
