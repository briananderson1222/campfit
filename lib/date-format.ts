export const CAMPFIT_TIME_ZONE = 'America/Denver';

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

export function formatRegistrationDate(
  date: string,
  time: string | null | undefined,
  options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' },
): string {
  const day = formatCampDate(date, options);
  return time?.trim() ? `${day} at ${time.trim()} MT` : day;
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
