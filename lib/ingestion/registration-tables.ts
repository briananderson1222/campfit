import { load, type CheerioAPI } from 'cheerio';
import { computeDiff } from './diff-engine';
import { resolveReviewExcerpt } from '@/lib/admin/review-excerpt-resolution';
import { occurrenceAdditions, compareOccurrences, type DirectoryOccurrence } from '@kontourai/directory';
import type { Camp } from '../types';

const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
const date = (key: string, start: string, end: string) => ({ key, start, end, from: null, to: null });

function chess($: CheerioAPI, venue: string) {
  const rows: (DirectoryOccurrence & { excerpt: string; title: string; site: string })[] = [];
  for (const row of $('tr').toArray()) {
    const cells = $(row)
      .children('td')
      .map((_, el) => clean($(el).text()))
      .get();
    if (!cells[1]?.startsWith(venue + ',')) continue;
    if (cells.length !== 5 || !/^Week \d+: TKS Elementary Summer Chess Camp at /.test(cells[0])) return;
    const range = /^(Jun|Jul) (\d\d), 2027 - (Jun|Jul|Aug) (\d\d), 2027$/.exec(cells[2]);
    if (!range) return;
    const start = (range[1] === 'Jun' ? '06' : '07') + '/' + range[2],
      end = (range[3] === 'Jun' ? '06' : range[3] === 'Jul' ? '07' : '08') + '/' + range[4];
    const options = [
      ...cells[3].matchAll(/(Full[ -]Day|Morning|Afternoon) Camp \((\d\d\/\d\d)\/2027-(\d\d\/\d\d)\/2027\)/g),
    ];
    if (options.length !== 3 || cells[3].split('Tuition').length !== 4) return;
    for (const [, name, from, to] of options) {
      if (from !== start || to !== end) return;
      rows.push({
        excerpt: cells.slice(0, 4).join('\n\n'),
        title: cells[0],
        site: cells[1],
        ...date(
          name.startsWith('Full') ? 'Full day' : name,
          '2027-' + from.replace('/', '-'),
          '2027-' + to.replace('/', '-'),
        ),
      });
    }
  }
  return rows;
}

// The same Avid4 booking code can cover multiple grades. A cabin pair is
// one published overnight week. Missing or repeated cabins require review.
function adventure($: CheerioAPI, venue: string, expectedGrades?: string) {
  const central = venue === 'Central Park';
  const grid = central
    ? $('.list-wrapper')
    : $('table').filter(
        (_, el) => clean($(el).find('tr').first().text()) === 'Camps Location Grades Dates Registration Link',
      );
  if (
    grid.length !== 1 ||
    (central
      ? !clean($('title').text()).startsWith('Central Park Colorado Summer Camps')
      : !clean($('body').text()).includes('2027/2028 School Year'))
  )
    return;
  const lines = central ? grid.children('.list-row') : grid.find('tr');
  if (
    central &&
    (lines.length !== grid.children().length ||
      clean(lines.first().text()) !== 'SESSION LOCATION DATE GRADE STATUS REGISTRATION LINK')
  )
    return;
  const rows: DirectoryOccurrence[] = [];
  const cabins = new Map<string, Set<string>>();
  for (const el of lines.slice(1).toArray()) {
    const cells = $(el)
      .find(central ? '.list-item' : 'td')
      .map((_, cell) => clean($(cell).text()))
      .get();
    if (cells.length !== (central ? 6 : 5)) return;
    const [title, site] = cells;
    if (site !== 'CO - ' + venue) continue;
    const grades = cells[central ? 3 : 2].replaceAll(' ', '');
    const range = /^(\d\d)\/(\d\d)\/27 - (\d\d)\/(\d\d)\/27$/.exec(cells[central ? 2 : 3]);
    const m =
      /^(.+) (K|\d+(?:st|nd|rd|th))-(\d+(?:st|nd|rd|th))(?: (Female|Male) Cabin)? #([A-Z]+)(\d{6})(-\w+)$/.exec(
        title,
      );
    if (
      !range ||
      !m ||
      m[6] !== range[1] + range[2] + '27' ||
      grades.toLowerCase() !== (m[2] + '-' + m[3]).toLowerCase()
    )
      return;
    const start = '2027-' + range[1] + '-' + range[2],
      end = '2027-' + range[3] + '-' + range[4];
    if (central) {
      if (m[5] !== 'C' || m[4] || m[7] !== '-1WDC') return;
      rows.push(date(m[1].replace(/ Camp$/, '') + ' • ' + m[2] + '–' + m[3], start, end));
    } else if (venue === 'Golden') {
      if (m[5] !== 'G' || m[4]) return;
      rows.push(date(title.replace(' #', ' · #'), start, end));
    } else {
      const type = m[1].slice(venue.length + 1);
      const name =
        type === '1-WEEK'
          ? '1 Week'
          : type === '3-WEEK'
            ? 'Leadership 3 Weeks'
            : type === 'Mini Camp'
              ? 'Mini Camp'
              : null;
      if (
        grades !== expectedGrades ||
        !m[4] ||
        !name ||
        !m[1].startsWith(venue + ' ') ||
        m[5] !== (venue === 'Camp Blue Sky' ? 'CBS' : 'WP')
      )
        return;
      const key = name + ' · ' + m[5] + m[6] + m[7];
      const id = JSON.stringify([key, start, end, grades]);
      const pair = cabins.get(id) ?? new Set<string>();
      if (pair.has(m[4])) return;
      if (!pair.size) rows.push(date(key, start, end));
      pair.add(m[4]);
      cabins.set(id, pair);
    }
  }
  if ([...cabins.values()].every((pair) => pair.size === 2)) return rows;
}
export function compareRegistration(
  html: string,
  venue: string,
  schedules: Camp['schedules'],
  expectedGrades?: string,
) {
  const $ = load(html);
  $('script,style,noscript').remove();
  const text = clean($('body').text());
  if (/cancelled|canceled|postponed|rescheduled/i.test(text)) return;
  const rows =
    venue.endsWith('Church') || venue.endsWith('Center')
      ? text.includes('Summer 2027 Chess Camp Registration')
        ? chess($, venue)
        : undefined
      : adventure($, venue, expectedGrades);
  if (!rows) return;
  return compareOccurrences(
    schedules
      .filter((s) => s.startDate?.startsWith('2027-'))
      .map((s) => date(s.label, s.startDate, s.endDate)),
    rows,
    { complete: true },
  );
}

