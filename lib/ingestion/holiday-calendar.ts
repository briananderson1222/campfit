import { calendarOccurrences, compareOccurrences } from '@kontourai/directory';
import { load } from 'cheerio';
import type { Camp } from '../types';

// Read just the provider's two JSON assignments. Never run page scripts or
// combine dates from different locations. Reject duplicate object keys.
function denver(lines: string[], variable: string) {
  const prefix = 'var ' + variable + ' = ';
  const hits = lines.filter((line) => line.startsWith(prefix));
  if (hits.length !== 1 || !hits[0].endsWith(';')) return;
  const raw = hits[0].slice(prefix.length, -1).trim();
  const data = JSON.parse(raw);
  if (JSON.stringify(data) === raw) return data.denver;
}

export type HolidaySession = {
  key: string;
  start: string;
  end: string;
  from: string;
  to: string;
  /** The provider's calendar offers this half day for booking right now. */
  bookable: boolean;
};

// Every half day on a day the provider runs camp, with whether it can be
// booked now. The feed does not say why a half day is not offered.
// `winter` selects the Winter Break days or every other break. A listing
// that holds both, after the two were merged, gets the whole feed.
export function holidaySessions(html: string, winter: boolean, schedules: Camp['schedules']) {
  const $ = load(html);
  const lines = $('script:not([src])')
    .toArray()
    .flatMap((el) =>
      $(el)
        .text()
        .split(/\r?\n/)
        .map((s) => s.trim()),
    );
  $('script,style,noscript').remove();
  if (/\b(cancelled|canceled|postponed|rescheduled)\b/i.test($('body').text())) return;
  try {
    if (denver(lines, 'HOLIDAY_CAMP_CITIES') !== 'Central Park') return;
    const data = denver(lines, 'HOLIDAY_CAMP_DAYS');
    if (
      data.feed !== true ||
      data.full !== null ||
      !Array.isArray(data.datedBreaks) ||
      data.datedBreaks.length ||
      data.am.start !== '9:00am' ||
      data.am.end !== '12:00pm' ||
      data.pm.start !== '1:00pm' ||
      data.pm.end !== '4:00pm' ||
      !Array.isArray(data.breaks) ||
      !Array.isArray(data.days)
    )
      return;
    const calendar = [];
    for (const group of data.breaks) {
      if (
        !Array.isArray(group.days) ||
        !group.days.length ||
        Object.keys(group).sort().join() !== 'days,name'
      )
        return;
      for (const day of group.days) {
        if (
          !['date', 'closed,date'].includes(Object.keys(day).sort().join()) ||
          ('closed' in day && (typeof day.closed !== 'string' || !day.closed.trim()))
        )
          return;
        calendar.push({ program: group.name, date: day.date, closed: 'closed' in day });
      }
    }
    const availability = [];
    const open = new Set<string>();
    const booking = /^https:\/\/www\.hisawyer\.com\/shredder-stapleton\/schedules\/activity-set\/\d+$/;
    for (const day of data.days) {
      if (
        Object.keys(day).sort().join() !== 'am,amUrl,date,pm,pmUrl' ||
        typeof day.am !== 'boolean' ||
        typeof day.pm !== 'boolean' ||
        !booking.test(day.amUrl) ||
        !booking.test(day.pmUrl)
      )
        return;
      if (day.am) open.add(day.date + '/Morning');
      if (day.pm) open.add(day.date + '/Afternoon');
      availability.push({
        date: day.date,
        slots: [
          { key: 'Morning', from: '09:00', to: '12:00' },
          { key: 'Afternoon', from: '13:00', to: '16:00' },
        ],
      });
    }
    const feed = calendarOccurrences(calendar, availability);
    if (!feed) return;
    // The feed runs through one school year, so winter break starts in
    // December. Compare every published day. Saved sessions from before the
    // feed begins belong to an earlier year and stay out of the comparison.
    const first = calendar.map((day) => day.date).sort()[0];
    const current = schedules.filter((s) => s.startDate && s.startDate >= first);
    const merged = !winter && current.some((s) => s.label.startsWith('Winter Break · '));
    const sessions: HolidaySession[] = feed
      .filter((s) => merged || (s.program === 'Winter Break') === winter)
      .map(({ program, key, start, end, from, to }) => ({
        key: program + ' · ' + key,
        start,
        end,
        from: from!,
        to: to!,
        bookable: open.has(start + '/' + key),
      }));
    const saved = current.map((s) => ({
      key: s.label,
      start: s.startDate,
      end: s.endDate,
      from: s.startTime,
      to: s.endTime,
    }));
    return { sessions, result: compareOccurrences(saved, sessions, { complete: true }) };
  } catch {
    return;
  }
}

export function compareHolidayCalendar(html: string, winter: boolean, schedules: Camp['schedules']) {
  return holidaySessions(html, winter, schedules)?.result;
}
