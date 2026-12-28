import { expect, it, vi } from 'vitest';
import { programMove, programSignals, monitoredPage } from '@/lib/ingestion/program-moves';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { agreedDates, dateReader } from '@/lib/ingestion/date-discovery';

// Exercise Traverse's real redirect and robots handling without waiting for
// a per-host delay between mocked requests.
vi.mock('@kontourai/traverse/fetch', async (importOriginal) => {
  const api = await importOriginal<typeof import('@kontourai/traverse/fetch')>();
  return {
    ...api,
    fetchSource: (
      config: Parameters<typeof api.fetchSource>[0],
      options: Parameters<typeof api.fetchSource>[1],
    ) => api.fetchSource(config, { ...options, sleep: async () => {} }),
  };
});
const request = vi.hoisted(() => vi.fn());
vi.mock('@/lib/security/egress-url-policy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/security/egress-url-policy')>()),
  createGuardedFetch: () => request,
}));

const from = 'https://www.ilmadventures.com/kids-surf-camp-denver-co';
const subject = {
  area: 'denver',
  slug: 'wake-surf-camp-grommet-surf-camp',
  city: 'Denver',
  name: 'Wake Surf Camp (Grommet Surf Camp)',
  address: 'Cherry Creek Reservoir/Horsetooth',
};
const landing = 'https://www.islandlakeadventures.com/surf-camp';
const move = { host: new URL(landing).hostname, landing };
const now = Date.UTC(2026, 11, 16);

it('binds a monitored program to the listing, venue, original URL and live destination', () => {
  expect(programMove(from, subject, now, move)?.page).toBe(landing);
  for (const change of [
    { city: 'Aurora' },
    { slug: 'other' },
    { name: 'Teen Camp' },
    { address: 'Cherry Creek' },
    { area: 'northern' },
  ])
    expect(programMove(from, { ...subject, ...change }, now, move)).toBeUndefined();
  expect(programMove(from + '/', subject, now, move)).toBeUndefined();
  expect(programMove(from, subject, now, { ...move, landing: landing + '-3' })).toBeUndefined();
  expect(programMove(from, subject, Date.UTC(2027, 8, 1), move)).toBeUndefined();
});
it('keeps age and season hints separate and drops changed, mixed and hidden signals', () => {
  const rule = programMove(from, subject, now, move)!;
  const body = 'Island Lake Marine Grommet Surf Camp Cherry Creek Horsetooth 2026 Camp Dates Ages 6 - 14';
  expect(programSignals(rule, body + '<script>Ages 1-9</script>')).toEqual({
    scheduleYear: 2026,
    providerAges: '6–14',
  });
  expect(programSignals(rule, body.replace('Cherry Creek', 'Other'))).toBeUndefined();
  expect(programSignals(rule, body + ' Ages 8-14 and 2027 Camp Dates')).toEqual({});
  expect(programSignals(rule, '<script>' + body + '</script>')).toBeUndefined();
});
it('never treats a monitored page as publishable evidence or a failed check as a read', () => {
  const booking = 'https://www.hisawyer.com/river/calendar';
  const page = {
    url: landing,
    final: landing,
    monitor: true,
    reviewOnly: true,
    ref: 'ref',
    hash: 'hash',
    at: new Date(now).toISOString(),
    dates: ['2027-06-01/2027-06-04'],
  };
  expect(monitoredPage([page])).toEqual(page);
  for (const change of [
    { ref: undefined },
    { monitor: false },
    { reviewOnly: false },
    { error: 'program-changed' },
    { final: landing + '-3' },
  ])
    expect(monitoredPage([{ ...page, ...change }])).toBeUndefined();
  expect(
    agreedDates(
      landing,
      booking,
      [
        { ...page, reviewOnly: false },
        {
          ...page,
          monitor: false,
          reviewOnly: false,
          url: booking,
          final: booking,
          hash: 'other',
          ref: 'booking',
        },
      ],
      now,
    ),
  ).toEqual([]);
});

it.each(['match', 'changed-path', 'moved-again', 'different-program', 'robots-denied', 'robots-unavailable'])(
  'reads only the reviewed page on a live move (%s)',
  async (scenario) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const seen: string[] = [];
    try {
      request.mockImplementation(async (url: string) => {
        if (url.endsWith('/robots.txt')) {
          if (scenario === 'robots-unavailable' && url.startsWith(new URL(landing).origin))
            return new Response('', { status: 503 });
          const deny = scenario === 'robots-denied' && url.startsWith(new URL(landing).origin);
          return new Response(deny ? 'User-agent: *\nDisallow: /' : 'User-agent: *\nAllow: /');
        }
        seen.push(url);
        if (url === from)
          return Response.redirect(scenario === 'changed-path' ? landing + '-2' : landing, 301);
        if (scenario === 'moved-again') return Response.redirect(landing + '/schedule', 302);
        const body =
          scenario === 'different-program'
            ? 'Other camp'
            : 'Island Lake Marine Grommet Surf Camp Cherry Creek Horsetooth 2026 Camp Dates Ages 6 - 14';
        return new Response(
          '<html><body><main>' +
            body +
            ' ' +
            'Public program details. '.repeat(35) +
            '</main><a href="/calendar">Dates</a></body></html>',
          { headers: { 'content-type': 'text/html' } },
        );
      });
      const read = dateReader(undefined, createInMemorySnapshotStore());
      const pages = await read('test', from, null, subject);
      expect(pages[0]).toMatchObject({ url: from, error: 'redirect', moveChecked: true });
      expect(seen).toEqual(
        scenario === 'changed-path' || scenario.startsWith('robots-') ? [from] : [from, landing],
      );
      if (scenario === 'match')
        expect(monitoredPage(pages)).toMatchObject({
          url: landing,
          providerAges: '6–14',
          scheduleYear: 2026,
        });
      else expect(monitoredPage(pages)).toBeUndefined();
      if (scenario === 'different-program') expect(pages[1].error).toBe('program-changed');
      if (scenario.startsWith('robots-')) expect(pages[1].error).toBe(scenario);
    } finally {
      request.mockReset();
      vi.useRealTimers();
    }
  },
);

it.each([429, 503])('defers ordinary date discovery when the rules return %i', async status => {
  const url = 'https://fictional.example.org/camps';
  const store = createInMemorySnapshotStore();
  const put = vi.spyOn(store, 'put');
  const render = vi.fn(async () => ({ html: 'Unexpected rendering' }));
  request.mockReset().mockResolvedValue(new Response('', { status }));
  try {
    const read = dateReader(render, store);
    const pages = await read('fixture', url, null, { name: 'Art Camp', city: 'Denver', address: '1 Main' });
    expect(pages).toMatchObject([{ url, error: 'robots-unavailable' }]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe('https://fictional.example.org/robots.txt');
    expect(put).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  } finally {
    request.mockReset();
  }
});