// Restrict additive proposals to complete, cited half-day pairs for weeks
// already listed at this venue. Keep the full-day hours. Never copy those
// hours or the camp-wide fee onto a new option.
export function stageChessOptions(html: string, text: string, venue: string, camp: Camp) {
  if (
    camp.websiteUrl !== 'https://tksdenver.jumbula.com/chess-camps' ||
    camp.city !== 'Evergreen' ||
    !['Wulf Recreation Center', 'The Buchanan Recreation Center'].includes(venue) ||
    camp.schedules.some((row) => row.label !== 'Full day' || !row.startDate?.startsWith('2027-'))
  )
    return;
  const $ = load(html);
  $('script,style,noscript').remove();
  const content = clean($('body').text());
  if (
    !content.includes('Summer 2027 Chess Camp Registration') ||
    /cancelled|canceled|postponed|rescheduled|load more/i.test(content)
  )
    return;
  const rows = chess($, venue);
  if (!rows) return;
  const saved = camp.schedules.map((s) => date(s.label, s.startDate, s.endDate));
  const added = occurrenceAdditions(saved, rows, { complete: true });
  if (
    !added?.length ||
    added.length !== saved.length * 2 ||
    added.some(
      (r) =>
        !['Morning', 'Afternoon'].includes(r.key) ||
        !saved.some((s) => s.start === r.start && s.end === r.end),
    )
  )
    return;
  const citations = [];
  for (const r of rows) {
    if (
      !r.site.includes(', Evergreen, CO ') ||
      !r.title.endsWith(' at the ' + venue.replace(/^The /, '') + '!')
    )
      return;
    const result = resolveReviewExcerpt(r.excerpt, text);
    if (result.state !== 'verified') return;
    citations.push({ excerpt: r.excerpt, locator: result.locator });
  }
  const schedules = rows.map((r) => ({
    label: r.key,
    startDate: r.start,
    endDate: r.end,
    startTime: null,
    endTime: null,
    earlyDropOff: null,
    latePickup: null,
  }));
  const changes = computeDiff(
    camp,
    { schedules },
    {},
    { schedules: citations[0].excerpt },
    camp.fieldSources ?? {},
    camp.websiteUrl,
    { schedules: citations[0].locator },
    { schedules: citations },
  );
  if (changes.schedules?.mode !== 'add_items') return;
  const warning =
    added.length +
    ' new half-day options. Check pickup times and set separate half-day fees before publishing.';
  changes.schedules.seasonWarning = warning;
  return { changes, warning, matched: saved.length, added: added.length };
}
