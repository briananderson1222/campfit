import { readLimited } from '@kontourai/directory';
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { createChatFlag, parseChatFlag } from '@/lib/admin/chat-flag';
import { isParentRequest } from '@/lib/parent-request';

export const dynamic = 'force-dynamic';

const BODY_MAX = 8192;

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

// Staff flag from an admin chat card. Site admins only, same-origin only,
// and only after the person confirmed the flag in the chat.
export async function POST(request: Request) {
  if (!isParentRequest(request)) return fail('Send this from CampFit', 403);
  const auth = await requireAdminAccess();
  if ('error' in auth) return fail(auth.error, auth.status);
  if (!auth.access.isAdmin) return fail('Forbidden', 403);

  const raw = await readLimited(request, BODY_MAX).catch(() => null);
  if (raw === null) return fail('Request too large', 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail('Send a JSON object', 400);
  }
  const parsed = parseChatFlag(body);
  if ('error' in parsed) return fail(parsed.error, 400);

  try {
    const result = await createChatFlag(parsed.input, auth.access.email);
    if (result.status === 'missing') return fail('Listing not found', 404);
    return NextResponse.json({ ok: true, href: '/admin/flags' });
  } catch {
    return fail('Could not save the flag', 500);
  }
}
