import { expect, it } from 'vitest';
import { compareCatalog } from '@/lib/ingestion/catalog-schedules';
import { compareRegistration } from '@/lib/ingestion/registration-tables';
import { compareEvidenceDigest, linkedCalendar, scheduleDigest } from '@/lib/ingestion/schedule-evidence';
import { scheduleEvidence } from '@/lib/ingestion/schedule-evidence-2027';
import { dateProgram } from '@/lib/ingestion/date-programs';
import { prepareAndChunk } from '@kontourai/traverse';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { changedRoute } from '@/lib/ingestion/schedule-route';
import { checkProgram, compareProgramDates } from '@/lib/ingestion/program-date-check';

const session: import('@/lib/types').CampSchedule = {
  id: 'one',
  label: 'Gymnastics Camp',
  startDate: '2027-06-07',
  endDate: '2027-06-11',
  startTime: '8:30 AM',
  endTime: '3:30 PM',
  earlyDropOff: null,
  latePickup: null,
};
it('separates the venue, school break and summer and refuses new or changed sessions', () => {
  const page = `<p>2027 Summer Camps</p><p>8:30 AM – 3:30 PM (Monday – Friday)</p>
 <div class="summercampgrid"><b>Broadway Location (Week Of)</b><p class="w-dyn-item">Jun 07, 2027 : Gymnastics Camp</p></div>
 <div class="summercampgrid"><b>Highlands Location (Week Of)</b><p class="w-dyn-item">Jun 07, 2027 : Other Camp</p></div>
 <p>School's Out 2025-2026</p><p>Ages: 5–12 Time: 8:30 AM – 3:30 PM</p>
 <div class="schedule"><b>Schedule (All Locations)</b><p class="w-dyn-item">Monday, January 4, 2027</p></div>`;
  const compare = (html: string, rows = [session]) =>
    compareCatalog(html, 'tada', 'Broadway', false, rows)?.exact;
  expect(compare(page)).toBe(true);
  expect(compare(page, [session, session])).toBe(false);
  expect(compare(page, [{ ...session, endTime: null }])).toBe(false);
  for (const bad of [
    page.replace('Broadway', 'Highlands'),
    page.replace('Jun 07', 'Jun 08'),
    page.replace('Jun 07', 'Jun 32'),
    page + 'Cancelled',
    page.replace('</p></div>', '</p><p class="w-dyn-item">Jun 14, 2027 : New Camp</p></div>'),
  ])
    expect(compare(bad)).not.toBe(true);
  const school = (html: string) =>
    compareCatalog(html, 'tada', 'Broadway', true, [
      { ...session, label: 'School’s Out Camp', startDate: '2027-01-04', endDate: '2027-01-04' },
    ]);
  expect(school(page)?.exact).toBe(true);
  expect(school(page.replace('Monday,', 'Tuesday,'))).toBeUndefined();
});
it('requires both cabins, a matching grade range, location and session code', () => {
  const row = (which: string) =>
    `<tr><td>Camp Blue Sky 1-WEEK 1st-2nd ${which} Cabin #CBS060627-1WOC</td><td>CO - Camp Blue Sky</td><td>1st - 2nd</td><td>06/06/27 - 06/11/27</td><td>Register Now</td></tr>`;
  const page =
    '<p>2027/2028 School Year</p><table><tr><th>Camps Location Grades Dates Registration Link</th></tr>' +
    row('Female') +
    row('Male') +
    '</table>';
  const compare = (html: string) =>
    compareRegistration(
      html,
      'Camp Blue Sky',
      [{ ...session, label: '1 Week · CBS060627-1WOC', startDate: '2027-06-06' }],
      '1st-2nd',
    )?.exact;
  expect(compare(page)).toBe(true);
  for (const bad of [
    page.replace(row('Male'), ''),
    page.replace('Female', 'Male'),
    page.replace('06/11', '06/12'),
    page.replace('1st -', '3rd -'),
    page.replace('CO -', 'WY -'),
    page.replace('CBS060627', 'CBS060727'),
  ])
    expect(compare(bad)).not.toBe(true);
});
it('rejects changes in schedule layout, text, visibility and the full list of dated titles', () => {
  const html = '<table><tr><td colspan="2">Monday 2027</td></tr></table>';
  const digest = scheduleDigest(html);
  expect(digest).toBeTruthy();
  expect(scheduleDigest(html + '<script>random()</script>')).toBe(digest);
  for (const bad of [
    html.replace('2"', '3"'),
    html.replace('Monday', 'Tuesday'),
    html.replace('td ', 'td hidden '),
  ])
    expect(scheduleDigest(bad)).not.toBe(digest);
  for (const [slug, { digest, sessions }] of Object.entries(scheduleEvidence)) {
    const rows = sessions.map(([label, a, b]) => ({
      ...session,
      label,
      startDate: '2027-' + a,
      endDate: '2027-' + b,
    }));
    expect(compareEvidenceDigest(digest, slug, rows)).toBe(rows.length);
    expect(compareEvidenceDigest(digest, slug, rows.slice(1))).toBeUndefined();
    expect(compareEvidenceDigest(digest + '0', slug, rows)).toBeUndefined();
  }
  const page = '<a href="/summer.pdf">2027 plan</a>';
  const link = (html: string) =>
    linkedCalendar(html, 'https://example.org', 'https://example.org/summer.pdf', '2027 plan');
  expect(link(page)).toBeTruthy();
  expect(link(page + page)).toBeUndefined();
  expect(link(page.replace('/summer', '/winter'))).toBeUndefined();
});
it('binds an animation camp to its card, exact Denver program and hours', () => {
  const url = 'https://www.milehighanimation.com/denverartsummercamp';
  const program = dateProgram(url, 'denver', 'mile-high-animation', 'Mile High Animation')!;
  const html = `<title>Denver Art Summer Camps | Mile High Animation</title>Browse All Camps Below!
 <ul><li data-hook="Grid-item"><section data-hook="service-card-default-card">
 <h2 data-hook="service-info-title-text">Anime Camp</h2><p data-hook="tag-line-text">Ages 9 - 17 | M-F | 9:00am-3:30pm | Room 408</p>
 <div data-hook="details-root">Starts Jun 7, 2027</div></section></li></ul>`;
  const camp = {
    city: 'Denver',
    schedules: [{ ...session, startTime: '9:00 AM', label: 'Anime Camp · Ages 9–17' }],
  };
  expect(compareProgramDates('', program, camp, html)).toBe(1);
  for (const bad of [
    html + 'Load more',
    html.replace('9:00', '8:30'),
    html.replace('Jun 7', 'Jun 8'),
    html.replace('</ul>', '<li>unreadable</li></ul>'),
  ])
    expect(compareProgramDates('', program, camp, bad)).toBeUndefined();
  expect(compareProgramDates('', program, { ...camp, city: 'Other' }, html)).toBeUndefined();
});

