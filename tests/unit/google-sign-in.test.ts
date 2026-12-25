import { beforeEach, expect, it, vi } from 'vitest';

const { auth, jar, set, finish, updateParent } = vi.hoisted(() => ({
  auth: { signInWithIdToken: vi.fn(), signInWithOAuth: vi.fn() }, jar: new Map<string, string>(), set: vi.fn(), finish: vi.fn(), updateParent: vi.fn(),
}));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({
  getAll: () => [], get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined,
  set: (name: string, value: string, options: object) => { set(name, value, options); if (value) jar.set(name, value); else jar.delete(name); },
}) }));
vi.mock('@/lib/save-repository', () => ({ updateParent }));
vi.mock('@kontourai/directory/sign-in', async original => ({ ...await original<object>(), finish }));
import { GET as leave } from '@/app/auth/google/route';
import { GET as comeBack } from '@/app/auth/google/back/route';

const user = { id: 'p1', email: 'pat@example.test', created_at: '2026-12-01T00:00:00Z', email_confirmed_at: '2026-12-01T00:00:00Z', user_metadata: { name: 'Pat' } };
const proof = { idToken: 'signed', accessToken: 'access', nonce: 'raw' }, who = { provider: 'google', subject: '1', email: 'pat@example.test', sure: true };
const ask = (query: string, host = 'camp.fit') => leave(new Request(`https://internal.test/auth/google?${query}`, { headers: { host } }));
const back = (query = 'code=c&state=s') => comeBack(new Request(`https://internal.test/auth/google/back?${query}`));
const place = (r: Response) => r.headers.get('location')!;
beforeEach(() => {
  vi.resetAllMocks(); jar.clear();
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://camp.fit'); vi.stubEnv('GOOGLE_CLIENT_ID', 'us'); vi.stubEnv('GOOGLE_CLIENT_SECRET', 'hush');
  finish.mockResolvedValue({ who, proof }); auth.signInWithIdToken.mockResolvedValue({ data: { user }, error: null });
});

it('sends people to Google from camp.fit and keeps what they must bring back out of the address', async () => {
  const to = new URL(place(await ask('next=/plan')));
  expect(to.origin).toBe('https://accounts.google.com');
  expect(to.searchParams.get('redirect_uri')).toBe('https://camp.fit/auth/google/back');
  expect(to.searchParams.get('scope')).toBe('openid email profile');
  expect(set).toHaveBeenCalledWith('google-sign-in', expect.any(String), { httpOnly: true, sameSite: 'lax', secure: true, path: '/auth/google', maxAge: 600 });
  const kept = JSON.parse(Buffer.from(jar.get('google-sign-in')!, 'base64url').toString());
  expect(kept.next).toBe('/plan');
  for (const secret of [kept.started.verifier, kept.started.nonce, 'hush']) expect(to.href).not.toContain(secret);
});

it('starts at camp.fit when someone is on www, where the cookie would be lost', async () => {
  expect(place(await ask('next=%2Fplan', 'www.camp.fit'))).toBe('https://camp.fit/auth/google?next=%2Fplan');
  expect(set).not.toHaveBeenCalled();
});

it('signs in with what Google signed, keeps the invitation and goes where they were headed', async () => {
  await ask('next=/plan&invite=proof');
  expect(place(await back())).toBe('/plan');
  expect(finish.mock.lastCall![0].href).toBe('https://camp.fit/auth/google/back?code=c&state=s');
  expect(auth.signInWithIdToken).toHaveBeenCalledWith({ provider: 'google', token: 'signed', access_token: 'access', nonce: 'raw' });
  expect(updateParent).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), undefined, 'proof');
  // Used up: the same address opens nothing a second time.
  expect(jar.has('google-sign-in')).toBe(false); expect(place(await back())).toContain('error=auth_callback_failed');
});

it('signs nobody in when anything does not add up', async () => {
  expect(place(await back())).toBe('/auth/login?error=auth_callback_failed&next=%2Fdashboard'); expect(finish).not.toHaveBeenCalled();
  await ask('next=/plan'); finish.mockResolvedValueOnce(null); expect(place(await back())).toContain('error=auth_callback_failed&next=%2Fplan');
  await ask('next=/plan'); finish.mockResolvedValueOnce({ who, proof: null }); expect(place(await back())).toContain('error=');
  expect(auth.signInWithIdToken).not.toHaveBeenCalled();
  await ask('next=/plan'); auth.signInWithIdToken.mockResolvedValueOnce({ data: { user: null }, error: new Error('no') }); expect(place(await back())).toContain('error=');
  jar.set('google-sign-in', 'not ours'); expect(place(await back())).toContain('error='); expect(updateParent).not.toHaveBeenCalled();
});

it('takes Cancel as an answer, and never leaves CampFit afterwards', async () => {
  await ask('next=/plan'); expect(place(await back('error=access_denied&state=s'))).toBe('/auth/login?next=%2Fplan');
  await ask(`next=${encodeURIComponent('https://evil.example')}`); expect(place(await back())).toBe('/dashboard');
});

it('goes through the provider until CampFit has its own Google settings', async () => {
  vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
  auth.signInWithOAuth.mockResolvedValue({ data: { url: 'https://provider.test/authorize' }, error: null });
  expect(place(await ask('next=/plan&invite=proof'))).toBe('https://provider.test/authorize');
  expect(auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'google', options: { redirectTo: 'https://camp.fit/auth/callback?next=%2Fplan&invite=proof', skipBrowserRedirect: true } });
  // A preview or a local copy gets its own visitors back.
  await leave(new Request('http://127.0.0.1:3198/auth/google?next=/plan', { headers: { host: '127.0.0.1:3198' } }));
  expect(auth.signInWithOAuth.mock.lastCall![0].options.redirectTo).toBe('http://127.0.0.1:3198/auth/callback?next=%2Fplan');
  auth.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: new Error('down') }); expect(place(await ask('next=/plan'))).toContain('/auth/login?error=');
});
