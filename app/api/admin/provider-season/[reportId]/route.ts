import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getReportCommunitySlug } from '@/lib/admin/community-access';
import { isParentRequest } from '@/lib/parent-request';
import { decideSeason } from '@/lib/provider-season-repository';

// Staff decide a provider season update: apply, reject or ask to clarify.
export async function POST(req: Request, props: { params: Promise<{ reportId: string }> }) {
  if (!isParentRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { reportId } = await props.params;
  const communitySlug = await getReportCommunitySlug(reportId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!communitySlug) return NextResponse.json({ error: 'Report not found' }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const result = await decideSeason(auth.access, reportId, {
    decision: body?.decision,
    note: typeof body?.note === 'string' ? body.note : '',
    version: typeof body?.version === 'string' ? body.version : '',
  });
  if ('error' in result) return NextResponse.json({ error: result.error }, { status: 409 });
  return NextResponse.json(result);
}
