import { load } from 'cheerio';
import type { Camp } from '../types';

const changed = /cancelled|canceled|rescheduled|postponed/i;
const clean = (value: string) => value.replace(/\s+/g, ' ').trim();

function validDay(iso: string) {
  const date = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(iso);
}

// The regular AM and PM tables contain hundreds of school days at the same address.
export function compareDiscoveryLink(
  html: string,
  site: string,
  location: string,
  schedules: Camp['schedules'],
) {
  const $ = load(html);
  const title = $('meta[property="og:title"]');
  if (
    title.length !== 1 ||
    title.attr('content') !== 'Discovery Link - Fee Based (School Year & Summer) at ' + site
  )
    return;
  const heading = $('h5').filter((_, el) => clean($(el).text()) === 'School-Specific Camp Days');
  const section = heading.closest('div[id^="section-"]');
  const table = section.find('table');
  if (
    heading.length !== 1 ||
    section.find('h5').length !== 1 ||
    table.length !== 1 ||
    changed.test(section.text()) ||
    table
      .find('thead th')
      .map((_, el) => clean($(el).text()))
      .get()
      .join('|') !== 'Date|Time|Location'
  )
    return;

  const expected = schedules.filter((s) => s.startDate?.startsWith('2027-'));
  const remaining = new Map(expected.map((s) => [s.startDate, s]));
  if (!expected.length || remaining.size !== expected.length) return;
  for (const row of table.find('tbody tr').toArray()) {
    const cells = $(row).children();
    const iso = cells.first().attr('data-order');
    if (
      cells.length !== 3 ||
      !iso ||
      !/^202[67]-\d\d-\d\d$/.test(iso) ||
      !validDay(iso) ||
      clean(cells.eq(2).text()) !== location
    )
      return;
    const date = new Date(iso);
    const display = date.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    if (
      clean(cells.first().text()).replace(/(\d)(?:st|nd|rd|th) /, '$1 ') !==
      display + ' ' + iso.slice(0, 4)
    )
      return;
    if (iso.startsWith('2026-')) continue;
    const item = remaining.get(iso);
    if (
      !item ||
      item.label !== 'School-specific camp day' ||
      (item.endDate || iso) !== iso ||
      !item.startTime ||
      !item.endTime ||
      clean(cells.eq(1).text()) !== item.startTime + ' - ' + item.endTime
    )
      return;
    remaining.delete(iso);
  }
  if (!remaining.size) return expected.length;
}

// SIDEARM supplies the registration slideshow as JSON. Never execute provider JS.
function scheduleSlide(html: string) {
  const $ = load(html);
  const title = $('meta[property="og:title"]');
  if (title.length !== 1 || title.attr('content') !== 'P.A.S.S Camp') return;
  const scripts = $('script').filter((_, el) => $(el).text().includes('Camp Dates & Schedule'));
  if (scripts.length !== 1) return;
  const assignments = scripts.text().split(/\r?\n/).filter((line) => line.trimStart().startsWith('var obj'));
  if (assignments.length !== 1) return;
  const json = /^\s*var obj = (\{.+\});\s*$/.exec(assignments[0])?.[1];
  if (!json) return;
  try {
    const obj = JSON.parse(json);
    if (obj?.name !== 'register' || obj.type !== 'slideshow' || !Array.isArray(obj.data)) return;
    const slides = obj.data.filter((item: { title?: string }) => item?.title === 'Camp Dates & Schedule');
    if (slides.length === 1 && typeof slides[0].teaser === 'string') return slides[0].teaser as string;
  } catch {
    return;
  }
}

export function comparePassWeeks(html: string, schedules: Camp['schedules']) {
  const slide = scheduleSlide(html);
  if (!slide) return;
  const $ = load(slide);
  if (
    clean($('h3').text()) !== '2027 Camp Weeks' ||
    !$('h3').next().is('p') ||
    $('body').children().length !== 2 ||
    changed.test($('body').text())
  )
    return;
  $('br').replaceWith('\n');
  const lines = $('p').text().split('\n').map(clean).filter(Boolean);
  if (
    !/^Registration opens .+, 2027$/.test(lines[0]) ||
    !/^Majors Announced: [A-Za-z]+ \d+(st|nd|rd|th)$/.test(lines[1])
  )
    return;
  const expected = schedules.filter((s) => s.startDate?.startsWith('2027-'));
  const remaining = new Map(expected.map((s) => [s.startDate, s]));
  if (!expected.length || remaining.size !== expected.length || lines.length !== expected.length + 2) return;
  for (const [index, line] of lines.slice(2).entries()) {
    const week = /^Week (\d+): (\d\d)\/(\d\d)\/2027 - (\d\d)\/(\d\d)\/2027( \| 4-day week)?$/.exec(line);
    if (!week || week[1] !== String(index + 1)) return;
    const start = '2027-' + week[2] + '-' + week[3];
    const end = '2027-' + week[4] + '-' + week[5];
    const days = week[6] ? 4 : 5;
    const item = remaining.get(start);
    if (
      !validDay(start) ||
      !validDay(end) ||
      Date.parse(end) - Date.parse(start) !== (days - 1) * 86400000 ||
      item?.endDate !== end ||
      item.label !== `Week ${week[1]} · ${days} days`
    )
      return;
    remaining.delete(start);
  }
  return expected.length;
}
