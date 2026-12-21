import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendDemand, sendReferral } from '@/components/insight-signals';
import { COLLECT_SWITCH, insightsEnabled } from '@/lib/insight-signals';

// The browser sender, with the page's data-insights marker, navigator opt-outs
// and the analytics choice stubbed. Nothing is sent unless the page says "on".
let fetch: ReturnType<typeof vi.fn>;
let stored: string | null;
function page({ insights, dnt = null, gpc, webdriver = false }: { insights?: string; dnt?: string | null; gpc?: boolean; webdriver?: boolean }) {
  vi.stubGlobal('document', { documentElement: { dataset: insights === undefined ? {} : { insights } } });
  vi.stubGlobal('navigator', { webdriver, doNotTrack: dnt, ...(gpc === undefined ? {} : { globalPrivacyControl: gpc }) });
}
const link = { closest: () => null } as unknown as Element;

beforeEach(() => {
  fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  stored = null;
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', { location: { pathname: '/c/denver/camps/clay-camp' } });
  vi.stubGlobal('localStorage', { getItem: () => stored });
});
afterEach(() => vi.unstubAllGlobals());

describe('provider insight signals in the browser', () => {
  it('send nothing when the page has no marker or any other value (collection off or missing)', () => {
    for (const insights of [undefined, '', 'off', 'staff', 'true', 'ON']) {
      page({ insights });
      sendReferral(link);
      sendDemand('denver', '2027-06-07', 'STEM');
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('send header-only requests without cookies or referrer when the page says on', () => {
    page({ insights: 'on' });
    sendReferral(link);
    sendDemand('denver', undefined, 'STEM');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]).toEqual(['/api/insights', expect.objectContaining({
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'X-CampFit-Insight': 'referral', 'X-CampFit-Area': 'denver', 'X-CampFit-Listing': 'clay-camp' },
    })]);
    expect(fetch.mock.calls[0][1]).not.toHaveProperty('body');
    expect(fetch.mock.calls[1][1].headers).toEqual({ 'X-CampFit-Insight': 'demand', 'X-CampFit-Area': 'denver', 'X-CampFit-Activity': 'STEM' });
  });

  it('still honor Do Not Track, Global Privacy Control, automation and a declined analytics choice when on', () => {
    for (const opts of [{ dnt: '1' }, { gpc: true }, { webdriver: true }]) {
      page({ insights: 'on', ...opts });
      sendReferral(link);
      sendDemand('denver', '2027-06-07');
    }
    page({ insights: 'on' });
    stored = JSON.stringify({ allow: false, version: 1, expires: Date.now() + 1000 });
    sendReferral(link);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('send nothing from a page that is not a public listing, or a search with neither week nor activity', () => {
    page({ insights: 'on' });
    vi.stubGlobal('window', { location: { pathname: '/dashboard' } });
    sendReferral(link);
    sendDemand('denver');
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('reads only the exact "on" marker, and the layout reads the collection switch by name', () => {
  expect(insightsEnabled({ dataset: { insights: 'on' } })).toBe(true);
  expect(insightsEnabled({ dataset: {} })).toBe(false);
  expect(insightsEnabled(null)).toBe(false);
  expect(COLLECT_SWITCH).toBe('CAMPFIT_PROVIDER_INSIGHTS_COLLECT');
});
