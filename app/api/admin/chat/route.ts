/**
 * app/api/admin/chat/route.ts — admin operations chat.
 *
 * GET  → { available, standard, retry? }: model labels only, no model call.
 * POST → ChatResponse for { message, history?, model?, tool?, query? }.
 *        An explicit `tool` returns that live report without the model.
 *
 * Read-only: no turn writes anything. Admins and moderators (usage report
 * admin only), same-origin JSON, bounded input, per-user rate limit, no-store.
 * Conversations and errors are never logged.
 */
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import {
  CHAT_LIMITS,
  ChatAccessError,
  ChatToolError,
  answerChat,
  chatAvailability,
  parseChatRequest,
  takeChatRequest,
} from '@/lib/admin/chat';
import { isParentRequest } from '@/lib/parent-request';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export async function GET() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return json({ error: auth.error }, auth.status);
  try {
    return json(await chatAvailability());
  } catch {
    return json({ available: false, standard: 'Unavailable' });
  }
}

export async function POST(request: Request) {
  if (!isParentRequest(request)) return json({ error: 'Forbidden' }, 403);
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return json({ error: auth.error }, auth.status);

  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return json({ error: 'Send JSON.' }, 415);
  }
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > CHAT_LIMITS.bodyBytes) return json({ error: 'Request is too large.' }, 413);
  let raw: string | null;
  try {
    raw = await readBounded(request, CHAT_LIMITS.bodyBytes);
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  if (raw === null) return json({ error: 'Request is too large.' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid JSON.' }, 400);
  }
  const parsed = parseChatRequest(body);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);

  const limit = takeChatRequest(auth.access.userId);
  if (!limit.ok) {
    return json({ error: 'Too many chat requests. Try again shortly.' }, 429, { 'Retry-After': String(limit.retryAfterSeconds) });
  }

  try {
    return json(await answerChat(auth.access, parsed.request));
  } catch (error) {
    if (error instanceof ChatAccessError) return json({ error: error.message }, 403);
    if (error instanceof ChatToolError) return json({ error: error.message }, 503);
    return json({ error: 'Chat is unavailable right now.' }, 500);
  }
}

/** Read at most `max` bytes, without trusting Content-Length. Null when larger. */
async function readBounded(request: Request, max: number): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
