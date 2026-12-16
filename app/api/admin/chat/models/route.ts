/**
 * app/api/admin/chat/models/route.ts — models staff may pick for one admin chat request.
 *
 * GET → { models: [{ id: '<model>@<provider>', label, provider }] }. Only
 * configured, credential-available Anthropic-compatible crawler models that
 * the operator's crawler overrides allow (lib/admin/chat-models.ts). Never a
 * key, base URL or CLI runtime; no model call. Same staff as the chat, no-store.
 */
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { listChatModels, type ChatModelsResponse } from '@/lib/admin/chat-models';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  return NextResponse.json({ models: listChatModels() } satisfies ChatModelsResponse, { headers: NO_STORE });
}
