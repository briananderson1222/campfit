import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCrawlPreviewCampsByIds } from '@/lib/admin/crawl-repository';
import { getCampIdsCommunitySlugs } from '@/lib/admin/community-access';
import { queueStaffCrawl } from '@/lib/admin/staff-crawl';

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!Array.isArray(body?.campIds) || !body.campIds.length ||
      body.campIds.some((id: unknown) => typeof id !== 'string' || !id.trim())) {
    return NextResponse.json({ error: 'Select at least one camp.' }, { status: 400 });
  }
  const campIds = [...new Set<string>(body.campIds)];
  const model: string | undefined = typeof body.model === 'string' ? body.model : undefined;
  const discover: boolean = body.discover === true;
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const communities = await getCampIdsCommunitySlugs(campIds);
  if (!auth.access.isAdmin && (!communities.length || !communities.every(slug => auth.access.communities.includes(slug)))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const available = await getCrawlPreviewCampsByIds(campIds, auth.access.isAdmin ? null : auth.access.communities);
  if (!communities.length || available.length !== campIds.length) {
    return NextResponse.json({ error: 'A selected camp is no longer available. Refresh the preview.' }, { status: 409 });
  }
  const waiting = await queueStaffCrawl({
    campIds, actor: auth.access.email,
    options: { ...(model ? { model } : {}), ...(discover ? { discover } : {}), ...(body.dueOnly === true ? { dueOnly: true } : {}) },
  });
  return NextResponse.json({ waiting }, { status: 202 });
}
