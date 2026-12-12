import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { deleteSiteHint, updateSiteHint } from '@/lib/admin/site-hint-repository';

export async function PATCH(req: Request, props: { params: Promise<{ hintId: string }> }) {
  const params = await props.params;
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  if (!body || (body.active === undefined && body.hint === undefined) ||
      (body.active !== undefined && typeof body.active !== 'boolean') ||
      (body.hint !== undefined && (typeof body.hint !== 'string' || !body.hint.trim()))) {
    return NextResponse.json({ error: 'Choose a status or enter a hint.' }, { status: 400 });
  }
  const hint = await updateSiteHint(params.hintId, body);
  return hint ? NextResponse.json(hint) : NextResponse.json({ error: 'Hint no longer exists.' }, { status: 404 });
}

export async function DELETE(_req: Request, props: { params: Promise<{ hintId: string }> }) {
  const params = await props.params;
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  await deleteSiteHint(params.hintId);
  return NextResponse.json({ ok: true });
}
