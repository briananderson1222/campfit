import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getReportCommunitySlug } from '@/lib/admin/community-access';
import { updateCampReportReview } from '@/lib/admin/report-repository';

export async function PATCH(req: Request, props: { params: Promise<{ reportId: string }> }) {
  const params = await props.params;
  const communitySlug = await getReportCommunitySlug(params.reportId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => ({}));
  if (!communitySlug) return NextResponse.json({ error: 'Report not found' }, { status: 404 });
  const status = body?.status;
  if (status !== 'REVIEWED' && status !== 'DISMISSED') {
    return NextResponse.json({ error: 'Choose reviewed or dismissed.' }, { status: 400 });
  }
  const adminNotes = typeof body.adminNotes === 'string' ? body.adminNotes.trim() || null : null;

  const rowCount = await updateCampReportReview(params.reportId, status, adminNotes, auth.access.userId);

  if (!rowCount) return NextResponse.json({ error: 'This correction is no longer pending. Reload the queue.' }, { status: 409 });
  return NextResponse.json({ ok: true, status });
}
