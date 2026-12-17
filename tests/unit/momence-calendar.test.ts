import { expect, it } from 'vitest';
import { embedsMomence, momenceFeedUrl, momenceSessions, readMomence } from '@/lib/ingestion/momence-calendar';
import { calendarPages, dateProgram } from '@/lib/ingestion/date-programs';
import { checkProgram } from '@/lib/ingestion/program-date-check';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import type { CampSchedule } from '@/lib/types';

const program = { host: 45747, location: 40159, tags: [104986], titles: 'summer' as const, site: 'DENVER' };
const breaks = { host: 45747, location: 40159, tags: [143548, 105585], titles: 'breaks' as const, site: 'DENVER' };
const row = (id: number, week: number, range: string, morning: boolean, startsAt: string, endsAt: string, remaining = 14) => ({
  id,
  hostId: 45747,
  sessionName: `2027 Summer Camp, Week ${week} (${range}), ${morning ? 'Morning' : 'Afternoon'} - DENVER`,
  type: 'course',
  startsAt,
  endsAt,
  isCancelled: false,
  remainingSpots: { remaining, total: 14 },
});
const rows = [
  row(1, 1, '5/31-6/4', true, '2027-05-31T15:00:00.000Z', '2027-06-04T18:00:00.000Z'),
  row(2, 1, '5/31-6/4', false, '2027-05-31T18:00:00.000Z', '2027-06-04T21:00:00.000Z', 0),
];
const page = (payload: unknown[], index = 0, totalCount = payload.length) => ({ payload, pagination: { page: index, pageSize: 20, totalCount } });

it('reads each studio week from the booking feed in Denver time, with whether places remain', () => {
  expect(momenceSessions([page(rows)], program)).toEqual([
    { key: 'Week 1 · Morning', start: '2027-05-31', end: '2027-06-04', from: '09:00', to: '12:00', bookable: true },
    { key: 'Week 1 · Afternoon', start: '2027-05-31', end: '2027-06-04', from: '12:00', to: '15:00', bookable: false },
  ]);
  // A cancelled week is left out. Everything unexpected stops the read.
  expect(momenceSessions([page([rows[0], { ...rows[1], isCancelled: true }])], program)).toHaveLength(1);
  for (const bad of [
    { ...rows[1], sessionName: rows[1].sessionName.replace('DENVER', 'GOLDEN') },
    { ...rows[1], sessionName: 'Holiday 4-Day Camp, Half-day' },
    { ...rows[1], sessionName: rows[1].sessionName.replace('5/31', '6/1') },
    { ...rows[1], sessionName: rows[1].sessionName.replace('Afternoon', 'Morning') },
    { ...rows[1], hostId: 1 },
    { ...rows[1], startsAt: '2027-05-31 18:00' },
    { ...rows[1], remainingSpots: null },
    { ...rows[1], id: 1 },
  ])
    expect(momenceSessions([page([rows[0], bad])], program)).toBeUndefined();
  // Every page must be present and agree on the total.
  expect(momenceSessions([page([rows[0]], 0, 2)], program)).toBeUndefined();
  expect(momenceSessions([page([rows[0]], 0, 2), page([rows[1]], 1, 2)], program)).toHaveLength(2);
  expect(momenceSessions([page([rows[0]], 0, 2), page([rows[1]], 1, 3)], program)).toBeUndefined();
});

it('follows the feed only when the provider page embeds that host, studio and camp tag', () => {
  const widget = (location: string, tags: string, host = '45747') =>
    `<iframe id="myiframe" srcdoc='&lt;div id="ribbon-schedule"&gt;&lt;/div&gt;&lt;script async type="module" host_id="${host}" teacher_ids="[]" location_ids="${location}" tag_ids="${tags}" session_type="course" src="https://momence.com/plugin/host-schedule/host-schedule.js"&gt;&lt;/script&gt;'></iframe>`;
  expect(embedsMomence(widget('[40159]', '[104986,143548]'), program)).toBe(true);
  expect(embedsMomence(widget('[40309]', '[104986]') + widget('[40159]', '[105590]'), program)).toBe(false);
  expect(embedsMomence(widget('[40159]', '[104986]', '9'), program)).toBe(false);
  expect(embedsMomence('<p>host_id="45747" location_ids="[40159]" tag_ids="[104986]"</p>', program)).toBe(false);
});

