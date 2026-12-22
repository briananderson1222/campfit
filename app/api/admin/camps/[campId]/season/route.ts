import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { DirectoryConflict } from '@/lib/admin/directory-actions';
import { editCareHours, editSeason } from '@/lib/admin/season-editor';

export async function PATCH(req: Request, props: { params: Promise<{ campId: string }> }) {
  const { campId } = await props.params;
  const communitySlug = await getCampCommunitySlug(campId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!communitySlug) return NextResponse.json({ error: 'Camp unavailable.' }, { status: 404 });
  try {
    const body = (await req.json().catch(() => null)) ?? {};
    await (body.field === 'care' ? editCareHours : editSeason)(campId, body, auth.access.email);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof DirectoryConflict) return NextResponse.json({ error: err.message }, { status: 409 });
    return NextResponse.json({ error: 'Could not save this option.' }, { status: 500 });
  }
}
