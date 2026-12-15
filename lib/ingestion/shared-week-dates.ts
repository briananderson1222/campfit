import { load } from 'cheerio';
import type { Camp } from '../types';

const changed = /cancelled|canceled|rescheduled|postponed/i;

export function calendarDay(month: string, day: string) {
  const number = { June: 6, July: 7, Aug: 8, August: 8 }[month];
  if (!number || +day < 1 || +day > (number === 6 ? 30 : 31)) return;
  return '2027-0' + number + '-' + day.padStart(2, '0');
}

const groups = ['Yampatykes', 'Nature Explorers', 'Routt Finders', 'Wilderness Rangers'];

// A text conversion loses the colspan that determines which groups run each
// week. Read the original table. Unexpected shapes must go back to a reviewer.
export function yampatikaWeeks(html: string, program: string) {
  const $ = load(html);
  const table = $('table');
  const index = groups.indexOf(program);
  if (
    index === -1 ||
    table.length !== 1 ||
    table.prevAll('h2').first().text().trim() !== '2027 Sessions at a Glance:' ||
    table.children().length !== 1 ||
    changed.test(table.parent().text())
  )
    return;
  const rows = table.children('tbody').children('tr');
  const headers = rows.eq(0).children();
  if (
    headers.length !== groups.length ||
    headers.is('[colspan],[rowspan]') ||
    !groups.every((group, i) => headers.eq(i).text().trim().split(' – ')[0] === group.toUpperCase()) ||
    rows.length % 2 !== 1
  )
    return;
  const weeks = [];
  for (let i = 1; i < rows.length; i += 2) {
    const cells = rows.eq(i).children();
    const description = rows.eq(i + 1).children();
    const shared = Number(cells.first().attr('colspan'));
    const other = Number(cells.last().attr('colspan') ?? '1');
    if (
      cells.length !== 2 ||
      cells.first().is('[rowspan]') ||
      cells.last().attr('rowspan') !== '2' ||
      ![2, 3].includes(shared) ||
      shared + other !== groups.length ||
      description.length !== 1 ||
      description.is('[rowspan]') ||
      Number(description.attr('colspan')) !== shared
    )
      return;
    const week = /^Week (\d+) – (.+?) – (.+)$/.exec(cells.first().text().trim());
    const extra = cells.last().text().trim();
    if (
      !week ||
      +week[1] !== (i + 1) / 2 ||
      (extra !== 'No Camp Offered' && (other !== 1 || !/^Wilderness Rangers \d+$/.test(extra)))
    )
      return;
    if (index >= shared && extra === 'No Camp Offered') continue;
    weeks.push({
      label: index < shared ? week[3] : extra,
      dates: week[2].replace(/(\d)(?:st|nd|rd|th)\b/g, '$1'),
    });
  }
  return weeks;
}

export function audubonWeeks(text: string) {
  const section = text.split(/^- +### Camp Themes & Weeks\s*$/m);
  if (section.length !== 2) return;
  const body = section[1].split(/^- +### Camp Descriptions\s*$/m);
  if (body.length !== 2 || changed.test(body[0])) return;
  const heading = '2027 Themes (for BOTH Full & Half Day Camps):';
  const parts = body[0].split(heading);
  if (parts.length !== 2 || text.split(heading).length !== 2 || /20\d\d/.test(parts[0])) return;
  const weeks = [];
  let holiday = false;
  for (const line of parts[1]
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)) {
    if (/^- +No camp - July 5-9$/.test(line)) {
      if (holiday) return;
      holiday = true;
      continue;
    }
    const match = /^- +(.+?) - (Epic Animal Adventures|Survive the Wild)$/.exec(line);
    if (!match) return;
    const range = weekRange(match[1]);
    if (!range || (range.start <= '2027-07-09' && range.end >= '2027-07-05')) return;
    weeks.push({ dates: match[1], label: match[2] });
  }
  return holiday ? weeks : undefined;
}

function weekRange(dates: string) {
  const date = /^(June|July|Aug|August) (\d{1,2})-(?:(June|July|Aug|August) )?(\d{1,2})$/.exec(dates);
  if (!date) return;
  const start = calendarDay(date[1], date[2]);
  const end = calendarDay(date[3] ?? date[1], date[4]);
  if (start && end && start <= end) return { start, end };
}

export function compareWeeks(weeks: ReturnType<typeof audubonWeeks>, schedules: Camp['schedules']) {
  const expected = schedules.filter((s) => s.startDate?.startsWith('2027-'));
  if (!weeks?.length || expected.length !== weeks.length) return;
  const pending = new Map(expected.map((s) => [s.startDate, s]));
  if (pending.size !== weeks.length) return;
  for (const { dates, label } of weeks) {
    const range = weekRange(dates);
    if (!range) return;
    const { start, end } = range;
    const stored = pending.get(start);
    if (!stored || stored.label !== label || stored.endDate !== end) return;
    pending.delete(start);
  }
  return weeks.length;
}