it('reports missing half days without exposing the source text', async () => {
  const { scheduleIssue } = await import('@/lib/admin/program-match-issue');
  const tuition = ['Full Day', 'Morning', 'Afternoon']
    .map((k) => '$230 Tuition - ' + k + ' Camp (06/07/2027-06/11/2027)')
    .join(' ');
  const page =
    '<h2>Summer 2027 Chess Camp Registration</h2><table><tr><td>Week 1: TKS Elementary Summer Chess Camp at Wulf</td><td>Wulf Recreation Center, Evergreen</td><td>Jun 07, 2027 - Jun 11, 2027</td><td>' +
    tuition +
    '</td><td>Enroll</td></tr></table>';
  const result = compareRegistration(page, 'Wulf Recreation Center', [{ ...session, label: 'Full day' }]);
  expect(result).toMatchObject({ exact: false, matched: 1, added: 2 });
  const log = 'traverse-recrawl:program-mismatch: sessions 1/2/0/0';
  expect(scheduleIssue(log)?.detail).toContain('2 provider only');
  expect(scheduleIssue(log + ' private')).toBeUndefined();
});

it('cross-checks the Lavner grid against the row, column and booking metadata', () => {
  const labels = [
    'June 7-11',
    'June 14-18',
    'June 21-25',
    'June 28-July 2',
    'July 5-9',
    'July 12-16',
    'July 19-23',
    'July 26-30',
    'Aug 2-6',
    'Aug 9-13',
  ];
  const columns = labels.map((label, i) => `<div data-index="${i + 1}" data-date="${label}"></div>`).join('');
  const booking =
    '<div class="camp-info" data-session-id="id" data-camp-date="June 7-11" data-camp-price="$799"><span class="camp-price">$799</span></div>';
  const cells = labels
    .map((label, i) => `<div data-index="${i + 1}" data-date="${i ? '' : label}">${i ? '' : booking}</div>`)
    .join('');
  const html = `<title>2027 Denver STEM Summer Camps</title><p>Auraria Higher Education Center in Denver June 7th to August 13th, 2027 Regular camp hours are from 9:00am to 3:00pm</p>
 <div class="camp-table">
 <div class="camp-headers"><i></i><i></i>${labels.map((label) => '<span>' + label + '</span>').join('')}</div>
 <div class="camp-row row-header"><i></i><i></i>${columns}</div>
 <div class="camp-row" data-index="1" data-age="7-10" data-date="June 7-11"><div class="first-col-text"><span class="camp-title">Robotics</span></div><span class="camp-age">Ages 7-10</span>${cells}</div></div>`;
  const check = (page: string) =>
    compareCatalog(page, 'lavner', '', false, [
      { ...session, label: 'Robotics · Ages 7–10 · $799', startTime: '9:00 AM', endTime: '3:00 PM' },
    ])?.exact;
  expect(check(html)).toBe(true);
  for (const change of [
    html.replace('June 7-11', 'June 8-11'),
    html.replace('data-camp-date="June 7', 'data-camp-date="June 9'),
    html.replace('$799', '$800'),
    html.replace('Auraria', 'Other'),
    html.replace(booking, ''),
  ])
    expect(check(change)).not.toBe(true);
});

