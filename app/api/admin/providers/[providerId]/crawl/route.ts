import { queueStaffCrawl } from '@/lib/admin/staff-crawl';
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getProviderCommunitySlug } from '@/lib/admin/community-access';
import { discoverPrograms } from '@/lib/admin/discover-programs';
import { getProviderCrawlContext } from '@/lib/admin/provider-repository';

// Finding a new provider's programs reads its pages before answering.
export const maxDuration = 300;

export async function POST(req: Request, props: { params: Promise<{ providerId: string }> }) {
  const params = await props.params;
  const communitySlug = await getProviderCommunitySlug(params.providerId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => null)) ?? {};
  const discover: boolean = body.discover === true;
  const model: string | undefined = typeof body.model === 'string' ? body.model : undefined;

  // Fetch provider info (for crawlRootUrl) and its camp IDs
  const { provider, campIds } = await getProviderCrawlContext(params.providerId);

  if (!provider || !communitySlug) return NextResponse.json({ error: 'Provider not found' }, { status: 404 });
  if (campIds.length === 0 && !discover) {
    return NextResponse.json({ error: 'No crawlable camps for this provider' }, { status: 400 });
  }
  // Finding programs happens here, and this server has no browser.
  if (provider.requiresRender && !campIds.length) {
    return NextResponse.json({ error: 'This provider’s pages need a browser to find its programs. Hand its link to Add from link, which reads such pages in a browser.' }, { status: 409 });
  }

  const firstCrawl = campIds.length === 0;
  if (firstCrawl) {
    const url = provider.crawlRootUrl || provider.websiteUrl;
    if (!url) return NextResponse.json({ error: 'Add a provider website before discovering programs.' }, { status: 400 });
    const discovery = await discoverPrograms(url, communitySlug, provider.id);
    if (discovery.error !== undefined) return NextResponse.json({ error: discovery.error }, { status: discovery.status });
    if (!discovery.newCampIds.length) {
      return NextResponse.json({ error: 'All discovered programs already exist. Check their provider and website links.' }, { status: 422 });
    }
    campIds.push(...discovery.newCampIds);
  }

  const listing = provider.crawlRootUrl ?? provider.websiteUrl;
  const waiting = await queueStaffCrawl({
    campIds, actor: auth.access.email,
    options: {
      ...(model ? { model } : {}),
      ...(discover && !firstCrawl && !provider.requiresRender ? { discover } : {}),
      ...(listing ? { discoveryRoots: { [params.providerId]: listing } } : {}),
    },
  });
  return NextResponse.json({ waiting, campCount: campIds.length, discover: discover && !provider.requiresRender }, { status: 202 });
}
