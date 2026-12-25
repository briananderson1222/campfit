import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { finish, type Started } from '@kontourai/directory/sign-in';
import { authReturnPath } from '@/lib/auth-return-path';
import { googleBack, GOOGLE_COOKIE } from '@/lib/auth/google';
import { signInWithProof } from '@/lib/auth/server';
import { updateParent } from '@/lib/save-repository';

/** Back from Google. Whatever goes wrong, email and password are one press away. */
export async function GET(request: Request) {
  const jar = await cookies(), search = new URL(request.url).search;
  let kept: { started: Started; next: string; invite: string | null } | null = null;
  try { kept = JSON.parse(Buffer.from(jar.get(GOOGLE_COOKIE)?.value ?? '', 'base64url').toString()); } catch { /* none, or not ours */ }
  jar.set(GOOGLE_COOKIE, '', { path: '/auth/google', maxAge: 0 });
  const next = authReturnPath(typeof kept?.next === 'string' ? kept.next : null);
  const go = (to: string) => new NextResponse(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  const login = (error?: string) => go(`/auth/login?${error ? `error=${error}&` : ''}next=${encodeURIComponent(next)}`);
  // Pressing Cancel there is not a mistake.
  if (new URLSearchParams(search).get('error') === 'access_denied') return login();
  const came = kept?.started?.provider === 'google' ? await finish(new URL(googleBack() + search), kept.started) : null;
  const session = came?.proof ? await signInWithProof(came.proof) : null;
  if (!session) return login('auth_callback_failed');
  const invite = kept?.invite ?? session.account?.invite;
  if (invite && session.account) await updateParent(session.account, undefined, invite);
  return go(next);
}
