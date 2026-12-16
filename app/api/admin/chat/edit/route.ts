import { readBounded } from '@/lib/admin/chat-body';
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { CHAT_EDIT_BODY_MAX, parseChatEditRequest } from '@/lib/admin/chat-edit';
import { commitChatEdit, previewChatEdit } from '@/lib/admin/chat-edit-repository';
import { isParentRequest } from '@/lib/parent-request';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}
function fail(error: string, status: number) {
  return reply({ error }, status);
}

const AGAIN = 'This preview is no longer current. Preview the edit again.';

// One field edit typed into the admin chat. Site admins only, same-origin
// only. A preview changes nothing on the camp; saving needs that preview's
// ticket and an explicit confirmation, and refuses a listing that changed since.
export async function POST(request: Request) {
  if (!isParentRequest(request)) return fail('Send this from CampFit', 403);
  const auth = await requireAdminAccess();
  if ('error' in auth) return fail(auth.error, auth.status);
  if (!auth.access.isAdmin) return fail('Forbidden', 403);

  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    return fail('Send JSON.', 415);
  }
  const raw = await readBounded(request, CHAT_EDIT_BODY_MAX).catch(() => null);
  if (raw === null) return fail('Request too large', 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail('Send a JSON object', 400);
  }
  const parsed = parseChatEditRequest(body);
  if ('error' in parsed) return fail(parsed.error, 400);
  const req = parsed.request;

  try {
    if (req.kind === 'preview') {
      const result = await previewChatEdit(auth.access, req);
      switch (result.status) {
        case 'ready':
          return reply({ preview: result.preview });
        case 'missing':
          return fail('Listing not found', 404);
        case 'unchanged':
          return fail('The listing already has that value.', 409);
        case 'busy':
          return fail('Too many previews. Wait a minute and try again.', 429);
        case 'forbidden':
          return fail('Forbidden', 403);
      }
    }
    const result = await commitChatEdit(auth.access, req);
    switch (result.status) {
      case 'saved':
        return reply({ ok: true, campId: req.campId, field: req.field, value: req.value });
      case 'missing':
        return fail('Listing not found', 404);
      case 'used':
        return fail('This edit was already saved or replaced.', 409);
      case 'expired':
        return fail('This preview expired. Preview the edit again.', 409);
      case 'gone':
      case 'stale':
        return fail(AGAIN, 409);
      case 'forbidden':
        return fail('Forbidden', 403);
    }
  } catch {
    return fail('Could not save the edit. Nothing was changed.', 500);
  }
  return fail('Could not save the edit. Nothing was changed.', 500);
}
