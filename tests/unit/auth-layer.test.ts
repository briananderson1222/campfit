import { beforeEach, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  getUser: vi.fn(), exchangeCodeForSession: vi.fn(), signUp: vi.fn(), signInWithPassword: vi.fn(), getSession: vi.fn(), onAuthStateChange: vi.fn(),
}));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth }), createBrowserClient: () => ({ auth }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
import { currentAccount, readSession, signInWithCode } from '@/lib/auth/server';
import { browserAccount, onAccountChange, signIn, signUp } from '@/lib/auth/client';

const user = {
  id: 'p1', email: 'parent@example.test', created_at: '2026-12-01T00:00:00Z', last_sign_in_at: '2026-12-20T00:00:00Z',
  email_confirmed_at: '2026-12-01T01:00:00Z', user_metadata: { name: 'Pat', campfit_invite: 'proof' }, app_metadata: { role: 'x' }, aud: 'authenticated',
};
const account = {
  id: 'p1', email: 'parent@example.test', emailConfirmed: true, createdAt: '2026-12-01T00:00:00Z',
  lastSignInAt: '2026-12-20T00:00:00Z', name: 'Pat', invite: 'proof',
};
beforeEach(() => vi.resetAllMocks());

it('gives the app an account with no provider fields', async () => {
  auth.getUser.mockResolvedValue({ data: { user }, error: null });
  expect(await currentAccount()).toEqual(account);
  // Metadata is the visitor's to edit: a name that is not text is dropped, and no confirmation means unconfirmed.
  auth.getUser.mockResolvedValue({ data: { user: { ...user, email_confirmed_at: undefined, user_metadata: { name: { first: 'x' } } } }, error: null });
  expect(await currentAccount()).toMatchObject({ emailConfirmed: false, name: '', invite: undefined });
});

it('tells a visitor from an outage or a rejected session', async () => {
  const none = (name: string) => ({ data: { user: null }, error: { name } });
  auth.getUser.mockResolvedValue(none('AuthSessionMissingError'));
  expect(await readSession()).toEqual({ account: null, signedOut: true });
  for (const name of ['AuthRetryableFetchError', 'AuthApiError']) {
    auth.getUser.mockResolvedValue(none(name));
    expect(await readSession()).toEqual({ account: null, signedOut: false });
  }
});

it('signs in with a code only when the provider accepts it', async () => {
  auth.exchangeCodeForSession.mockResolvedValue({ data: { user }, error: null });
  expect(await signInWithCode('good')).toEqual({ account });
  auth.exchangeCodeForSession.mockResolvedValue({ data: { user: null }, error: new Error('expired') });
  expect(await signInWithCode('old')).toBeNull();
});

it('passes the invitation on at sign-up and says whether email must be confirmed', async () => {
  auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
  expect(await signUp({ email: 'a@b.test', password: 'pw', returnTo: 'https://camp.fit/auth/callback', invite: 'proof' })).toBe(false);
  expect(auth.signUp).toHaveBeenCalledWith({ email: 'a@b.test', password: 'pw',
    options: { data: { campfit_invite: 'proof' }, emailRedirectTo: 'https://camp.fit/auth/callback' } });
  auth.signUp.mockResolvedValue({ data: { session: { user } }, error: null });
  expect(await signUp({ email: 'a@b.test', password: 'pw', returnTo: 'x', invite: null })).toBe(true);
  expect(auth.signUp.mock.lastCall![0].options.data).toEqual({});
});

it('throws the provider message for the visitor', async () => {
  auth.signInWithPassword.mockResolvedValue({ error: new Error('Invalid login credentials') });
  await expect(signIn('a@b.test', 'wrong')).rejects.toThrow('Invalid login credentials');
});

it('reports sign-in, sign-out and the first state, and stops when asked', async () => {
  const unsubscribe = vi.fn(); const seen: unknown[] = [];
  auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe } } });
  const stop = onAccountChange((now, change) => seen.push([now?.id ?? null, change]));
  const send = auth.onAuthStateChange.mock.lastCall![0];
  send('INITIAL_SESSION', { user }); send('SIGNED_IN', { user }); send('TOKEN_REFRESHED', { user }); send('SIGNED_OUT', null);
  expect(seen).toEqual([['p1', 'other'], ['p1', 'signed-in'], ['p1', 'other'], [null, 'signed-out']]);
  stop(); expect(unsubscribe).toHaveBeenCalledOnce();
  auth.getSession.mockResolvedValue({ data: { session: null } });
  expect(await browserAccount()).toBeNull();
});
