import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { resolveCrawlCandidates, type CrawlCandidatePriority } from '@/lib/admin/crawl-priority';
import {
  countCrawlableCampsForCommunities,
  getCrawlPreviewCampById,
  getCrawlPreviewCampsByIds,
  searchCrawlPreviewCamps,
  type CrawlPreviewCamp,
} from '@/lib/admin/crawl-repository';

export type { CrawlPreviewCamp } from '@/lib/admin/crawl-repository';

export type CrawlPriority = CrawlCandidatePriority | 'ready' | 'specific';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const priority = (url.searchParams.get('priority') ?? 'stale') as CrawlPriority;
  const limit = Number(url.searchParams.get('limit') ?? 10);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return NextResponse.json({ error: 'Choose a batch size between 1 and 100.' }, { status: 400 });
  }
  const community = url.searchParams.get('community') ?? null;
  const auth = await requireAdminAccess({ communitySlug: community, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const campId = url.searchParams.get('campId') ?? null;
  const q = url.searchParams.get('q') ?? null;
  const scopedCommunities = community ? [community] : auth.access.isAdmin ? null : auth.access.communities;

  // --- Batch lookup by IDs (for retry) ---
  const ids = url.searchParams.get('ids');
  if (ids) {
    const idList = ids.split(',').filter(Boolean);
    const camps = await getCrawlPreviewCampsByIds(idList, scopedCommunities);
    return NextResponse.json({ camps: camps as CrawlPreviewCamp[], totalCrawlable: camps.length });
  }

  // --- Single camp lookup by ID ---
  if (campId) {
    const camps = await getCrawlPreviewCampById(campId, scopedCommunities);
    const totalCrawlable = await countCrawlableCampsForCommunities(scopedCommunities);

    return NextResponse.json({
      camps: camps as CrawlPreviewCamp[],
      totalCrawlable,
    });
  }

  // --- Text search (priority=specific with q=<query>) ---
  if (priority === 'specific' && q) {
    const searchLimit = Math.min(limit, 10);
    const camps = await searchCrawlPreviewCamps(q, searchLimit, scopedCommunities);
    const totalCrawlable = await countCrawlableCampsForCommunities(scopedCommunities);

    return NextResponse.json({
      camps: camps as CrawlPreviewCamp[],
      totalCrawlable,
    });
  }

  if (!['ready', 'all', 'missing', 'never_crawled', 'coming_soon', 'stale'].includes(priority)) {
    return NextResponse.json({ error: 'Choose a crawl filter or enter a camp name.' }, { status: 400 });
  }
  const candidates = await resolveCrawlCandidates({
    priority: priority === 'ready' ? 'stale' : priority as CrawlCandidatePriority,
    dueOnly: priority === 'ready',
    limit,
    communitySlug: community || scopedCommunities,
  });

  // Total crawlable camps count
  const totalCrawlable = await countCrawlableCampsForCommunities(scopedCommunities);

  return NextResponse.json({
    camps: candidates as CrawlPreviewCamp[],
    totalCrawlable,
  });
}
