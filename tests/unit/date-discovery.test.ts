import { expect, it } from 'vitest';
import {
  agreedDates,
  dateLinks,
  readDatePage,
  discoveryRoot,
  bookingPage,
} from '@/lib/ingestion/date-discovery';

const root = 'https://river.example/camps',
  booking = 'https://www.hisawyer.com/river/calendar';
const subject = { name: 'River', address: '1 Main', city: 'Denver' };
const now = new Date('2026-12-16T00:00:00Z');
const event = {
  '@type': 'Event',
  eventStatus: 'https://schema.org/EventScheduled',
  name: 'River',
  startDate: '2027-06-01',
  endDate: '2027-06-05',
  location: { address: { streetAddress: '1 Main', addressLocality: 'Denver', addressRegion: 'CO' } },
};
const parse = (changes: object = {}) =>
  readDatePage(
    '<script type="application/ld+json">' +
      JSON.stringify({ '@graph': [{ ...event, ...changes }] }) +
      '</script>',
    subject,
    now,
  );
const pages = [root, booking].map((url, i) => ({
  url,
  ref: 'ref' + i,
  at: now.toISOString(),
  hash: String(i).repeat(64),
  ...parse(),
}));
it('follows a bounded public calendar and booking set without checkout, account or arbitrary query links', () => {
  const ultra =
    'https://www.ultracamp.com/info/upcomingSessions.aspx?idCamp=1338&campCode=CSC&lnkSubCategory2=Cherry+Creek-+Advanced+420+Camp';
  const html = `<a href="/schedule">Dates</a><a href="/schedule#again">Calendar</a>
    <a href="https://untrusted.example/calendar">Schedule</a>
    <a href="/account/sessions">Calendar</a><a href="/checkout">Book</a>
    <a href="/schedule?secret=1">Schedule</a><iframe src="${booking}"></iframe>
    <iframe src="${ultra}"></iframe><iframe src="${ultra}&token=bad"></iframe>`;
  expect(dateLinks(html, root, booking)).toEqual([booking, ultra, 'https://river.example/schedule']);
  expect(bookingPage(ultra + '&token=bad')).toBe(false);
  expect(discoveryRoot(root + '?usp=sharing')).toBe(root);
  expect(discoveryRoot(root + '?token=bad')).toBeNull();
});
it('does not turn a season announcement or holiday widget into a session', () => {
  expect(
    readDatePage('June 2–August 13, 2027<script>HOLIDAY_CAMP_DAYS=["2027-01-19"]</script>', subject, now),
  ).toMatchObject({ dates: [], hints: ['June 2–August 13, 2027', '2027-01-19'] });
});
it('requires exact, current, distinct provider and approved booking captures', () => {
  const agree = (items: Parameters<typeof agreedDates>[2]) => agreedDates(root, booking, items, +now);
  expect(agree(pages)).toEqual(['2027-06-01/2027-06-05']);
  expect(agreedDates(root, null, pages, +now)).toEqual([]);
  for (const change of [
    { url: root + '/schedule' },
    { hash: pages[0].hash },
    { at: '2025-01-01' },
    { error: 'denied' },
    { final: root },
    { dates: ['2027-06-02/2027-06-05'] },
  ]) {
    expect(agree([pages[0], { ...pages[1], ...change }])).toEqual([]);
  }
  for (const change of [
    { name: 'Different' },
    { location: null },
    { eventStatus: 'https://schema.org/EventCancelled' },
    { startDate: '2026-06-01' },
    { startDate: '2027-06-31' },
    { endDate: '2027-08-01' },
    { previousStartDate: '2027-05-30' },
  ]) {
    expect(parse(change).conflict).toBe(true);
  }
});