it('requires the complete Art Garage season, including its shortened holiday week and age groups', () => {
  const rows: import('@/lib/types').CampSchedule[] = [];
  const items = [];
  for (let i = 0; i < 11; i++) {
    const day = (offset: number) => new Date(Date.UTC(2027, 5, 7 + i * 7 + offset));
    const start = day(i === 4 ? 1 : 0),
      end = day(4);
    const display = (date: Date) =>
      date.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' });
    let content = '';
    for (let j = 0; j < 6; j++) {
      rows.push({
        ...session,
        label: 'Art ' + j + ' · ages 3–5',
        startDate: start.toISOString().slice(0, 10),
        endDate: end.toISOString().slice(0, 10),
        startTime: '9:00 AM',
        endTime: '12:00 PM',
      });
      content += '<p>Art ' + j + ', 3-5yo, AM: Intro</p>';
    }
    items.push(
      `<div class="accordion-item"><b class="accordion-item__title">Week ${i + 1}, ${display(start)} - ${display(end)}</b><div class="accordion-item__description">${content}</div></div>`,
    );
  }
  const page =
    '<title>The Art Garage</title><p>Registration opens Tuesday January 12 at 9:00 AM Cancel by May 1, 2027 Cancel by May 15, 2027 11 weeks of summer camp AM Half Day: 9am to 12pm PM Half Day: 1pm to 4pm</p><div class="accordion-items-container">' +
    items.join('') +
    '</div>';
  const check = (html: string) => compareCatalog(html, 'garage', '', false, rows)?.exact;
  expect(check(page)).toBe(true);
  for (const bad of [
    page.replace('July 6', 'July 5'),
    page.replace('2027', '2026'),
    page.replace('3-5yo', '4-5yo'),
    page.replace(items[2], ''),
  ])
    expect(check(bad)).not.toBe(true);
});

