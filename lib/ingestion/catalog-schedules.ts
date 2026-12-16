import { compareOccurrences, type DirectoryOccurrence } from '@kontourai/directory';
import { load, type CheerioAPI } from 'cheerio';
import type { Camp } from '../types';

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const shift = (iso: string, days: number) =>
  new Date(Date.parse(iso) + days * 86400000).toISOString().slice(0, 10);
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function day(month: string, date: string, year = '2027') {
  const m = months.indexOf(month.slice(0, 3));
  if (m < 0 || !/^\d{1,2}$/.test(date)) return;
  const d = new Date(Date.UTC(+year, m, +date));
  if (d.getUTCMonth() === m) return d.toISOString().slice(0, 10);
}

// The visible headings, filter attributes, and individual booking cells
// independently label the weeks. Do not infer a column from a flattened row.
function lavner($: CheerioAPI, text: string) {
  const grid = $('.camp-table');
  if (
    grid.length !== 1 ||
    !text.includes('Auraria Higher Education Center in Denver') ||
    !text.includes('June 7th to August 13th, 2027') ||
    !text.includes('Regular camp hours are from 9:00am to 3:00pm') ||
    !/^2027 Denver STEM Summer Camps/.test(clean($('title').text()))
  )
    return;
  const headers = grid.children('.camp-headers').children().slice(2);
  const columns = grid.children('.row-header').children().slice(2);
  const weeks = new Map<string, string>();
  if (headers.length !== 10 || columns.length !== headers.length) return;
  for (const [i, el] of headers.toArray().entries()) {
    const label = clean($(el).text());
    const m = /^(June|July|Aug) (\d+)-(?:([A-Za-z]+) )?(\d+)$/.exec(label);
    const start = shift('2027-06-07', 7 * i);
    if (
      !m ||
      day(m[1], m[2]) !== start ||
      day(m[3] ?? m[1], m[4]) !== shift(start, 4) ||
      columns.eq(i).attr('data-date') !== label ||
      columns.eq(i).attr('data-index') !== String(i + 1)
    )
      return;
    weeks.set(label, start);
  }
  const result: DirectoryOccurrence[] = [];
  const ids = new Set<string>();
  const rows = grid.children('.camp-row[data-index]');
  if (grid.children('.camp-row').length !== rows.length + 1) return;
  for (const el of rows.toArray()) {
    const row = $(el);
    const title = clean(row.find('.first-col-text .camp-title').text());
    const ages = row.attr('data-age');
    const cells = row.children().slice(2);
    if (
      !title ||
      !ages ||
      !/^\d+-\d+$/.test(ages) ||
      clean(row.find('.camp-age').text()) !== 'Ages ' + ages ||
      cells.length !== weeks.size
    )
      return;
    const declared = (row.attr('data-date') ?? '').split(',').filter(Boolean);
    if (
      !declared.length ||
      declared.length !== row.find('.camp-info').length ||
      new Set(declared).size !== declared.length
    )
      return;
    for (const [i, cell] of cells.toArray().entries()) {
      const col = $(cell),
        date = col.attr('data-date');
      if (col.attr('data-index') !== String(i + 1)) return;
      if (date === '' && !clean(col.text()) && !col.children().length) continue;
      const info = col.find('.camp-info'),
        id = info.attr('data-session-id');
      const price = clean(col.find('.camp-price').text());
      const start = date && weeks.get(date);
      if (
        !start ||
        !declared.includes(date) ||
        clean(headers.eq(i).text()) !== date ||
        info.length !== 1 ||
        !id ||
        ids.has(id) ||
        info.attr('data-camp-date') !== date ||
        info.attr('data-camp-price') !== price ||
        !/^\$\d+$/.test(price) ||
        clean(col.find('.camp-notes').text())
      )
        return;
      ids.add(id);
      result.push({
        key: title + ' · Ages ' + ages.replace('-', '–') + ' · ' + price,
        start,
        end: shift(start, 4),
        from: '9:00 AM',
        to: '3:00 PM',
      });
    }
  }
  if (grid.find('.camp-info').length === result.length) return result;
}

