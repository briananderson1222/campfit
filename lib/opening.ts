import { clockMinutes } from './ingestion/session-time';
import { denverDate } from './types';

export function countdown(date: string, now = new Date()) {
  const days = Math.round((Date.parse(date) - Date.parse(denverDate(now))) / 86400000);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : days > 1 ? 'in ' + days + ' days' : '';
}

// Resolve Mountain wall time without depending on the server's local zone.
// A missing, ambiguous or nonexistent clock time stays an all-day event.
export function openingStart(day: string, clock: string | null) {
  const minutes = clockMinutes(clock);
  const timeless = 'DTSTART;VALUE=DATE:' + day.replaceAll('-', '');
  if (minutes === null) return timeless;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Denver',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });
  const matches = [6, 7]
    .map((offset) => new Date(Date.parse(day) + (minutes + 60 * offset) * 60000))
    .filter((date) => {
      const [h, m] = formatter.format(date).split(':').map(Number);
      return h * 60 + m === minutes && denverDate(date) === day;
    });
  return matches.length === 1
    ? 'DTSTART:' + matches[0].toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
    : timeless;
}
