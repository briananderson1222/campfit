// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { campaignVisit } from '@/components/registration-campaign';

afterEach(() => { localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('preserves the first allowed source across redirects, without sending the URL, and consumes it once', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-04T18:00:00Z'));
  const send = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', send);
  history.replaceState(null, '', '/c/austin?utm_campaign=registration_2027&utm_source=parent_group&zip=78701');
  campaignVisit(true, false);
  expect(localStorage.length).toBe(0);
  localStorage.setItem('cf:analytics:v2', JSON.stringify({ allow: true, expires: Date.now() + 3600000 }));
  campaignVisit(true, false);
  history.replaceState(null, '', '/dashboard');
  campaignVisit(true, false, 'onsite');
  campaignVisit(true, true);
  await Promise.resolve();
  campaignVisit(true, true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith('/api/registration-campaign', expect.objectContaining({
    headers: { 'X-CampFit-Campaign': 'parent_group.' + Date.now() + '.austin' }, referrerPolicy: 'no-referrer',
  }));
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/78701|dashboard|utm_|\/c\//);
  campaignVisit(true, false, 'onsite');
  campaignVisit(false, true);
  campaignVisit(true, true);
  expect(send).toHaveBeenCalledTimes(1);
});
