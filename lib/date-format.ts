import { communityTimeZone } from './communities';

export const CAMPFIT_TIME_ZONE = 'America/Denver';

/**
 * The zone of a listing's own registration dates and time: its community's
 * (Central for Austin, Mountain for Colorado and Albuquerque), null for an
 * unknown community. A record without a community field keeps Denver.
 */
export const listingZone = (camp: { communitySlug?: string | null }) =>
  'communitySlug' in camp ? communityTimeZone(camp.communitySlug) : CAMPFIT_TIME_ZONE;

type DateInput = Date | string | number;

export function formatCampDate(
  value: DateInput,
  options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' },
): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CAMPFIT_TIME_ZONE,
    ...options,
  }).format(normalizeDateInput(value));
}

export function formatCampDateTime(
  value: DateInput,
  options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  },
): string {
  return formatCampDate(value, options);
}

function normalizeDateInput(value: DateInput): Date {
  if (typeof value === 'string') {
    const dateOnly = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) {
      const [, year, month, day] = dateOnly;
      return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
    }
  }
  return new Date(value);
}

/** What families read beside a listing's wall time: MT or CT. Null for any other or unknown zone. */
export function zoneLabel(zone: string | null | undefined): 'MT' | 'CT' | null {
  return zone === 'America/Denver' ? 'MT' : zone === 'America/Chicago' ? 'CT' : null;
}

/**
 * "Jan 5, 2027 at 9:00 AM CT". `zone` is the listing's community zone
 * (communityTimeZone); a listing with no known zone shows the date alone
 * rather than a time in a zone it may not use.
 */
export function formatRegistrationDate(
  date: string,
  time: string | null | undefined,
  options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' },
  zone: string | null = CAMPFIT_TIME_ZONE,
): string {
  const day = formatCampDate(date, options);
  const label = zoneLabel(zone);
  return time?.trim() && label ? `${day} at ${time.trim()} ${label}` : day;
}

export function sessionDateRange(start: string, end: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: CAMPFIT_TIME_ZONE,
  });
  const first = normalizeDateInput(start);
  const last = normalizeDateInput(end || start);
  // Some ICU versions put thin spaces around the range separator. React
  // replaces the search input if server and browser text differ on hydration.
  return formatter.formatRange(first, last < first ? first : last).replace(/\s+/g, ' ');
}
