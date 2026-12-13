import { validSlug } from '@kontourai/directory';
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { updateAdminUser } from '@/lib/admin/user-repository';

export async function PATCH(request: Request, props: { params: Promise<{ userId: string }> }) {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await request.json().catch(() => null);
  const { tier, isAdmin, email, assignments } = body ?? {};
  if (tier === undefined && isAdmin === undefined && assignments === undefined) {
    return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
  }
  if ((tier !== undefined && tier !== 'FREE' && tier !== 'PREMIUM') ||
      (isAdmin !== undefined && typeof isAdmin !== 'boolean')) {
    return NextResponse.json({ error: 'Invalid tier or admin setting' }, { status: 400 });
  }

  let communities: string[] | undefined;
  if (assignments !== undefined) {
    if (!Array.isArray(assignments) || assignments.some(a =>
      typeof a?.communitySlug !== 'string' || !validSlug(a.communitySlug.trim()) ||
      (a.role !== undefined && a.role !== 'MODERATOR')
    )) {
      return NextResponse.json({ error: 'Choose valid moderator communities.' }, { status: 400 });
    }
    communities = [...new Set<string>(assignments.map(a => a.communitySlug.trim()))];
  }

  const { userId } = await props.params;
  const updated = await updateAdminUser(userId, {
    email: typeof email === 'string' ? email.trim() : '', tier, isAdmin, communities,
  }, auth.access.email);
  if (!updated) return NextResponse.json({ error: 'An email is required for a new profile.' }, { status: 400 });
  return NextResponse.json({ ok: true });
}
