import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { addCasesFromReviews, setCaseRetired } from '@/lib/admin/evals';

export const maxDuration = 120;

/** Add cases from the most recent reviews that do not have one yet. */
export async function POST() {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return NextResponse.json(await addCasesFromReviews(auth.access.email, 60));
}

/** Retire a case, or bring it back. */
export async function PATCH(request: Request) {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await request.json().catch(() => null) as { id?: unknown; retired?: unknown } | null;
  if (!body || typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/.test(body.id) || typeof body.retired !== 'boolean') {
    return NextResponse.json({ error: 'Choose a case.' }, { status: 400 });
  }
  const changed = await setCaseRetired(body.id, body.retired, auth.access.email);
  return changed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'That case already changed. Reload the page.' }, { status: 409 });
}
