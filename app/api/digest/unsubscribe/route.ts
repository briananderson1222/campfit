import { unsubscribe } from '@/lib/weekly-digest';

// Mail scanners follow links. Only a deliberate form or RFC 8058 POST opts out.
const headers = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer', 'X-Robots-Tag':'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const page = (text: string) => new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CampFit email settings</title><main><h1>CampFit weekly matches</h1>${text}</main></html>`,{headers});

export function GET() {
  return page(`<form method="post"><button name="List-Unsubscribe" value="One-Click">Stop weekly emails</button></form>
    <p>Your followed searches and registration reminders will stay the same.</p>`);
}

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const token = new URL(request.url).searchParams.get('token');
  if (!token || form?.get('List-Unsubscribe') !== 'One-Click') return new Response(null,{status:400});
  await unsubscribe(token);
  return page('<p>Weekly emails for this link have stopped. You can manage your preferences in <a href="/dashboard">Saved</a>.</p>');
}
