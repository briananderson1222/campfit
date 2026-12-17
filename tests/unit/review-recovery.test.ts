import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  buildSnapshotSourceRef,
  createInMemorySnapshotStore,
  type Snapshot,
} from '@kontourai/traverse/fetch';
import { comparisonTarget, reviewComparison } from '@/lib/admin/review-comparison';
import { reviewEvidence } from '@/lib/admin/review-evidence';
import { compareHolidayCalendar, holidaySessions } from '@/lib/ingestion/holiday-calendar';
import { dateProgram } from '@/lib/ingestion/date-programs';

const url = 'https://example.org/camps';
const review = {
  id: 'one',
  campId: 'camp',
  sourceUrl: url,
  createdAt: '2026-10-01T00:00:00Z',
  appliedFields: ['name'],
  proposedChanges: {
    description: { old: null, new: 'Summer', excerpt: 'Summer program', locator: 'chars:999-1013' },
    schedules: { old: [], new: [{}, {}], excerpt: 'Summer program' },
    registrationStatus: { old: 'UNKNOWN', new: 'OPEN', excerpt: 'Register now' },
    name: { old: 'a', new: 'b', excerpt: 'Never found' },
  },
};
const body = '<main><p>Summer program</p><p>Register now</p><p>Register now</p></main>';
const now = Date.parse('2026-12-15T12:00:00Z');
const target = comparisonTarget(review, url)!;
const snapshot: Snapshot = {
  sourceId: target.id,
  url,
  body,
  contentType: 'html',
  status: 200,
  fetchedAt: new Date(now).toISOString(),
  bodyHash: createHash('sha256').update(body).digest('hex'),
};

it('separates new page comparisons from unavailable historical proof and ignores applied fields', async () => {
  const store = createInMemorySnapshotStore();
  await store.put(snapshot);
  expect(await reviewComparison(review, url, store, now)).toMatchObject({
    found: ['description'],
    missing: ['registrationStatus'],
    unquoted: ['schedules'],
  });
  expect(await reviewComparison(review, url, store, now + 7 * 86400000)).toBeUndefined();
  expect(await reviewComparison({ ...review, providerId: 'another' }, url, store, now)).toBeUndefined();
  expect(await reviewComparison(review, url + '/other', store, now)).toBeUndefined();
  expect(comparisonTarget(review, url + '?token=foo')).toBeUndefined();
  expect(comparisonTarget(review, url + '/checkout')).toBeUndefined();
  const old = {
    snapshotBodyHash: snapshot.bodyHash,
    rawExtraction: {},
    snapshotRef: buildSnapshotSourceRef({ ...snapshot, fetchedAt: review.createdAt }),
  };
  expect(await reviewEvidence(old, store)).toBe('unavailable');
  expect(await reviewEvidence({ ...old, snapshotBodyHash: '0'.repeat(64) }, store)).toBe('mismatch');
  expect(await reviewEvidence({ ...old, snapshotRef: null }, store)).toBe('missingRef');
  const fresh = { ...old, snapshotRef: buildSnapshotSourceRef(snapshot) };
  expect(await reviewEvidence(fresh, store)).toBe('intact');
  expect(await reviewEvidence({ ...fresh, rawExtraction: { preparedArtifact: {} } }, store)).toBe(
    'unreadable',
  );
});

it('refuses incomplete responses, foreign redirects and older captures', async () => {
  for (const change of [
    { status: 206 },
    { url: 'https://elsewhere.example.org/camps', redirects: [url] },
    { fetchedAt: review.createdAt },
  ]) {
    const store = createInMemorySnapshotStore();
    await store.put({ ...snapshot, ...change });
    expect(await reviewComparison(review, url, store, now)).toBeUndefined();
  }
});

