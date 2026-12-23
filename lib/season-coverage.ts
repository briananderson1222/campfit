import { type Camp, SUMMER_YEAR } from './types';
import { isCampVerified } from './trust';
import { formatCampDate } from './date-format';

export function seasonSessions(camp: Pick<Camp, 'schedules'>, year = SUMMER_YEAR) {
  return camp.schedules.filter(s => s.startDate.startsWith(year + '-'));
}

export function seasonCoverage(camps: Camp[], checks: ReadonlyMap<string, string>, year = SUMMER_YEAR) {
  let listings = 0, sessions = 0, verified = 0, ai = 0;
  const dates: string[] = [];
  for (const camp of camps) {
    const rows = seasonSessions(camp, year);
    if (!rows.length) continue;
    listings++;
    sessions += rows.length;
    if (isCampVerified(camp)) {
      verified += rows.length;
      continue;
    }
    for (const row of rows) {
      const date = checks.get(row.id);
      if (date) {
        ai++;
        dates.push(date);
      }
    }
  }
  dates.sort();
  return { year, listings, sessions, verified, ai, first: dates.at(0), last: dates.at(-1) };
}

export function coverageText({ year, sessions, listings }: ReturnType<typeof seasonCoverage>) {
  if (!sessions) return `No ${year} session dates listed yet.`;
  return `${sessions.toLocaleString('en-US')} ${sessions === 1 ? 'session' : 'sessions'} in ${year} across ${listings} ${listings === 1 ? 'camp' : 'camps'}`;
}

export function reviewText({ verified, ai, first, last }: ReturnType<typeof seasonCoverage>) {
  const lines = [];
  if (verified) lines.push(`${verified} ${verified === 1 ? 'session is' : 'sessions are'} on staff-verified listings.`);
  if (ai && first && last) {
    const period = first === last ? 'on ' + formatCampDate(first)
      : 'from ' + formatCampDate(first) + ' to ' + formatCampDate(last);
    lines.push(`Dates checked automatically for ${ai} ${verified ? 'other ' : ''}${ai === 1 ? 'session' : 'sessions'} against provider pages ${period}.`);
  }
  return lines.join(' ');
}
