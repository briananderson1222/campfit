import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The Premium bulk-watch route: every gate in order, without a database.
const state = vi.hoisted(() => ({
  access: 'off' as unknown,
  tier: 'FREE' as 'FREE' | 'PREMIUM',
  tierFails: false,
  saved: ['s-full', 's-open'] as string[],
  setWatch: vi.fn(),
}));

vi.mock('@/lib/household-access', () => ({ householdAccess: vi.fn(async () => state.access) }));
vi.mock('@/lib/tier', () => ({
  getUserTier: vi.fn(async () => { if (state.tierFails) throw new Error('db down'); return state.tier; }),
}));
vi.mock('@/lib/save-repository', () => ({
  getSavedCamps: vi.fn(async () => [{ camp: { schedules: state.saved.map((id) => ({ id, startDate: '2031-06-09' })) } }]),
}));
vi.mock('@/lib/session-availability-repository', () => {
  class AvailabilityInvalid extends Error {}
  return {
    AvailabilityInvalid,
    availabilityViewer: vi.fn(async (u: { id: string }) => ({ staff: false, userId: u.id })),
    sessionAvailabilityFor: vi.fn(),
    setWatch: state.setWatch.mockImplementation(async (_viewer: unknown, session: string) => {
      if (session === 's-open') throw new AvailabilityInvalid('Alerts are not available for this session.');
      return 'ACTIVE';
    }),
  };
});

const { POST } = await import('@/app/api/household/watches/route');
const user = { id: 'parent-1', email: 'parent@example.test' };
const request = (body: unknown, site = 'same-origin') => new Request('https://camp.fit/api/household/watches', {
  method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': site }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.stubEnv('CAMPFIT_AVAILABILITY', 'on');
  vi.stubEnv('CAMPFIT_AVAILABILITY_ALERTS', 'on');
  state.access = { user, viewer: { staff: false, userId: user.id }, rollout: {} };
  state.tier = 'PREMIUM';
  state.tierFails = false;
  state.setWatch.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe('POST /api/household/watches', () => {
  it('refuses cross-site requests', async () => {
    expect((await POST(request({ sessions: ['s-full'] }, 'cross-site'))).status).toBe(403);
  });

  it('is not found while alerts or the availability display are off', async () => {
    vi.stubEnv('CAMPFIT_AVAILABILITY_ALERTS', 'off');
    expect((await POST(request({ sessions: ['s-full'] }))).status).toBe(404);
    vi.stubEnv('CAMPFIT_AVAILABILITY_ALERTS', 'on');
    vi.stubEnv('CAMPFIT_AVAILABILITY', 'off');
    expect((await POST(request({ sessions: ['s-full'] }))).status).toBe(404);
    expect(state.setWatch).not.toHaveBeenCalled();
  });

  it('is not found outside the household rollout and asks signed-out visitors to sign in', async () => {
    state.access = 'off';
    expect((await POST(request({ sessions: ['s-full'] }))).status).toBe(404);
    state.access = 'signin';
    expect((await POST(request({ sessions: ['s-full'] }))).status).toBe(401);
  });

  it('keeps Free accounts out, including when the tier cannot be read, and points to Premium', async () => {
    state.tier = 'FREE';
    const free = await POST(request({ sessions: ['s-full'] }));
    expect(free.status).toBe(403);
    expect(await free.json()).toMatchObject({ premium: '/premium' });
    state.tier = 'PREMIUM';
    state.tierFails = true;
    expect((await POST(request({ sessions: ['s-full'] }))).status).toBe(403);
    expect(state.setWatch).not.toHaveBeenCalled();
  });

  it('rejects empty, duplicate or malformed lists', async () => {
    for (const body of [{}, { sessions: [] }, { sessions: ['a', 'a'] }, { sessions: [1] }, { sessions: Array.from({ length: 41 }, (_, i) => 's' + i) }])
      expect((await POST(request(body))).status).toBe(400);
  });

  it('watches only the account’s saved sessions, each through the existing alert checks', async () => {
    const res = await POST(request({ sessions: ['s-full', 's-open', 'someone-else'] }));
    expect(res.status).toBe(200);
    expect((await res.json()).results).toEqual({ 's-full': 'ACTIVE', 's-open': 'unavailable', 'someone-else': 'not-saved' });
    expect(state.setWatch.mock.calls.map((c) => [c[1], c[2]])).toEqual([['s-full', 'watch'], ['s-open', 'watch']]);
  });
});
