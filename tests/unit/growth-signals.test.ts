import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { recordGrowth } = vi.hoisted(() => ({ recordGrowth: vi.fn(async (_event: string) => true) }));
vi.mock('@/lib/growth-store', () => ({ recordGrowth }));

import { growth } from '@/components/growth';
import { growthLabels, growthProblems, isGrowthEvent } from '@/lib/growth-events';
import { POST } from '@/app/api/growth/route';

// The browser sender with navigator opt-outs and the analytics choice stubbed.
let fetch: ReturnType<typeof vi.fn>;
let stored: string | null;
function browser({ dnt = null, gpc, webdriver = false }: { dnt?: string | null; gpc?: boolean; webdriver?: boolean } = {}) {
  vi.stubGlobal('navigator', { webdriver, doNotTrack: dnt, ...(gpc === undefined ? {} : { globalPrivacyControl: gpc }) });
}

describe('growth events in the browser', () => {
  beforeEach(() => {
    fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    stored = null;
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('window', { location: { pathname: '/dashboard', search: '?checkout=upgraded&ref=secret' } });
    vi.stubGlobal('localStorage', { getItem: () => stored });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('send only the event name in a header, without cookies, referrer, body or page address', () => {
    browser();
    growth('checkout_started');
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/growth');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'X-CampFit-Growth': 'checkout_started' } });
    expect(init).not.toHaveProperty('body');
    expect(JSON.stringify(fetch.mock.calls)).not.toMatch(/dashboard|secret|ref=/);
  });

  it('honor Do Not Track, Global Privacy Control, automation and a declined analytics choice', () => {
    for (const opts of [{ dnt: '1' }, { gpc: true }, { webdriver: true }]) {
      browser(opts);
      growth('invite_copy');
    }
    browser();
    stored = JSON.stringify({ allow: false, version: 1, expires: Date.now() + 1e9 });
    growth('invite_copy');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never throw when fetch is missing or fails', () => {
    browser();
    fetch.mockImplementation(() => { throw new Error('blocked'); });
    expect(() => growth('premium_view')).not.toThrow();
  });
});

describe('growth event list', () => {
  it('includes every event other features send, and problems are events', () => {
    for (const event of ['limit_reached', 'premium_view', 'premium_from_limit', 'premium_from_saved', 'monthly_selected', 'season_selected',
      'checkout_started', 'checkout_cancelled', 'checkout_error', 'checkout_confirmed', 'pending_saved', 'portal_open', 'portal_error',
      'planner_premium', 'availability_premium', 'planner_suggestion_used', 'planner_conflict_opened', 'bulk_watch_started',
      'bulk_watch_success', 'bulk_watch_error', 'invite_open', 'invite_copy', 'invite_share', 'invite_email', 'invite_error', 'invite_landing']) {
      expect(isGrowthEvent(event)).toBe(true);
    }
    for (const event of growthProblems) expect(Object.hasOwn(growthLabels, event)).toBe(true);
    for (const bad of ['toString', '__proto__', 'invite_signup', 'subscription_activated', '', null]) expect(isGrowthEvent(bad)).toBe(false);
    for (const name of Object.keys(growthLabels)) expect(name).toMatch(/^[a-z_]{3,40}$/);
  });
});

describe('growth collection route', () => {
  beforeEach(() => recordGrowth.mockClear());
  const request = (headers: Record<string, string>, body?: string) => new Request('https://camp.fit/api/growth', {
    method: 'POST', body, headers: { 'sec-fetch-site': 'same-origin', 'user-agent': 'test-' + Math.random(), ...headers },
  });

  it('counts an allowlisted step once per browser within 30 minutes', async () => {
    const headers = { 'x-campfit-growth': 'invite_copy', 'user-agent': 'repeat-browser' };
    expect((await POST(request(headers))).status).toBe(204);
    expect((await POST(request(headers))).status).toBe(204);
    expect(recordGrowth).toHaveBeenCalledTimes(1);
    expect(recordGrowth).toHaveBeenCalledWith('invite_copy');
  });

  it('refuses cross-site requests, unknown events and payloads', async () => {
    expect((await POST(request({ 'x-campfit-growth': 'invite_copy', 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect((await POST(request({ 'x-campfit-growth': 'subscription_activated' }))).status).toBe(400);
    expect((await POST(request({ 'x-campfit-growth': 'invite_copy' }, 'account=1'))).status).toBe(400);
    expect(recordGrowth).not.toHaveBeenCalled();
  });

  it('answers 204 without counting for Do Not Track or Global Privacy Control', async () => {
    expect((await POST(request({ 'x-campfit-growth': 'premium_view', dnt: '1' }))).status).toBe(204);
    expect((await POST(request({ 'x-campfit-growth': 'premium_view', 'sec-gpc': '1' }))).status).toBe(204);
    expect(recordGrowth).not.toHaveBeenCalled();
  });

  it('reports a failed feedback store, lets the parent retry, then counts a repeat answer once', async () => {
    const headers = { 'x-campfit-growth': 'feedback_yes', 'user-agent': 'feedback-browser' };
    recordGrowth.mockResolvedValueOnce(false);
    expect((await POST(request(headers))).status).toBe(503);
    expect((await POST(request(headers))).status).toBe(204);
    expect((await POST(request(headers))).status).toBe(204);
    expect(recordGrowth).toHaveBeenCalledTimes(2);
    expect((await POST(request({ ...headers, dnt: '1' }))).status).toBe(204);
    expect(recordGrowth).toHaveBeenCalledTimes(2);
  });
});
