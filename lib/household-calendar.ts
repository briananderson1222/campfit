/**
 * The household's planned calendar file: each assigned session once, however
 * many campers attend. Camper ordinals appear only when the parent asks for
 * them. Never an age, grade, district, status note or private note.
 */
import { calendarSessionTitle, exclusiveEndDate } from './calendar-dates';
import { safeExternalHref } from './admin/safe-url';
import { publicAddress } from './public-availability';
import { mappableAddress } from './venue';
import type { HouseholdCalendarRow } from './household-repository';

const escape = (text: string) => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n?|\n/g, '\\n');
const stamp = (now: Date) => now.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';

export function householdIcs(rows: HouseholdCalendarRow[], opts: { labels: boolean; origin: string; now?: Date }): string {
  const now = stamp(opts.now ?? new Date());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CampFit//Household plan//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:My CampFit Household Plan'];
  const seen = new Set<string>();
  for (const row of rows) {
    const s = row.session;
    if (!s.startDate || seen.has(s.id)) continue;
    seen.add(s.id);
    const who = opts.labels && row.campers.length ? ` · ${row.campers.length === 1 ? 'Camper' : 'Campers'} ${row.campers.join(' & ')}` : '';
    const website = safeExternalHref(row.websiteUrl);
    lines.push('BEGIN:VEVENT', `UID:campfit-household-${escape(s.id)}@camp.fit`, `DTSTAMP:${now}`,
      `DTSTART;VALUE=DATE:${s.startDate.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${exclusiveEndDate(s.startDate, s.endDate)}`,
      `SUMMARY:${escape(calendarSessionTitle(row.name, { label: s.label, startTime: s.startTime, endTime: s.endTime }) + who)}`,
      `DESCRIPTION:${escape(`Planned in CampFit. Confirm dates, hours and enrollment with the provider.\nDetails: ${opts.origin}/c/${row.communitySlug}/camps/${row.slug}`)}`,
      ...(mappableAddress(publicAddress(row.address)) ? [`LOCATION:${escape(mappableAddress(publicAddress(row.address)))}`] : []), ...(website ? [`URL:${website}`] : []),
      'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
