import { createServerClient } from '@supabase/ssr';
import type { Proof } from '@kontourai/directory/sign-in';
import { cookies } from 'next/headers';
import { fromSupabase, type Account } from './account';

async function client() {
  const cookieStore = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // A page cannot set cookies. The proxy does it.
        }
      },
    },
  });
}

/**
 * Who is signed in, checked with the provider rather than read from a cookie.
 * `signedOut` is true only when there is no session at all: an outage or a
 * rejected session gives no account, but is not a visitor.
 */
export async function readSession(): Promise<{ account: Account | null; signedOut: boolean }> {
  const { data: { user }, error } = await (await client()).auth.getUser();
  return { account: user ? fromSupabase(user) : null, signedOut: !user && error?.name === 'AuthSessionMissingError' };
}

/** The signed-in account, or null. */
export async function currentAccount(): Promise<Account | null> {
  return (await readSession()).account;
}

/**
 * Sign in with what Google signed for CampFit itself (app/auth/google). The
 * provider checks it again. An account that came in through the provider before
 * is the same one now: both know it by Google's own number for the person.
 */
export async function signInWithProof(proof: Proof): Promise<{ account: Account | null } | null> {
  const { data, error } = await (await client()).auth.signInWithIdToken({
    provider: 'google', token: proof.idToken, access_token: proof.accessToken, nonce: proof.nonce,
  });
  return error ? null : { account: data.user ? fromSupabase(data.user) : null };
}

/** Where the provider would send someone for Google, returning to `returnTo`. */
export async function googleThroughProvider(returnTo: string): Promise<string | null> {
  const { data, error } = await (await client()).auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnTo, skipBrowserRedirect: true } });
  return error ? null : data.url;
}

/** Finish an emailed link or Google sign-in through the provider. Null when the code is not accepted. */
export async function signInWithCode(code: string): Promise<{ account: Account | null } | null> {
  const { data, error } = await (await client()).auth.exchangeCodeForSession(code);
  return error ? null : { account: data.user ? fromSupabase(data.user) : null };
}
