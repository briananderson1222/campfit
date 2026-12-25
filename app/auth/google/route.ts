import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { start } from '@kontourai/directory/sign-in';
import { authReturnPath } from '@/lib/auth-return-path';
import { googleThroughProvider } from '@/lib/auth/server';
import { googleBack, GOOGLE_COOKIE, siteOrigin } from '@/lib/auth/google';
import { siteHost } from '@/lib/host';

const noStore = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const send = (to: string) => new NextResponse(null, { status: 303, headers: { ...noStore, Location: to } });

/**
 * Off to Google from CampFit's own address, so that is the address Google shows.
 * What the browser must bring back waits in a cookie for ten minutes.
 */
export async function GET(request: Request) {
  const asked = new URL(request.url).searchParams, next = authReturnPath(asked.get('next')), invite = asked.get('invite')?.slice(0, 2000) || null;
  const go = await start('google', googleBack(), undefined, { name: true });
  // Without our own Google settings, the sign-in provider sends them, and Google shows the provider's address.
  if (!go) {
    // Back to the address they are on. The provider allows only the ones it was given.
    const secure = (request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol).startsWith('https');
    const back = new URL('/auth/callback', `${secure ? 'https' : 'http'}://${siteHost(request.headers)}`);
    back.searchParams.set('next', next);
    if (invite) back.searchParams.set('invite', invite);
    return send(await googleThroughProvider(back.href) ?? `/auth/login?error=auth_callback_failed&next=${encodeURIComponent(next)}`);
  }
  // Google returns to one address only, and the cookie has to be there too.
  const site = new URL(siteOrigin());
  if (siteHost(request.headers) !== site.host) return send(`${site.origin}/auth/google?${asked}`);
  (await cookies()).set(GOOGLE_COOKIE, Buffer.from(JSON.stringify({ started: go.started, next, invite })).toString('base64url'),
    { httpOnly: true, sameSite: 'lax', secure: site.protocol === 'https:', path: '/auth/google', maxAge: 600 });
  return send(go.to);
}
