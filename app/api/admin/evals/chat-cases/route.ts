import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { addChatCase, addStarterCases, setChatCaseRetired } from '@/lib/admin/chat-evals';
import { EvalRequestError } from '@/lib/admin/eval-score';

/** Add one staff question, or the starter questions that are missing. Site admins only. */
export async function POST(request: Request) {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Write a question.' }, { status: 400 });
  if (body.starter === true) return NextResponse.json(await addStarterCases(auth.access.email));
  try {
    await addChatCase(body, auth.access.email);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof EvalRequestError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

/** Retire a question, or bring it back. */
export async function PATCH(request: Request) {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await request.json().catch(() => null) as { id?: unknown; retired?: unknown } | null;
  if (!body || typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/.test(body.id) || typeof body.retired !== 'boolean') {
    return NextResponse.json({ error: 'Choose a question.' }, { status: 400 });
  }
  const changed = await setChatCaseRetired(body.id, body.retired, auth.access.email);
  return changed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'That question already changed. Reload the page.' }, { status: 409 });
}