it('pages through the feed and binds the Denver listing to its studio', async () => {
  const pages = [page([rows[0]], 0, 2), page([rows[1]], 1, 2)];
  const asked: string[] = [];
  // Twenty per page: a total of 21 needs a second request.
  const big = Array.from({ length: 21 }, (_, i) => ({ ...rows[0], id: i }));
  const read = await readMomence(async (url) => {
    asked.push(url);
    const index = Number(new URL(url).searchParams.get('page'));
    return JSON.stringify(page(big.slice(index * 20, index * 20 + 20), index, 21));
  }, program);
  expect(asked).toEqual([momenceFeedUrl(program, 0), momenceFeedUrl(program, 1)]);
  expect(read).toBeUndefined(); // 21 copies of one week are duplicates
  expect(await readMomence(async () => JSON.stringify(pages[0]), program)).toBeUndefined();
  expect(await readMomence(async () => undefined, program)).toBeUndefined();
  const whole = await readMomence(async () => JSON.stringify(page(rows)), program);
  expect(whole).toMatchObject({ url: momenceFeedUrl(program, 0), hash: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(whole?.sessions).toHaveLength(2);
  expect(
    dateProgram('https://aerialcirqueoverdenver.com/aerial-camps/', 'denver', 'aerial-cirque-over-denver', 'Aerial Cirque Over Denver'),
  ).toMatchObject({ reader: 'momence', feed: program });
});

it('reads holiday and spring-break camps, checking the days, year and studio each title states', () => {
  const note = 'Location:📍 Denver Studio: 4605 Quebec St. Units B2 & B3';
  const camp = (id: number, sessionName: string, startsAt: string, endsAt: string, extra: object = {}) => ({
    id, hostId: 45747, sessionName, type: 'course', startsAt, endsAt, isCancelled: false, level: note,
    remainingSpots: { remaining: 4, total: 8 }, ...extra,
  });
  const holiday = camp(1, 'Holiday 4-Day Camp, Half-day', '2026-12-21T16:00:00.000Z', '2026-12-24T19:00:00.000Z');
  const second = camp(2, 'Holiday 4-Day Camp, Half-day', '2026-12-28T16:00:00.000Z', '2026-12-31T19:00:00.000Z', { remainingSpots: { remaining: 0, total: 8 } });
  const spring = camp(3, '2027 Spring Break Camp, Half-Day - Denver', '2027-03-29T15:00:00.000Z', '2027-04-02T18:00:00.000Z');
  expect(momenceSessions([page([holiday, second, spring])], breaks)).toEqual([
    { key: 'Holiday Camp', start: '2026-12-21', end: '2026-12-24', from: '09:00', to: '12:00', bookable: true },
    { key: 'Holiday Camp', start: '2026-12-28', end: '2026-12-31', from: '09:00', to: '12:00', bookable: false },
    { key: 'Spring Break Camp', start: '2027-03-29', end: '2027-04-02', from: '09:00', to: '12:00', bookable: true },
  ]);
  for (const bad of [
    { ...holiday, level: note.replace('Denver', 'Golden') },
    { ...holiday, level: undefined },
    { ...holiday, endsAt: '2026-12-23T19:00:00.000Z' },
    { ...holiday, sessionName: 'Holiday 4-Day Camp, Full-day' },
    { ...spring, sessionName: '2027 Spring Break Camp, Half-Day - Golden' },
    { ...spring, sessionName: '2026 Spring Break Camp, Half-Day - Denver' },
    { ...spring, endsAt: '2027-04-09T18:00:00.000Z' },
    { ...spring, sessionName: rows[0].sessionName },
    { ...second, startsAt: holiday.startsAt, endsAt: holiday.endsAt },
  ])
    expect(momenceSessions([page([holiday, bad])], breaks)).toBeUndefined();
  // A summer week is not a break camp, and the reverse.
  expect(momenceSessions([page(rows)], breaks)).toBeUndefined();
  expect(momenceFeedUrl(breaks, 0)).toContain('tagIds%5B%5D=143548&tagIds%5B%5D=105585');
});

it('binds the holiday listing to both break tags on the page that shows them together', () => {
  const widget = (tags: string) =>
    `<script async type="module" host_id="45747" location_ids="[40159]" tag_ids="${tags}" session_type="course" src="https://momence.com/plugin/host-schedule/host-schedule.js"></script>`;
  expect(embedsMomence(widget('[104986,143548,143559,105585]'), breaks)).toBe(true);
  expect(embedsMomence(widget('[104986,143548]'), breaks)).toBe(false);
  expect(embedsMomence(widget('[143548]') + widget('[105585]'), breaks)).toBe(false);
  const page = 'https://aerialcirqueoverdenver.com/aerial-dance-summer-camp/';
  expect(dateProgram(page, 'denver', 'holiday-aerial-dance-camp', 'Holiday Aerial Dance Camp')).toMatchObject({ reader: 'momence', feed: breaks });
  expect(calendarPages).toContain(page);
  expect(dateProgram(page, 'denver', 'aerial-cirque-over-denver', 'Aerial Cirque Over Denver')).toBeUndefined();
});

it('checks the holiday listing against the feed, and reads an empty calendar as nothing new', async () => {
  const websiteUrl = 'https://aerialcirqueoverdenver.com/aerial-dance-summer-camp/';
  const program = dateProgram(websiteUrl, 'denver', 'holiday-aerial-dance-camp', 'Holiday Aerial Dance Camp')!;
  const html = `<html><body><h1>Aerial camps</h1><script async type="module" host_id="45747" location_ids="[40159]" tag_ids="[104986,143548,143559,105585]" session_type="course" src="https://momence.com/plugin/host-schedule/host-schedule.js"></script></body></html>`;
  const holiday = {
    id: 1, hostId: 45747, sessionName: 'Holiday 4-Day Camp, Half-day', type: 'course', isCancelled: false,
    startsAt: '2026-12-21T16:00:00.000Z', endsAt: '2026-12-24T19:00:00.000Z', level: 'Location: Denver Studio',
    remainingSpots: { remaining: 4, total: 8 },
  };
  const check = (schedules: CampSchedule[], payload: unknown[], markup = html) =>
    checkProgram(
      {
        campId: 'holiday', websiteUrl, current: { city: 'Denver', schedules }, store: createInMemorySnapshotStore(),
        readFeed: async () => JSON.stringify(page(payload)),
        fetchOptions: {
          robotsCache: new Map(), politenessState: new Map(), sleep: async () => {},
          fetch: async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *')
            : new Response(markup, { status: 200, headers: { 'Content-Type': 'text/html' } }),
        },
      },
      program,
      new Map(),
    );
  const saved = (startDate: string): CampSchedule => ({
    id: 's', label: 'Holiday Camp', startDate, endDate: startDate, startTime: '09:00', endTime: '12:00', earlyDropOff: null, latePickup: null,
  });
  const added = await check([], [holiday]);
  expect(added).toMatchObject({ ok: true, error: null, providerCalls: 0, proposedChanges: {} });
  expect(added.calendarSessions).toEqual([{ key: 'Holiday Camp', start: '2026-12-21', end: '2026-12-24', from: '09:00', to: '12:00', bookable: true }]);
  expect(added.calendarSource?.url).toContain('tagIds%5B%5D=143548');
  // Between seasons: nothing on the calendar and nothing ahead on the listing.
  const idle = await check([saved('2026-03-01')], []);
  expect(idle).toMatchObject({ ok: true, error: null, calendarSessions: [] });
  expect(idle.operatorWarnings?.[0]).toContain('lists no sessions now');
  // The calendar dropped a camp the listing still shows ahead. Staff decide.
  const dropped = await check([saved('2099-03-01')], []);
  expect(dropped).toMatchObject({ ok: false, error: 'traverse-recrawl:program-mismatch: sessions 0/0/1/0' });
  expect(dropped.calendarSessions).toBeUndefined();
  // The page no longer embeds both break tags: the feed is not read at all.
  const moved = await check([], [holiday], html.replace('143548,', ''));
  expect(moved.ok).toBe(false);
  expect(moved.calendarSessions).toBeUndefined();
});
