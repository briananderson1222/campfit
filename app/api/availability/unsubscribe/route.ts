import { stopWatchByToken } from '@/lib/session-availability-repository';

// Mail scanners follow links. Only a deliberate form or an RFC 8058 POST stops alerts.
const headers = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const page = (text: string, status = 200) => new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CampFit alerts</title><main><h1>Reopened-session alert</h1>${text}</main></html>`, { headers, status });

export function GET() {
  return page(`<form method="post"><button name="List-Unsubscribe" value="One-Click">Stop this alert</button></form>`);
}

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const token = new URL(request.url).searchParams.get('token') ?? '';
  if (form?.get('List-Unsubscribe') !== 'One-Click') return new Response(null, { status: 400 });
  // Same answer whether or not the link was still active.
  await stopWatchByToken(token).catch(() => false);
  return page('<p>This alert has stopped. Your saved camps and other emails stay the same.</p>');
}