it('isolates Central Park breaks and checks the complete feed including separate morning and afternoon slots', () => {
  const date = '2027-01-04';
  const book = 'https://www.hisawyer.com/shredder-stapleton/schedules/activity-set/123';
  const slot = { date, am: false, pm: true, amUrl: book, pmUrl: book };
  const data = {
    feed: true,
    am: { start: '9:00am', end: '12:00pm' },
    pm: { start: '1:00pm', end: '4:00pm' },
    full: null,
    datedBreaks: [],
    days: [slot, { ...slot, date: '2027-01-18', am: true }],
    breaks: [
      { name: 'Winter Break', days: [{ date }] },
      { name: 'MLK Day', days: [{ date: '2027-01-18' }] },
    ],
  };
  const html =
    '<script>var HOLIDAY_CAMP_CITIES = {"denver":"Central Park"} ;\nvar HOLIDAY_CAMP_DAYS = ' +
    JSON.stringify({ denver: data, bend: { ...data, days: [] } }) +
    ' ;</script>';
  const saved = {
    id: 'id',
    label: 'Winter Break · Afternoon',
    startDate: date,
    endDate: date,
    startTime: '13:00',
    endTime: '16:00',
    earlyDropOff: null,
    latePickup: null,
  };
  const check = (page: string) => compareHolidayCalendar(page, true, [saved]);
  // Every half day on a camp day is a session. The feed says which can be booked.
  const morning = { ...saved, id: 'am', label: 'Winter Break · Morning', startTime: '09:00', endTime: '12:00' };
  expect(check(html)).toMatchObject({ matched: 1, added: 1, missing: 0, changed: 0, exact: false });
  expect(compareHolidayCalendar(html, true, [saved, morning])?.exact).toBe(true);
  const half = (key: string, bookable: boolean, from = '13:00', to = '16:00') => ({
    key,
    start: date,
    end: date,
    from,
    to,
    bookable,
  });
  expect(holidaySessions(html, true, [saved])?.sessions).toEqual([
    half('Winter Break · Morning', false, '09:00', '12:00'),
    half('Winter Break · Afternoon', true),
  ]);
  expect(holidaySessions(html.replace('"am":false', '"am":true'), true, [saved])?.sessions[0].bookable).toBe(true);
  // A winter session on the other listing means the two were merged: compare every break.
  expect(compareHolidayCalendar(html, false, [saved])).toMatchObject({ matched: 1, added: 3, missing: 0, exact: false });
  expect(compareHolidayCalendar(html, false, [{ ...saved, label: 'Spring Break · Afternoon' }])).toMatchObject({
    added: 2,
    missing: 1,
    exact: false,
  });
  expect(compareHolidayCalendar(html, true, [{ ...saved, startTime: '09:00' }])).toMatchObject({
    changed: 1,
    exact: false,
  });
  // Winter break starts in December. A day before January is part of the
  // same listing, and last season's sessions are not.
  const december = { ...slot, date: '2026-12-28' };
  const season = html
    .replace('"days":[', '"days":[' + JSON.stringify(december) + ',')
    .replace('"days":[{"date":"2027-01-04"}', '"days":[{"date":"2026-12-28"},{"date":"2027-01-04"}');
  expect(check(season)).toMatchObject({ matched: 1, added: 3, exact: false });
  const both = [
    saved,
    { ...saved, id: 'dec', startDate: december.date, endDate: december.date },
    { ...saved, id: 'old', startDate: '2026-01-05', endDate: '2026-01-05' },
  ];
  expect(compareHolidayCalendar(season, true, both)).toMatchObject({ matched: 2, added: 2, missing: 0 });
  // After the two listings are merged, one listing holds every break.
  const mlk = { ...saved, id: 'mlk', startDate: '2027-01-18', endDate: '2027-01-18' };
  const all = [...both, { ...mlk, label: 'MLK Day · Afternoon' }, { ...mlk, id: 'am', label: 'MLK Day · Morning', startTime: '09:00', endTime: '12:00' }];
  expect(compareHolidayCalendar(season, false, all)).toMatchObject({ matched: 4, added: 2, missing: 0 });
  for (const bad of [
    html + html,
    html + 'Canceled',
    html.replace('Central Park', 'Other'),
    html.replace('1:00pm', '2:00pm'),
    html.replace('2027-01-18', '2027-01-19'),
    html.replace('"am":false', '"am":true,"am":false'),
    html.replace('shredder-stapleton', 'other'),
  ])
    expect(check(bad)).toBeUndefined();
  const program = (name: string) =>
    dateProgram('https://www.shredderski.com/holiday-camps', 'denver', 'shredder', name);
  expect(program('Shredder Denver • Winter Break')?.reader).toBe('holiday');
  expect(program('Shredder Denver • School Days Off')).toBeUndefined();
  expect(
    dateProgram('https://www.shredderski.com/holiday-camps', 'denver', 'shredder-indoor-skiing', 'Shredder Denver • School Break Camps'),
  ).toMatchObject({ reader: 'holiday', winter: false });
});
