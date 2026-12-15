import { calendarDay } from './shared-week-dates';
import { uniqueSection } from '@kontourai/traverse';
import type { Camp } from '../types';

const tables = [
  ['Traditional (Ages: 7-12)', 'Traditional'],
  ['Two-Week Traditional Camp (Ages: 10-14)', 'Traditional'],
  ['Challenger Program (Ages: 13-14)', 'Challenger'],
  ['Adventure/Trekker Trips (Ages: 13-17)', 'Adventure and Trekker'],
  ['Leadership Training Programs (Completed 9th Grade)', 'Leadership Training'],
  ['Day Camps', 'Day Camp'],
] as const;
const header = [
  'Age',
  'Dates',
  'Rates',
  'Availability',
  '(Male Identifying)',
  'Availability',
  '(Female Identifying)',
];
const fields = [
  'Age',
  'Dates',
  'Rates',
  'Availability (Male Identifying)',
  'Availability (Female Identifying)',
];

// The same session names occur in multiple programs. Match the complete
// table inside its season, including both layouts of every responsive row.
export function compareOurayDates(text: string, program: string, schedules: Camp['schedules']) {
  const day = program === 'Day Camp';
  const section = uniqueSection(
    text,
    day ? '2027 Youth Day Camp Sessions' : '2027 Youth Overnight Camp Sessions',
  );
  const boundary = uniqueSection(text, day ? 'About the Waitlist' : '2027 Youth Day Camp Sessions');
  if (section?.depth !== 2 || boundary?.depth !== 2 || section.end >= boundary.start) return;
  const block = text.slice(section.start, boundary.start);
  if (/\b(cancelled|canceled|rescheduled|postponed)\b/i.test(block)) return;
  const lines = block
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean);
  if (day && lines.at(-1) === '[Apply for a Scholarship](/About/Apply-for-Scholarship)') lines.pop();
  const key = (label: string, start: string, end: string) => JSON.stringify([label, start, end]);
  const expected = schedules.filter((s) => s.startDate?.startsWith('2027-'));
  const pending = new Set(expected.map((s) => key(s.label, s.startDate!, s.endDate ?? '')));
  if (!expected.length || pending.size !== expected.length) return;
  let pos = 0;
  for (const [heading, group] of tables) {
    if ((group === 'Day Camp') !== day) continue;
    if (lines[pos++] !== '### ' + heading || !header.every((value) => lines[pos++] === value)) return;
    const first = pos;
    while (pos < lines.length && lines[pos + 1] !== 'Age') {
      const row = lines.slice(pos, pos + 16);
      if (
        row.length !== 16 ||
        !row[0].startsWith('### ') ||
        !fields.every((field, i) => row[6 + 2 * i] === field && row[7 + 2 * i] === row[i + 1])
      )
        return;
      pos += 16;
      if (group !== program) continue;
      const [, ages, dates, rate] = row;
      const match =
        /^(June|July|Aug|August) (\d{1,2}) *- *(?:(June|July|Aug|August) *)?(\d{1,2})(?: \(M-F\))?$/.exec(
          dates,
        );
      if (!match) return;
      const start = calendarDay(match[1], match[2]);
      const end = calendarDay(match[3] ?? match[1], match[4]);
      const audience = ages.startsWith('Completed ') ? ages : 'Ages ' + ages.replace('-', '–');
      const label = row[0].slice(4).replaceAll('"', '') + ' · ' + audience + (day ? '' : ' · ' + rate);
      if (!start || !end || end < start || !pending.delete(key(label, start, end))) return;
    }
    if (pos === first) return;
  }
  if (pos === lines.length && !pending.size) return expected.length;
}