// The week headings omit the year. Require the same page's explicit season
// policy, registration weekday and eleven consecutive 2027 week ranges.
function artGarage($: CheerioAPI, text: string) {
  if (
    !clean($('title').text()).includes('The Art Garage') ||
    !text.includes('Registration opens Tuesday January 12 at 9:00 AM') ||
    !text.includes('Cancel by May 1, 2027') ||
    !text.includes('Cancel by May 15, 2027') ||
    /\b20(?!27)\d\d\b/.test(text) ||
    !text.includes('11 weeks of summer camp') ||
    !text.includes('AM Half Day: 9am to 12pm') ||
    !text.includes('PM Half Day: 1pm to 4pm')
  )
    return;
  const headings = $('.accordion-item__title').filter((_, el) => /^Week\s+\d/i.test(clean($(el).text())));
  const grid = headings.closest('.accordion-items-container');
  if (headings.length !== 11 || grid.length !== 1 || grid.children().length !== 11) return;
  const result: DirectoryOccurrence[] = [];
  for (const [i, el] of headings.toArray().entries()) {
    const m = /^Week (\d+), (June|July|August) (\d+) - (June|July|August) (\d+)$/.exec(clean($(el).text()));
    const monday = shift('2027-06-07', i * 7);
    const start = i === 4 ? shift(monday, 1) : monday,
      end = shift(monday, 4);
    const items = $(el).closest('.accordion-item').find('.accordion-item__description').children();
    if (!m || +m[1] !== i + 1 || day(m[2], m[3]) !== start || day(m[4], m[5]) !== end || items.length !== 6)
      return;
    for (const item of items.toArray()) {
      const match = /^(.+?), (\d+)-(\d+)yo, (AM|PM):/.exec(clean($(item).text()));
      if (!match) return;
      const am = match[4] === 'AM';
      result.push({
        key: match[1] + ' · ages ' + match[2] + '–' + match[3],
        start,
        end,
        from: am ? '9:00 AM' : '1:00 PM',
        to: am ? '12:00 PM' : '4:00 PM',
      });
    }
  }
  return result;
}

function taDa($: CheerioAPI, text: string, venue: string, school: boolean) {
  const result: DirectoryOccurrence[] = [];
  const grids = $('.summercampgrid').filter(
    (_, el) =>
      clean($(el).children().first().text()) ===
      (venue === 'Central Park' ? 'Central Park Schedule' : venue + ' Location (Week Of)'),
  );
  if (grids.length !== 1) return;
  if (school) {
    const section = $('.schedule');
    if (
      section.length !== 1 ||
      clean(section.children().first().text()).toLowerCase() !== 'schedule (all locations)' ||
      !text.includes('Ages: 5–12 Time: 8:30 AM – 3:30 PM')
    )
      return;
    // The old school-year banner conflicts with the explicit weekday/date
    // rows. Never borrow a year from that banner or from summer registration.
    for (const el of section.find('.w-dyn-item').toArray()) {
      const m = /^([A-Za-z]+), ([A-Za-z]+) (\d+), (2026|2027)\s*;?$/.exec(clean($(el).text()));
      if (!m) return;
      const start = day(m[2], m[3], m[4]);
      if (
        !start ||
        new Date(start).toLocaleDateString('en-US', {
          weekday: 'long',
          timeZone: 'UTC',
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }) !==
          m[1] + ', ' + m[2] + ' ' + m[3] + ', ' + m[4]
      )
        return;
      if (m[4] === '2027')
        result.push({ key: 'School’s Out Camp', start, end: start, from: '8:30 AM', to: '3:30 PM' });
    }
  } else {
    if (!text.includes('2027 Summer Camps') || !text.includes('8:30 AM – 3:30 PM (Monday – Friday)')) return;
    for (const el of grids.find('.w-dyn-item').toArray()) {
      const m = /^(Jun|Jul|Aug) (\d\d), 2027 : (.+) Camp$/.exec(clean($(el).text()));
      if (!m) return;
      const start = day(m[1], m[2]);
      if (!start || new Date(start).getUTCDay() !== 1) return;
      result.push({
        key: venue === 'Highlands' ? 'Highlands · ' + m[3] : m[3] + ' Camp',
        start,
        end: shift(start, 4),
        from: '8:30 AM',
        to: '3:30 PM',
      });
    }
  }
  return result;
}

