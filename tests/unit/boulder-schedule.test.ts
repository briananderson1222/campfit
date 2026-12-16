import { it, expect } from 'vitest';
import {
  boulderSchedule,
  compareBoulderSchedule,
  linkedBoulderSchedule,
} from '@/lib/ingestion/boulder-schedule';
import { dateProgram } from '@/lib/ingestion/date-programs';
import { scheduleDocuments } from '@/lib/ingestion/schedule-documents';
import { boulderWeeks } from '@/lib/ingestion/boulder-weeks';

const hub = 'https://www.colorado.edu/sciencediscovery/summer-hub';
const schedule = boulderSchedule('2-3');
const link = '<a href="/sciencediscovery/media/1645">K-8 Camp Schedule (CU Boulder)</a>';
const html = '<main>Summer 2027 Catalog' + link + '</main>';

it('shows labeled same-site media as leads without admitting unrelated, private or external URLs', () => {
  const body =
    link +
    '<a href="/media/123">Grades 7-12 Schedule (CU Anschutz)</a>' +
    [
      '/media/1?token=secret',
      '/login/media/2',
      '/archive/media/3',
      'https://other.example/media/4',
      '/media/anything',
    ]
      .map((href) => `<a href="${href}">Camp schedule</a>`)
      .join('') +
    '<a href="/media/5">Staff summer schedule</a><a href="/media/6">Gallery</a>';
  expect(scheduleDocuments(body, hub)).toEqual([schedule.url, 'https://www.colorado.edu/media/123']);
});

it('binds each grade to its Boulder grid, rejecting stale, duplicate or redirected references', () => {
  expect(linkedBoulderSchedule(html, hub, '2-3')).toEqual(schedule);
  expect(linkedBoulderSchedule(html, hub, '9-12')).toBeUndefined();
  for (const invalid of [
    html.replace('2027', '2026'),
    html.replace('Boulder', 'Anschutz'),
    html.replace('1645', '1642'),
    html.replace(link, link + link),
    html.replace('Catalog', 'Catalog postponed'),
  ])
    expect(linkedBoulderSchedule(invalid, hub, '2-3')).toBeUndefined();
  const slug = 'cu-science-discovery-grades-2-3';
  expect(dateProgram(hub, 'boulder', slug, 'CU Science Discovery · Grades 2-3')?.reader).toBe('cu');
  expect(dateProgram(hub, 'boulder', slug, 'CU Science Discovery · Grades 4-5')).toBeUndefined();
  expect(dateProgram(hub, 'denver', slug, 'CU Science Discovery · Grades 2-3')).toBeUndefined();
  expect(Object.values(boulderWeeks).map((rows) => rows.flatMap((row) => row[2]).length)).toEqual([
    16, 8, 17, 21, 18,
  ]);
});

it('requires the exact reviewed file and every named session including Friday exceptions', () => {
  const rows = [
    ['CUSD Monarch Project', '06-01', '06-04'],
    ['CUSD Monarch Project', '06-14', '06-17'],
    ['ECO Art Masters', '06-28', '07-02'],
    ['ECO Art Masters', '07-19', '07-23'],
    ['Mind Benders Academy', '06-07', '06-11'],
    ['Mind Benders Academy', '07-12', '07-16'],
    ['Wild Engineering Expedition', '06-21', '06-25'],
    ['Wild Engineering Expedition', '07-26', '07-30'],
  ].map(([name, start, end]) => ({
    id: name + start,
    label: name + (end === '06-17' ? '' : ' (ends 4 PM, 3 PM Friday)'),
    startDate: '2027-' + start,
    endDate: '2027-' + end,
    startTime: '9:00 AM',
    endTime: end === '06-17' ? '4:00 PM' : null,
    earlyDropOff: null,
    latePickup: null,
  }));
  const check = (schedules = rows, hash = schedule.hash) =>
    compareBoulderSchedule('2-3', hash, { city: 'Boulder', schedules });
  expect(check()).toBe(8);
  expect(check(rows, 'changed')).toBeUndefined();
  expect(check(rows.slice(1))).toBeUndefined();
  expect(check([...rows, rows[0]])).toBeUndefined();
  for (const change of [{ label: 'Another course' }, { startDate: '2027-06-02' }, { endTime: '4:00 PM' }])
    expect(check([{ ...rows[0], ...change }, ...rows.slice(1)])).toBeUndefined();
});