it('requires every reviewed hop, including intermediate paths, and rejects unreviewed moves', async () => {
  const { matchesScheduleRoute } = await import('@/lib/ingestion/schedule-route');
  const start = 'https://tadagymnastics.com/camps/';
  const via = 'https://tadagymnastics.com/camps';
  const url = 'https://www.tadagymnastics.com/camps';
  const redirects = [start, via];
  expect(matchesScheduleRoute(start, { url, redirects })).toBe(true);
  for (const snapshot of [
    { url: start },
    { url },
    { url, redirects: [start] },
    { url, redirects: [via, start] },
    { url, redirects: [start, 'https://other.test/', via] },
    { url: url + '?other=1', redirects },
  ])
    expect(matchesScheduleRoute(start, snapshot)).toBe(false);
  const pdf = 'https://example.test/calendar.pdf';
  expect(matchesScheduleRoute(pdf, { url: pdf })).toBe(true);
  expect(matchesScheduleRoute(pdf, { url: pdf, redirects: [pdf] })).toBe(false);
});

it('binds a date check to the actual provider destination and holds a second move even with identical dates', async () => {
  const websiteUrl = 'https://tadagymnastics.com/camps/';
  const via = 'https://tadagymnastics.com/camps';
  const finalUrl = 'https://www.tadagymnastics.com/camps';
  const campId = 'tada-gymnastics-broadway';
  const program = dateProgram(websiteUrl, 'denver', campId, '  Ta Da  Gymnastics • Broadway ')!;
  const html = `<p>2027 Summer Camps</p><p>8:30 AM – 3:30 PM (Monday – Friday)</p>
    <div class="summercampgrid"><b>Broadway Location (Week Of)</b>
      <p class="w-dyn-item">Jun 07, 2027 : Gymnastics Camp</p>
    </div>`;
  for (const destination of [finalUrl, finalUrl + '/other']) {
    const store = createInMemorySnapshotStore();
    const result = await checkProgram(
      {
        campId,
        websiteUrl,
        store,
        current: { city: 'Englewood', schedules: [session] },
        fetchOptions: {
          robotsCache: new Map(),
          politenessState: new Map(),
          sleep: async () => {},
          fetch: async (url) => {
            if (url.endsWith('/robots.txt')) return new Response('User-agent: *');
            if (url === websiteUrl) return Response.redirect(via, 301);
            if (url === via) return Response.redirect(destination, 302);
            if (url !== destination) throw new Error('Unexpected request');
            return new Response(html, { headers: { 'Content-Type': 'text/html' } });
          },
        },
      },
      program,
      new Map(),
    );
    expect(result).toMatchObject({ providerCalls: 0, proposedChanges: {} });
    if (destination === finalUrl) {
      expect(result).toMatchObject({ ok: true, rawExtraction: { dates: 1 } });
      expect(await store.list(campId)).toMatchObject([{ url: finalUrl, redirects: [websiteUrl, via] }]);
    } else {
      expect(result).toMatchObject({ ok: false, error: changedRoute });
      expect(await store.list(campId)).toEqual([]);
    }
  }
});

it('binds a linked camper calendar to the season heading and exact page in the main content', () => {
  const root = 'https://www.blufflake.org/camp-1';
  const program = dateProgram(root, 'denver', 'bluff-lake-camp', 'Bluff Lake Camp');
  if (program?.reader !== 'calendar' || program.format !== 'html') throw new Error('Missing calendar');
  const link = '<a href="/camp/dates-themes">Dates and Themes</a>';
  const page = `<main>${program.seasonHeading}${link}</main>`;
  const check = (html: string) =>
    linkedCalendar(html, root, program.documentUrl, program.label, program.seasonHeading);
  expect(check(page)).toBe(program.documentUrl);
  for (const other of [
    page.replace('2027', '2026') + '<footer>2027</footer>',
    page.replace('dates-themes', 'junior-counselors'),
    page.replace(link, '') + link,
    page + 'Postponed',
    page + page,
  ])
    expect(check(other)).toBeUndefined();
});

