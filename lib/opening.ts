import { clockMinutes } from './ingestion/session-time';
import { civilToday, zonedInstant } from './registration-events';

/** Days until a listed opening, counted in the listing's zone (Denver when not given). */
export function countdown(date: string, now = new Date(), zone: string | null = 'America/Denver') {
  const days = Math.round((Date.parse(date) - Date.parse(civilToday(zone ?? 'America/Denver', now))) / 86400000);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : days > 1 ? 'in ' + days + ' days' : '';
}

// Resolve the listing's wall time without depending on the server's zone.
// A missing, ambiguous or nonexistent clock time, or an unknown zone, stays
// an all-day event.
export function openingStart(day: string, clock: string | null, zone: string | null = 'America/Denver') {
  const minutes = clockMinutes(clock);
  const timeless = 'DTSTART;VALUE=DATE:' + day.replaceAll('-', '');
  if (minutes === null || !zone) return timeless;
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const instant = zonedInstant(day, time, zone);
  return instant.ok ? 'DTSTART:' + instant.iso.replace(/[-:]/g, '').slice(0, 15) + 'Z' : timeless;
}
