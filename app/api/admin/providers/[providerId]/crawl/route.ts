import { CrawlSetupError } from '@/lib/ingestion/crawl-setup';
import { queueBrowserCrawl } from '@/lib/admin/browser-crawl';
import { after, NextResponse } from 'next/server';
import { logAndMapPublicEgressError } from '@/lib/security/public-egress-error';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { requireAdminAccess } from '@/lib/admin/access';
import { getProviderCommunitySlug } from '@/lib/admin/community-access';
import { discoverPrograms } from '@/lib/admin/discover-programs';
import { getProviderCrawlContext } from '@/lib/admin/provider-repository';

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
  // This provider's pages need a browser, which this server cannot run.
  if (provider.requiresRender) {
    if (!campIds.length) {
      return NextResponse.json({ error: 'This provider’s pages need a browser to find its programs. Hand its link to Add from link, which reads such pages in a browser.' }, { status: 409 });
    }
    const browser = await queueBrowserCrawl({ campIds, actor: auth.access.email, options: { forceExtract: false } });
    return NextResponse.json({ browser: { ...browser, count: campIds.length }, campCount: campIds.length, discover: false }, { status: 202 });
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

  let resolveRunId!: (id: string) => void;
  let rejectRunId!: (err: Error) => void;
  const runIdPromise = new Promise<string>((resolve, reject) => {
    resolveRunId = resolve;
    rejectRunId = reject;
  });

  // No browser here (Vercel). A provider that needs one was queued above.
  const completion = runCrawlPipeline({
    // Stopped at maxDuration wherever it is: leave time to log what was not reached.
    finishBy: Date.now() + 270_000,
    triggeredBy: auth.access.email,
    trigger: 'MANUAL',
    campIds,
    providerDiscoveryRoots: provider?.crawlRootUrl || provider?.websiteUrl
      ? { [params.providerId]: provider.crawlRootUrl ?? provider.websiteUrl ?? '' }
      : undefined,
    model,
    discover: discover && !firstCrawl,
    onProgress: (event) => {
      if (event.type === 'started') resolveRunId(event.runId);
    },
  }).catch(err => {
    rejectRunId(err instanceof Error ? err : new Error(String(err)));
    console.error('[providers/crawl] pipeline error:', err);
  });
  // Keep the request alive on Vercel while the client follows the run by ID.
  after(completion);

  try {
    const runId = await Promise.race([
      runIdPromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timed out waiting for run to start')), 5000)
      ),
    ]);
    return NextResponse.json({ runId, campCount: campIds.length, discover });
  } catch (err) {
    if (err instanceof CrawlSetupError) return NextResponse.json({ error: err.message }, { status: 503 });
    return NextResponse.json({ error: logAndMapPublicEgressError('[providers/crawl] failed to start:', err) }, { status: 500 });
  }
}
