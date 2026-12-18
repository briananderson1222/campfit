import { CrawlSetupError } from '@/lib/ingestion/crawl-setup';
import { validSlug } from '@kontourai/directory';
import { after, NextResponse } from 'next/server';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { requireAdminAccess } from '@/lib/admin/access';
import { discoverPrograms } from '@/lib/admin/discover-programs';
import { cleanLink } from '@/lib/admin/link-text';
import { recentIntake, recordIntake, scoreIntake, setIntakeRun, type IntakeRecord } from '@/lib/admin/link-intake';

export const maxDuration = 300;

const QUEUED = 'The website cannot open this page without a browser. It is saved for the browser crawler, which runs each day.';

/** The record is a convenience. Losing one must never undo or fail the intake itself. */
async function remember(record: IntakeRecord): Promise<string | null> {
  try {
    return await recordIntake(record);
  } catch (error) {
    console.error('[onboard-url] could not record the link:', error instanceof Error ? error.message : error);
    return null;
  }
}

/** Recent links and how each drafted camp fared. */
export async function GET() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const rows = await recentIntake(auth.access.isAdmin ? undefined : auth.access.communities);
    return NextResponse.json({ links: rows, score: scoreIntake(rows) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not load recent links.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  // Stopped at maxDuration wherever it is. Reading the link comes out of the same time as the first crawl.
  const finishBy = Date.now() + 270_000;
  const body = await req.json().catch(() => null) ?? {};
  const typed: string = typeof body.url === 'string' ? body.url.trim() : '';
  const communitySlug = typeof body.communitySlug === 'string' && body.communitySlug.trim()
    ? body.communitySlug.trim()
    : 'denver';
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!validSlug(communitySlug)) return NextResponse.json({ error: 'Choose a community' }, { status: 400 });
  if (!typed) return NextResponse.json({ error: 'URL required' }, { status: 400 });
  // A pasted link often arrives without https:// or with a full stop after it.
  const url = cleanLink(typed) ?? typed;
  const link = { url, area: communitySlug, actor: auth.access.email };

  const discovery = await discoverPrograms(url, communitySlug);
  if (discovery.error !== undefined) {
    // Setup problems are not about the link. Everything else is worth keeping.
    if ('needsBrowser' in discovery && discovery.needsBrowser) {
      await remember({ ...link, status: 'queued', detail: discovery.error });
      return NextResponse.json({ status: 'queued', message: QUEUED, reason: discovery.error });
    }
    if (discovery.status === 422) await remember({ ...link, status: 'failed', detail: discovery.error });
    return NextResponse.json({ error: discovery.error }, { status: discovery.status });
  }
  const { newCampIds, outcome } = discovery;
  const status = newCampIds.length ? 'added' as const : 'listed' as const;
  const record = await remember({ ...link, status, provider: outcome.providerId, outcome });
  if (!newCampIds.length) return NextResponse.json({ status, ...outcome });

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
    finishBy,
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
    if (record) await setIntakeRun(record, runId).catch(() => undefined);
    return NextResponse.json({ runId, status, ...outcome });
  } catch (err) {
    if (err instanceof CrawlSetupError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('[onboard-url] crawl start failed:', err);
    return NextResponse.json({ error: 'The crawl could not be started.' }, { status: 500 });
  }
}