function animation($: CheerioAPI, text: string) {
  if (
    clean($('title').text()) !== 'Denver Art Summer Camps | Mile High Animation' ||
    !text.includes('Browse All Camps Below!')
  )
    return;
  const cards = $('[data-hook="Grid-item"]');
  if (
    !cards.length ||
    cards.parent().length !== 1 ||
    cards.parent().children('li').length !== cards.length ||
    cards.length !== $('[data-hook="service-card-default-card"]').length ||
    /show more|load more/i.test(text)
  )
    return;
  const result: DirectoryOccurrence[] = [];
  for (const el of cards.toArray()) {
    const card = $(el);
    const title = clean(card.find('[data-hook="service-info-title-text"]').text());
    const details = clean(card.find('[data-hook="tag-line-text"]').text());
    const age = /^Ages (\d+) - (\d+) \| M-F \| 9:00am-3:30pm \| Room 408$/.exec(details);
    const date = /^Starts (Jun|Jul|Aug) (\d+), 2027$/.exec(
      clean(card.find('[data-hook="details-root"]').first().text()),
    );
    const start = date && day(date[1], date[2]);
    if (
      !title ||
      !age ||
      !start ||
      new Date(start).getUTCDay() !== 1 ||
      card.find('[data-hook="service-card-default-card"]').length !== 1
    )
      return;
    result.push({
      key: title + ' · Ages ' + age[1] + '–' + age[2],
      start,
      end: shift(start, 4),
      from: '9:00 AM',
      to: '3:30 PM',
    });
  }
  return result;
}

function soccer($: CheerioAPI, text: string, venue: string) {
  if (
    clean($('h1').text()) !== 'Summer Soccer Camps in Denver 2027' ||
    !text.includes('20 week-long camps, Monday to Friday') ||
    !text.includes('9:00 a.m. – 2:00 p.m.')
  )
    return;
  const blocks = $('h2').filter((_, el) => clean($(el).text()).startsWith('Summer 2027 camps at '));
  const heading = blocks.filter((_, el) => clean($(el).text()) === 'Summer 2027 camps at ' + venue);
  if (heading.length !== 1 || blocks.length !== 3 || blocks.next('ul').children('li').length !== 20) return;
  const result: DirectoryOccurrence[] = [];
  const list = heading.next('ul');
  if (!list.length || list.children().not('li').length) return;
  for (const el of list.children().toArray()) {
    const m = /^(May|Jun|Jul|Aug) (\d+)–(Jun|Jul|Aug) (\d+): (.+ Camp), (Levels \d+–\d+), \$\d+$/.exec(
      clean($(el).text()),
    );
    if (!m) return;
    const start = day(m[1], m[2]),
      end = day(m[3], m[4]);
    if (!start || new Date(start).getUTCDay() !== 1 || end !== shift(start, 4)) return;
    result.push({ key: m[5] + ' · ' + m[6], start, end, from: '9:00 AM', to: '2:00 PM' });
  }
  return result;
}

const readers = { lavner, garage: artGarage, tada: taDa, animation, soccer };
export type CatalogReader = keyof typeof readers;

export function compareCatalog(
  html: string,
  reader: CatalogReader,
  venue: string,
  school: boolean,
  schedules: Camp['schedules'],
) {
  const $ = load(html);
  $('script, style, noscript').remove();
  const text = clean($('body').text());
  if (/cancelled|canceled|postponed|rescheduled/i.test(text)) return;
  const rows = readers[reader]($, text, venue, school);
  if (!rows) return;
  const saved = schedules
    .filter((s) => s.startDate?.startsWith('2027-'))
    .map((s) => ({
      key: s.label ?? '',
      start: s.startDate!,
      end: s.endDate ?? s.startDate!,
      from: s.startTime,
      to: s.endTime,
    }));
  return compareOccurrences(saved, rows, { complete: true });
}
