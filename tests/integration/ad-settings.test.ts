import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const auth = vi.hoisted(() => ({ getUser: vi.fn() }));
// The real session reader, so an outage is told apart from a visitor.
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
import { GET } from '@/app/api/ads/route';
import { adSettings, updateAds } from '@/lib/ad-settings';

const db = getTestPool();
const slot = '1234567890';
const admin = { isAdmin: true, userId: 'staff' } as never;
const visitor = { data: { user: null }, error: { name: 'AuthSessionMissingError' } };
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};
const reset = () => db.query('UPDATE "AdSettings" SET enabled=false,slot=NULL,version=0');
const offer = async (headers: Record<string, string> = {}) => {
  const response = await GET(new Request('https://camp.fit/api/ads', {
    headers: { host: 'camp.fit', 'cf-ipcountry': 'US', ...headers },
  }));
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  return response.json();
};

beforeAll(assertTestDatabase);
beforeEach(async () => {
  await reset();
  vi.stubEnv('CAMPFIT_ENV', 'production');
  vi.stubEnv('CAMPFIT_BROWSER_AUDIT', '');
  auth.getUser.mockResolvedValue(visitor);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => { try { await assertTestDatabase(); await reset(); } finally { await closeTestPool(); } });

it('starts off, needs an ad unit to turn on, and keeps the unit when turned off', async () => {
  expect(await adSettings()).toEqual({ enabled: false, slot: null, version: 0 });
  expect(await offer()).toBeNull();
  expect(await updateAds(admin, form({ action: 'on', version: '0', slot: '' }))).toBe(false);
  expect(await updateAds(admin, form({ action: 'on', version: '0', slot: 'ca-pub-1' }))).toBe(false);
  expect(await updateAds({ isAdmin: false, userId: 'm' } as never, form({ action: 'on', version: '0', slot }))).toBe(false);
  expect(await updateAds(admin, form({ action: 'on', version: '0', slot }))).toBe(true);
  expect(await offer()).toEqual({ slot });
  // A stale tab changes nothing.
  expect(await updateAds(admin, form({ action: 'off', version: '0' }))).toBe(false);
  expect(await updateAds(admin, form({ action: 'off', version: '1' }))).toBe(true);
  expect(await offer()).toBeNull();
  expect(await adSettings()).toEqual({ enabled: false, slot, version: 2 });
});

it('offers an ad only to US visitors on the live site with no account and no privacy signal', async () => {
  await updateAds(admin, form({ action: 'on', version: '0', slot }));
  expect(await offer()).toEqual({ slot });
  expect(await offer({ 'cf-ipcountry': 'DE' })).toBeNull();
  expect(await offer({ 'cf-ipcountry': '' })).toBeNull();
  expect(await offer({ dnt: '1' })).toBeNull();
  expect(await offer({ 'sec-gpc': '1' })).toBeNull();
  expect(await offer({ host: 'preview.example.com' })).toBeNull();
  // Any account, free or paid.
  auth.getUser.mockResolvedValue({ data: { user: { id: 'free' } }, error: null });
  expect(await offer()).toBeNull();
  // An auth outage could hide an account, so it shows nothing.
  auth.getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthRetryableFetchError' } });
  expect(await offer()).toBeNull();
  auth.getUser.mockRejectedValue(new Error('offline'));
  expect(await offer()).toBeNull();
});
