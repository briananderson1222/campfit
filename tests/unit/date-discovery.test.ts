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
it('keeps browser results for review even when their dates match the booking page', () => {
  expect(agreedDates(root, booking, [{ ...pages[0], rendered: true }, pages[1]], +now)).toEqual([]);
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

it('skips gift cards, general operations and duplicate page aliases before ranking', async () => {
  const { scheduleDocuments } = await import('@/lib/ingestion/schedule-documents');
  const gift = 'https://www.hisawyer.com/kids/schedules/gift_cards';
  const html = `<iframe src="${gift}"></iframe><a href="/trash-schedules">Trash schedules</a>
    <a href="/salary-schedules-policies">Salary schedules</a>
    <a href="/schedule-a-tour">Schedule a tour</a>
    <a href="/products/maker-camp-book">Buy our camp book</a>
    <a href="/camps/">Summer camps</a><a href="/registration">Register</a>
    <a href="/summer-camp-dates">2027 camp dates</a>`;
  expect(dateLinks(html, root, null)).toEqual([
    'https://river.example/summer-camp-dates',
    'https://river.example/registration',
  ]);
  expect(bookingPage(gift)).toBe(false);
  expect(scheduleDocuments(html, root)).not.toContain(gift);
});
it('keeps incidental events and season boundaries out of the session queue even on earlier captures', async () => {
  const { dateLeads, sessionHints } = await import('@/lib/ingestion/date-links');
  const older = {
    url: root,
    hints: ['June 29, 2027', 'June 2–August 13, 2027', 'June 31–July 2, 2027', '2027-06-01'],
  };
  expect(dateLeads([older], 2027)).toEqual([]);
  const page = {
    url: root,
    ...readDatePage(
      '<p>Summer · June 28–July 2, 2027</p><script>HOLIDAY_CAMP_DAYS=["2027-01-18"]</script>',
      subject,
      now,
    ),
  };
  expect(sessionHints(page, 2027)).toEqual(['June 28–July 2, 2027', '2027-01-18']);
  expect(dateLeads([page], 2028)).toEqual([]);
  expect(
    agreedDates(
      root,
      booking,
      [...pages, { ...pages[0], url: root + '/dates', dates: [], hints: ['June 29, 2027'] }],
      +now,
    ),
  ).toEqual([]);
});

it('retains public session lists and registration calendars without a camp keyword', () => {
  const html =
    '<a href="/session-list">Sessions</a><a href="/registration-and-scheduling/">Register</a><a href="/en/registration-dates">Dates</a>';
  expect(dateLinks(html, root, null)).toEqual([
    'https://river.example/session-list',
    'https://river.example/registration-and-scheduling/',
    'https://river.example/en/registration-dates',
  ]);
});

it('distinguishes temporary errors from missing or restricted public pages', async () => {
  const { dateReadError } = await import('@/lib/ingestion/date-discovery');
  expect(dateReadError('http-error', 404)).toBe('missing');
  expect(dateReadError('http-error', 403)).toBe('restricted');
  expect(dateReadError('http-error', 503)).toBe('temporary');
  expect(dateReadError('http-error', 429)).toBe('rate-limit');
  expect(dateReadError('robots-denied')).toBe('robots-denied');
  expect(dateReadError(undefined, 202)).toBe('temporary');
  expect(dateReadError('http-error', 202)).toBe('temporary');
  for (const status of [204, 205, 206]) {
    expect(dateReadError('http-error', status)).toBe('unreadable');
    expect(dateReadError(undefined, status)).toBe('unreadable');
  }
  expect(dateReadError(undefined, 200)).toBe('unreadable');
});

it('does not spend city camp checks on elections, bicycle registration or school operations', () => {
  const links = [
    '/register-to-vote',
    '/register-your-bike',
    '/preschool/calendar/',
    '/recreation-holiday-schedule',
    '/athletics-calendar',
    '/summer-camp-dates',
  ];
  expect(
    dateLinks(links.map((href) => `<a href="${href}">Calendar and registration</a>`).join(''), root, null),
  ).toEqual(['https://river.example/summer-camp-dates']);
});

it('uses only a matching stored provider for a domain move and never treats a replacement as approval', async () => {
  const { movedPage } = await import('@/lib/ingestion/date-recovery');
  const page = 'https://city.example/activities/camps';
  expect(movedPage(root, page)).toEqual({ host: 'city.example' });
  expect(movedPage(root, page, 'https://city.example/')).toMatchObject({ candidate: page });
  expect(movedPage(root, page, 'https://city.example.evil.test/')).not.toHaveProperty('candidate', page);
  for (const target of [
    'http://city.example/camps',
    page + '?user=sam',
    page + '/account',
    page + '/payments',
    'https://127.0.0.1/',
    'https://city.example/robots.txt',
  ]) {
    expect(movedPage(root, target, 'https://city.example/')).toBeUndefined();
  }
  expect(agreedDates(root, booking, [pages[0], { ...pages[1], replacement: 'sitemap' }], +now)).toEqual([]);
});

it('bounds sitemap recovery to same-origin public program pages and a single page index', async () => {
  const { sitemapTargets } = await import('@/lib/ingestion/date-recovery');
  const map = (paths: string[], index = false) => {
    const [list, tag] = index ? ['sitemapindex', 'sitemap'] : ['urlset', 'url'];
    return `<${list}>${paths.map((path) => `<${tag}><loc>${new URL(path, root).href}</loc></${tag}>`).join('')}</${list}>`;
  };
  expect(
    sitemapTargets(map(['/page-sitemap.xml', '/page-sitemap2.xml', '/events.xml'], true), root, 2),
  ).toEqual(['https://river.example/page-sitemap.xml']);
  const links = map([
    '/camps/',
    '/photos',
    '/summer-payments',
    '/summer?user=1',
    '/account/summer',
    'https://bad.example/camps',
    '/school-programs/way-back-weeks/',
    '/summer-camp-dates',
  ]);
  expect(sitemapTargets(links, root, 2)).toEqual([
    'https://river.example/summer-camp-dates',
    'https://river.example/school-programs/way-back-weeks/',
  ]);
  expect(sitemapTargets(links, root, 1)).toHaveLength(1);
  expect(sitemapTargets('<!DOCTYPE x>' + links, root, 2)).toEqual([]);
});

it('keeps a year-heading schedule for review and flags contradictory numbered weeks', () => {
  const raw =
    'Each camp runs Monday through Friday. 2027 Summer Camp Dates Week 1 - June 7-12 Week 2 - June 14-19 Week 3 - June 21-26 Week 4 - June 22-26. Other copy. Week 5 - July 1-5';
  const parsed = readDatePage(raw, subject, now);
  expect(parsed.hints).toHaveLength(4);
  expect(parsed).toMatchObject({
    dates: [],
    conflict: true,
    warnings: ['Dates disagree with Monday–Friday hours', 'Overlapping weeks'],
  });
  expect(readDatePage(raw.replace('2027', '2026'), subject, now).hints).toEqual([]);
  expect(readDatePage('2027 Summer Camp Dates Week 1 - July 5-10, 2026', subject, now).hints).toEqual([]);
});

it('shows an explicit pending-season notice without treating it as evidence for a session', () => {
  for (const notice of [
    '2027 summer camp details coming soon!',
    'Summer Camp 2027Dates will be announced soon!',
    'DatesTBD — two weeks in July 2027 (est.)',
    '2027 Registration and themes coming soon!',
  ]) {
    const page = readDatePage(notice,subject,now);
    expect(page.announcementYear).toBe(2027);
    expect(page.dates).toEqual([]);
    expect(agreedDates(root,booking,[{...pages[0],announcementYear:page.announcementYear},pages[1]],+now)).toEqual([]);
  }
  for (const text of ['2026 dates coming soon', 'Summer 2027. Merch coming soon', '<script>2027 dates coming soon</script>'])
    expect(readDatePage(text,subject,now).announcementYear).toBeUndefined();
});
