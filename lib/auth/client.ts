import { createBrowserClient } from '@supabase/ssr';
import { fromSupabase, type Account } from './account';

function auth() {
  // In the isolated preview only, requests stay on the browser's protected
  // origin. Match the server's loopback Supabase storage key on either host.
  if (process.env.NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV === '1' && typeof window !== 'undefined') {
    return createBrowserClient(window.location.origin, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      cookieOptions: { name: 'sb-127-auth-token' },
    }).auth;
  }
  return createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!).auth;
}

// Each of these throws an Error with a message for the visitor when it fails.

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await auth().signInWithPassword({ email, password });
  if (error) throw error;
}

/** Leaves the page for Google. They come back signed in, at `next`. */
export function signInWithGoogle(next: string, invite?: string | null): void {
  // Not a page of ours, so the browser goes there, not the router.
  const start = `/auth/google?${new URLSearchParams({ next, ...(invite ? { invite } : {}) })}`;
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(start);
}

/** True when the new account is signed in already, false when it must confirm its email first. */
export async function signUp(input: { email: string; password: string; returnTo: string; invite?: string | null }): Promise<boolean> {
  const { data, error } = await auth().signUp({
    email: input.email, password: input.password,
    options: { data: input.invite ? { campfit_invite: input.invite } : {}, emailRedirectTo: input.returnTo },
  });
  if (error) throw error;
  return !!data.session;
}

export async function requestPasswordReset(email: string, returnTo: string): Promise<void> {
  const { error } = await auth().resetPasswordForEmail(email, { redirectTo: returnTo });
  if (error) throw error;
}

export async function updatePassword(password: string): Promise<void> {
  const { error } = await auth().updateUser({ password });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  const { error } = await auth().signOut();
  if (error) throw error;
}

/** The account this browser holds a session for, without asking the provider. For display only. */
export async function browserAccount(): Promise<Account | null> {
  const { data } = await auth().getSession();
  return data.session ? fromSupabase(data.session.user) : null;
}

export type SessionChange = 'signed-in' | 'signed-out' | 'other';

/** Calls back now and on every change, including in another tab. Returns the way to stop. */
export function onAccountChange(callback: (account: Account | null, change: SessionChange) => void): () => void {
  const { data: { subscription } } = auth().onAuthStateChange((event, session) => callback(
    session ? fromSupabase(session.user) : null,
    event === 'SIGNED_OUT' ? 'signed-out' : event === 'SIGNED_IN' ? 'signed-in' : 'other',
  ));
  return () => subscription.unsubscribe();
}