it('keeps the Fort Collins day camps and spring week distinct on the shared page', () => {
  const url = 'https://fcmod.org/museum-camps/';
  const name = 'Craft and Create · Fort Collins Museum of Discovery';
  const program = dateProgram(url, 'northern-colorado', 'fcmod-craft-and-create', name);
  expect(program).toMatchObject({ city: 'Fort Collins', reader: 'static' });
  expect(dateProgram(url, 'denver', 'fcmod-craft-and-create', name)).toBeUndefined();
  expect(dateProgram(url, 'northern-colorado', 'fcmod-museum-explorers', name)).toBeUndefined();
});

it('keeps break days separate from undated summer listings and other workshops', () => {
  const horses = 'https://www.denverequestrians.com/horse-camps';
  const zoo = 'https://denverzoo.org/safari-camps/';
  expect(dateProgram(horses, 'denver', 'denver-equestrians', 'Denver Equestrians')).toBeUndefined();
  expect(dateProgram(zoo, 'denver', 'denver-zoo', 'Denver Zoo')).toBeUndefined();
  const slug = 'mile-high-animation-animation-workshop';
  const { digest } = scheduleEvidence[slug];
  const days = ['2027-01-04', '2027-02-26'].map((day) => ({
    ...session,
    label: 'Animation Workshop!',
    startDate: day,
    endDate: day,
  }));
  expect(compareEvidenceDigest(digest, slug, days)).toBe(2);
  expect(
    compareEvidenceDigest(digest, slug, [
      ...days,
      { ...session, label: 'Stop Motion Animation Workshop', startDate: '2027-01-23', endDate: '2027-01-23' },
    ]),
  ).toBeUndefined();
});

it('requires every linked campus, detects swapped links and refuses partial or extra dates', async () => {
  const websiteUrl = 'https://curiousjane.fun/colorado/';
  const campId = 'curious-jane';
  const program = dateProgram(websiteUrl, 'denver', campId, 'Curious Jane');
  if (program?.reader !== 'venues') throw new Error('Missing venues');
  const bound = program;
  const [first, second] = bound.venues;
  const hubFor = (a: string, b: string) =>
    'Summer 2027' +
    [a, '/other-campus', b].map((url) => `<a href="${url}">${program.linkLabel}</a>`).join('');
  const hub = hubFor(first.url, second.url);
  const pages = ['<h1>2027 First</h1>', '<h1>2027 Second</h1>'];
  const rows = program.venues.map((v) => ({ ...session, label: v.label }));
  const fixtures = ['fixture-first', 'fixture-second'];
  for (const [i, key] of fixtures.entries()) {
    scheduleEvidence[key] = {
      digest: scheduleDigest(pages[i])!,
      sessions: [[rows[i].label, '06-07', '06-11']],
    };
  }
  try {
    async function check(root = hub, last = pages[1], schedules = rows) {
      return checkProgram(
        {
          campId,
          websiteUrl,
          store: createInMemorySnapshotStore(),
          current: { city: 'Denver', schedules },
          fetchOptions: {
            robotsCache: new Map(),
            politenessState: new Map(),
            sleep: async () => {},
            fetch: async (url) => {
              if (url.endsWith('/robots.txt')) return new Response('User-agent: *');
              if (url === second.url) return Response.redirect(second.url + '/', 301);
              const html =
                url === websiteUrl
                  ? root
                  : url === first.url
                    ? pages[0]
                    : url === second.url + '/'
                      ? last
                      : undefined;
              if (!html) throw new Error('Unexpected request');
              return new Response(html, { headers: { 'Content-Type': 'text/html' } });
            },
          },
        },
        {
          ...bound,
          hubDigest: scheduleDigest(hub)!,
          venues: [
            { ...first, evidence: fixtures[0] },
            { ...second, evidence: fixtures[1] },
          ],
        },
        new Map(),
      );
    }
    const exact = await check();
    expect(exact).toMatchObject({
      ok: true,
      providerCalls: 0,
      proposedChanges: {},
      rawExtraction: { dates: 2 },
      scheduleDocuments: [first.url, second.url],
    });
    expect(exact.rawExtraction.documents).toHaveLength(2);
    expect((await check(hub.replace(first.url, second.url))).ok).toBe(false);
    expect((await check(hubFor(second.url, first.url))).ok).toBe(false);
    expect((await check(hub, pages[0])).ok).toBe(false);
    expect((await check(hub, pages[1], rows.slice(0, 1))).ok).toBe(false);
    expect((await check(hub, pages[1], [...rows, { ...session, label: 'Aspen Academy' }])).ok).toBe(false);
  } finally {
    for (const key of fixtures) delete scheduleEvidence[key];
  }
});

