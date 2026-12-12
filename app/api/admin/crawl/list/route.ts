import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getQueueSummary } from '@/lib/admin/crawl-queue';
import { getCampNamesByIds, getRecentCrawlRuns } from '@/lib/admin/crawl-repository';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const highlightId = new URL(request.url).searchParams.get('runId') ?? undefined;
  const runs = await getRecentCrawlRuns(50, auth.access.isAdmin ? undefined : auth.access.communities, highlightId);

  // Resolve campIds → camp names for targeted runs
  const allCampIds = Array.from(new Set(runs.flatMap((r: { campIds: string[] | null } | null) => r?.campIds ?? [])));
  const campNames: Record<string, string> = {};
  if (allCampIds.length > 0) {
    const camps = await getCampNamesByIds(allCampIds);
    camps.forEach((c) => { campNames[c.id] = c.name; });
  }

  const queue = await getQueueSummary(auth.access.isAdmin ? undefined : auth.access.communities).catch(() => null);
  return NextResponse.json({ runs, campNames, queue });
}
