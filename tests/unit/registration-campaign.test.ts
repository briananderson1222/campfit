import { expect, it } from 'vitest';
import { signupSource, signupPeriod, signupTotals, campaignSource, touchLifetime } from '@/lib/registration-campaign';

const first = '2027-01-01T07:00:00Z';
const joined = Date.parse(first);
it('limits campaign attribution to first-party sources before account creation, never a returning login', () => {
  expect(campaignSource(new URLSearchParams('utm_campaign=other'))).toBeNull();
  expect(campaignSource(new URLSearchParams('utm_campaign=registration_2027&utm_source=name@example.org'))).toBe('link');
  expect(campaignSource(new URLSearchParams('utm_campaign=registration_2027&utm_source=social'))).toBe('social');
  expect(signupSource('partner.' + (joined - 1), first, joined)).toBe('partner');
  expect(signupSource('onsite.' + (joined + 1), first, joined + 2)).toBeNull();
  expect(signupSource('email.' + (joined - touchLifetime), first, joined)).toBeNull();
  expect(signupSource('parent_group.' + joined, first, joined)).toBe('parent_group');
  expect(signupSource('social.' + joined + '.78701', first, joined)).toBeNull();
  expect(signupSource('social.' + joined + '.unknown', first, joined)).toBeNull();
  expect(signupSource('other.' + joined, first, joined)).toBeNull();
});
it('counts confirmed accounts and splits promotion periods at Denver midnight', () => {
  expect(signupPeriod('2026-12-20T06:59:59Z')).toBeNull();
  expect(signupPeriod('2027-03-01T07:00:00Z')).toBeNull();
  expect(signupTotals([
    { createdAt: '2027-01-01T06:59:59Z', confirmed: true, campaign: 'onsite' },
    { createdAt: first, confirmed: true, campaign: null },
    { createdAt: first, confirmed: false, campaign: 'email' },
    { createdAt: '2027-03-01T06:59:59Z', confirmed: true, campaign: 'social', campaignArea: 'austin' },
  ])).toEqual({ directories: [['No directory', 1], ['Austin, TX', 1]], prelaunch: 1, preview: 2, campaign: 2, sources: [{ source: 'onsite', count: 1 }, { source: 'social', count: 1 }] });
});

it('keeps outbound reminders and feed ingestion off while enabling family tools on the live site', async () => {
  const { readRollout } = await import('@/lib/rollout');
  const env = { CAMPFIT_ENV: 'production' };
  expect(readRollout('CAMPFIT_HOUSEHOLD_PLANNER', env).mode).toBe('on');
  expect(readRollout('CAMPFIT_HOUSEHOLD_PLANNER', { ...env, CAMPFIT_HOUSEHOLD_PLANNER: 'off' }).mode).toBe('off');
  expect(readRollout('CAMPFIT_REGISTRATION_REMINDERS', env).mode).toBe('off');
  expect(readRollout('CAMPFIT_AVAILABILITY_INGEST', env).mode).toBe('off');
});