it('requires Traverse to read the body module and detects changes to its table layout', () => {
  const html = `<html><body><div id="vue-website-component-1" data-column-id="body"
    data-component-type="content_module" data-options='{"content":"<table><tr><td>July 2027</td></tr></table>"}'></div></body></html>`;
  const text = prepareAndChunk(html, 'html').fullText;
  expect(text).toContain('July 2027');
  const digest = scheduleDigest(html, 'body', text);
  expect(digest).toBeTruthy();
  expect(scheduleDigest(html)).toBeUndefined();
  expect(scheduleDigest(html, 'body', 'Empty page')).toBeUndefined();
  expect(scheduleDigest(html.replace('<td>', '<td colspan=2>'), 'body', text)).not.toBe(digest);
  expect(scheduleDigest(html, 'body', text + ' Cancelled 2027')).not.toBe(digest);
});

it('reports only capture categories and preserves HTTP failures for retry decisions', async () => {
  const websiteUrl = 'https://curiousjane.fun/colorado/';
  const program = dateProgram(websiteUrl, 'denver', 'curious-jane', 'Curious Jane')!;
  for (const status of [202, 204, 205, 206, 403, 404, 503]) {
    const captures: unknown[] = [];
    const store = createInMemorySnapshotStore();
    const result = await checkProgram(
      {
        campId: 'example',
        websiteUrl,
        current: { city: 'Denver', schedules: [session] },
        store,
        onCapture: (details) => captures.push(details),
        fetchOptions: {
          robotsCache: new Map(),
          politenessState: new Map(),
          sleep: async () => {},
          fetch: async (url) =>
            url.endsWith('/robots.txt')
              ? new Response('User-agent: *')
              : new Response(status === 204 || status === 205 ? null : 'private site content', {
                  status,
                  headers: { 'Content-Type': 'text/html' },
                }),
        },
      },
      program,
      new Map(),
    );
    expect(result).toMatchObject({ ok: false, providerCalls: 0, proposedChanges: {} });
    expect(result.error).toContain('HTTP ' + status);
    expect(await store.list('example')).toEqual([]);
    expect(captures).toMatchObject([{ status, failure: 'http-error', linked: false }]);
    expect(JSON.stringify(captures)).not.toMatch(/private|curiousjane/);
  }
});

it('treats a pending 202 before a redirect as an incomplete read, never a moved schedule', async () => {
  const { schedulePending } = await import('@/lib/ingestion/schedule-response');
  const { scheduleIssue } = await import('@/lib/admin/program-match-issue');
  const websiteUrl = 'https://curiousjane.fun/camp/locations/aspen-academy-2027';
  const campId = 'curious-jane-aspen-academy';
  const program = dateProgram(websiteUrl, 'denver', campId, 'Curious Jane – Aspen Academy')!;
  const store = createInMemorySnapshotStore();
  const result = await checkProgram(
    {
      campId,
      websiteUrl,
      current: { city: 'Greenwood Village', schedules: [session] },
      store,
      fetchOptions: {
        robotsCache: new Map(),
        politenessState: new Map(),
        sleep: async () => {},
        fetch: async (url) =>
          url.endsWith('/robots.txt')
            ? new Response('User-agent: *')
            : new Response('<p>2027 classes</p>', { status: 202, headers: { 'Content-Type': 'text/html' } }),
      },
    },
    program,
    new Map(),
  );
  expect(result).toMatchObject({ ok: false, error: schedulePending, providerCalls: 0, proposedChanges: {} });
  expect(scheduleIssue(result.error!)?.label).toBe('Page not ready');
  expect(await store.list(campId)).toEqual([]);
});
