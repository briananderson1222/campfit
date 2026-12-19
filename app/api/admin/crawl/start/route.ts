import { CrawlSetupError } from '@/lib/ingestion/crawl-setup';
import { after, NextResponse } from 'next/server';
import { logAndMapPublicEgressError } from '@/lib/security/public-egress-error';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCrawlPreviewCampsByIds } from '@/lib/admin/crawl-repository';
import { getCampIdsCommunitySlugs } from '@/lib/admin/community-access';
import { campsNeedingBrowser, queueBrowserCrawl } from '@/lib/admin/browser-crawl';

export const maxDuration = 300;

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
  // Camps whose pages need a browser go to the browser crawler on GitHub;
  // this server reads the rest.
  const needBrowser = await campsNeedingBrowser(campIds);
  const queued = needBrowser.length
    ? { ...await queueBrowserCrawl({ campIds: needBrowser, actor: auth.access.email, options: { forceExtract: false } }), count: needBrowser.length }
    : undefined;
  const readHere = campIds.filter((id) => !needBrowser.includes(id));
  if (!readHere.length) return NextResponse.json({ browser: queued }, { status: 202 });

  let resolveRunId!: (id: string) => void;
  let rejectRunId!: (err: Error) => void;
  const runIdPromise = new Promise<string>((resolve, reject) => {
    resolveRunId = resolve;
    rejectRunId = reject;
  });

  // Start pipeline — it emits 'started' event with runId synchronously at boot
  // No browser here (Vercel). Camps that need one were queued above.
  const completion = runCrawlPipeline({
    // Stopped at maxDuration wherever it is: leave time to log what was not reached.
    finishBy: Date.now() + 270_000,
    triggeredBy: auth.access.email,
    trigger: 'MANUAL',
    campIds: readHere,
    dueOnly: body.dueOnly === true,
    model,
    discover,
    onProgress: (event) => {
      if (event.type === 'started') resolveRunId(event.runId);
    },
  }).catch(err => {
    rejectRunId(err instanceof Error ? err : new Error(String(err)));
    console.error('[crawl/start] pipeline error:', err);
  });
  // Keep the request alive on Vercel while the client follows the run by ID.
  after(completion);

  // Wait for the run to be created (happens at pipeline start before any camp processing)
  try {
    const runId = await Promise.race([
      runIdPromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timed out waiting for run to start')), 5000)
      ),
    ]);
    return NextResponse.json({ runId, ...(queued ? { browser: queued } : {}) });
  } catch (err) {
    if (err instanceof CrawlSetupError) return NextResponse.json({ error: err.message }, { status: 503 });
    return NextResponse.json({ error: logAndMapPublicEgressError('[crawl/start] failed to start:', err) }, { status: 500 });
  }
}
