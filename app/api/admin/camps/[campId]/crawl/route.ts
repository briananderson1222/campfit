import { CrawlSetupError } from '@/lib/ingestion/crawl-setup';
import { manualDateRetryProgram } from '@/lib/admin/date-retry';
import { summerYear } from '@/lib/types';
import { after, NextResponse } from 'next/server';
import { logAndMapPublicEgressError } from '@/lib/security/public-egress-error';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { requireAdminAccess } from '@/lib/admin/access';
import { canRetryExtraction, getUncrawlableCamps } from '@/lib/admin/crawl-failure-repository';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { BROWSER_CRAWL_MESSAGE, CrawlSchemaOutdatedError, getCampCrawlTarget } from '@/lib/admin/crawl-repository';

export const maxDuration = 300;

export async function POST(req: Request, props: { params: Promise<{ campId: string }> }) {
  const params = await props.params;
  const communitySlug = await getCampCommunitySlug(params.campId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => null)) ?? {};
  const model: string | undefined = typeof body.model === 'string' ? body.model : undefined;

  const camp = await getCampCrawlTarget(params.campId);

  if (!camp) return NextResponse.json({ error: 'Camp not found' }, { status: 404 });
  if (camp.requiresRender) return NextResponse.json({ error: BROWSER_CRAWL_MESSAGE }, { status: 409 });
  if (!camp.websiteUrl) return NextResponse.json({ error: 'Add a valid camp website before crawling.' }, { status: 400 });

  // A retry from the failure queue must not supersede a proposal, even
  // when a reviewer opened it after the moderator loaded the page.
  const retry = body.failedRunId !== undefined;
  const fullRecrawl = body.fullRecrawl === true;
  if (fullRecrawl && (!retry || body.datesOnly)) {
    return NextResponse.json({ error: 'Choose a full recrawl or a date check for a current failure.' }, { status: 400 });
  }
  const version = body.replaceReview;
  if (version !== undefined && (retry || !version ||
      typeof version.id !== 'string' || typeof version.reviewSessionId !== 'string' ||
      !Number.isSafeInteger(version.expectedEventCount) || version.expectedEventCount < 0 ||
      !Array.isArray(version.appliedFields) || !version.appliedFields.every((key: unknown) => typeof key === 'string'))) {
    return NextResponse.json({ error: 'Reload the proposal before recrawling.' }, { status: 400 });
  }
  let retryExtraction = false;
  let match = false;
  if (retry) {
    const [failure] = await getUncrawlableCamps({ campId: camp.id });
    if (!failure || failure.latestRunId !== body.failedRunId || failure.pendingReview ||
        failure.websiteUrl !== body.websiteUrl || camp.websiteUrl !== body.websiteUrl) {
      return NextResponse.json({ error: 'This failure, website or review changed. Reload the queue before retrying.' }, { status: 409 });
    }
    match = !fullRecrawl && !!manualDateRetryProgram(failure, summerYear(new Date()));
    retryExtraction = !fullRecrawl && !match && canRetryExtraction(failure);
  }
  if (body.datesOnly && !match) {
    return NextResponse.json({ error: 'Program changed. Reload the failure queue.' }, { status: 409 });
  }

  let resolveRunId!: (id: string) => void;
  let rejectRunId!: (err: Error) => void;
  const runIdPromise = new Promise<string>((resolve, reject) => {
    resolveRunId = resolve;
    rejectRunId = reject;
  });

  // campfit#53 (spa-ingestion): no `fetchOptions.renderImpl` is configured here —
  // this is a Vercel serverless route, which cannot launch headless Chromium (see
  // scripts/scrape.ts's file doc). A `render: true`/`requiresRender: true` source
  // recrawled from here fails closed with traverse's typed `invalid-config`
  // FetchError instead of a crash or a silent unrendered fetch (AC6/AC7).
  const completion = runCrawlPipeline({
    // Stopped at maxDuration wherever it is: leave time to log what was not reached.
    finishBy: Date.now() + 270_000,
    triggeredBy: auth.access.email,
    trigger: 'MANUAL',
    campIds: [params.campId],
    model,
    forceExtract: !retry || fullRecrawl,
    replaceReview: version,
    retryExtraction,
    dateChecks: match ? { ids: new Set([camp.id]), captures: new Map() } : undefined,
    retryUrls: retry ? new Map([[camp.id, camp.websiteUrl]]) : undefined,
    onProgress: (event) => {
      if (event.type === 'started') resolveRunId(event.runId);
    },
  }).catch(err => {
    rejectRunId(err instanceof Error ? err : new Error(String(err)));
    console.error('[camps/crawl] pipeline error:', err);
  });
  // Keep the request alive on Vercel while the client follows the run by ID.
  after(completion);

  try {
    const runId = await Promise.race([
      runIdPromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timed out waiting for crawl to start')), 5000)
      ),
    ]);
    return NextResponse.json({ runId });
  } catch (err) {
    if (err instanceof CrawlSetupError) return NextResponse.json({ error: err.message }, { status: 503 });
    // An operator-fixable setup fault: say what to do, not "request failed".
    if (err instanceof CrawlSchemaOutdatedError) return NextResponse.json({ error: err.message }, { status: 500 });
    return NextResponse.json({ error: logAndMapPublicEgressError('[camps/crawl] failed to start:', err) }, { status: 500 });
  }
}
