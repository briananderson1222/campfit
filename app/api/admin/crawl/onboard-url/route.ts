import { CrawlSetupError } from '@/lib/ingestion/crawl-setup';
import { validSlug } from '@kontourai/directory';
import { after, NextResponse } from 'next/server';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { requireAdminAccess } from '@/lib/admin/access';
import { discoverPrograms } from '@/lib/admin/discover-programs';

export const maxDuration = 300;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null) ?? {};
  const url: string = typeof body.url === 'string' ? body.url.trim() : '';
  const communitySlug = typeof body.communitySlug === 'string' && body.communitySlug.trim()
    ? body.communitySlug.trim()
    : 'denver';
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!validSlug(communitySlug)) return NextResponse.json({ error: 'Choose a community' }, { status: 400 });
  if (!url) return NextResponse.json({ error: 'URL required' }, { status: 400 });

  const discovery = await discoverPrograms(url, communitySlug);
  if (discovery.error !== undefined) return NextResponse.json({ error: discovery.error }, { status: discovery.status });
  const { newCampIds, outcome } = discovery;
  if (!newCampIds.length) return NextResponse.json(outcome);

  // Return the run ID once the crawl starts.
  let resolveRunId!: (id: string) => void;
  let rejectRunId!: (err: Error) => void;
  const runIdPromise = new Promise<string>((resolve, reject) => {
    resolveRunId = resolve; rejectRunId = reject;
  });

  // campfit#53 (spa-ingestion): no `fetchOptions.renderImpl` is configured here —
  // this is a Vercel serverless route, which cannot launch headless Chromium (see
  // scripts/scrape.ts's file doc). A `render: true`/`requiresRender: true` source
  // recrawled from here fails closed with traverse's typed `invalid-config`
  // FetchError instead of a crash or a silent unrendered fetch (AC6/AC7).
  const completion = runCrawlPipeline({
    triggeredBy: auth.access.email,
    trigger: 'MANUAL',
    campIds: newCampIds,
    onProgress: (event) => {
      if (event.type === 'started') resolveRunId(event.runId);
    },
  }).catch(err => {
    rejectRunId(err instanceof Error ? err : new Error(String(err)));
    console.error('[onboard-url] pipeline error:', err);
  });
  // Keep the request alive on Vercel while the client follows the run by ID.
  after(completion);

  try {
    const runId = await Promise.race([
      runIdPromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for run to start')), 5000)),
    ]);
    return NextResponse.json({ runId, ...outcome });
  } catch (err) {
    if (err instanceof CrawlSetupError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('[onboard-url] crawl start failed:', err);
    return NextResponse.json({ error: 'The crawl could not be started.' }, { status: 500 });
  }
}
