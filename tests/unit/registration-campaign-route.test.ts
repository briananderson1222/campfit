import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/registration-campaign/route';

const { getUser, save } = vi.hoisted(() => ({ getUser: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: () => ({ auth: { getUser } }) }));
vi.mock('@/lib/registration-signups', () => ({ recordCampaignSignup: save }));

const now = Date.parse('2027-01-12T16:00:00Z');
const account = { id: 'new', email: 'parent@example.test', created_at: new Date(now - 1000).toISOString(), email_confirmed_at: new Date(now).toISOString() };
const request = (headers = {}) => new Request('https://camp.fit/api/registration-campaign', {
  method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'x-campfit-campaign': 'pta.' + (now - 2000), ...headers },
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv('CAMPFIT_REGISTRATION_PREVIEW', '1');
  getUser.mockResolvedValue({ data: { user: account } });
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

it('ignores cross-origin, privacy signals and expired promotion before reading auth', async () => {
  expect((await POST(request({ 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
  await POST(request({ dnt: '1' }));
  await POST(request({ 'sec-gpc': '1' }));
  vi.setSystemTime(new Date('2027-03-01T07:00:00Z'));
  await POST(request());
  expect(getUser).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('associates the trusted confirmed account only when newly created after the touch', async () => {
  getUser.mockResolvedValueOnce({ data: { user: null } })
    .mockResolvedValueOnce({ data: { user: { ...account, email_confirmed_at: null } } })
    .mockResolvedValueOnce({ data: { user: { ...account, created_at: '2026-12-31T12:00:00Z' } } });
  for (let i = 0; i < 4; i++) expect((await POST(request())).status).toBe(204);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({ id: account.id, email: account.email }, 'pta', null);
});
