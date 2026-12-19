import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getBrowserCrawl } from '@/lib/admin/browser-crawl';
import { getCampIdsCommunitySlugs } from '@/lib/admin/community-access';

export const dynamic = 'force-dynamic';

/** A crawl waiting for the browser crawler: the run reading it once it has started, or why none ran. */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const request = await getBrowserCrawl(params.id);
  if (!request) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!auth.access.isAdmin) {
    const communities = await getCampIdsCommunitySlugs(request.camps);
    if (communities.length === 0 || !communities.every((community) => auth.access.communities.includes(community))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  }
  return NextResponse.json({
    runId: request.run,
    started: request.started !== null,
    finished: request.finished !== null,
    error: request.error,
    requested: request.requested,
  });
}
