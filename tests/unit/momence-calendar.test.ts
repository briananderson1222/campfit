import { expect, it } from 'vitest';
import { embedsMomence, momenceFeedUrl, momenceSessions, readMomence } from '@/lib/ingestion/momence-calendar';
import { dateProgram } from '@/lib/ingestion/date-programs';

const program = { host: 45747, location: 40159, tag: 104986, site: 'DENVER' };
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
