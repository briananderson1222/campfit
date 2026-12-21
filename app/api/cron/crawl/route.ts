// Authenticated fallback for hosts without GitHub Actions. CampFit schedules
// only scrape.yml so the daily runner can render browser-dependent sources.
// Keep eligibility identical and await completion within the request.
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { getSchedule } from '@/lib/admin/schedule-repository';
import { factTargets, scheduledTargets } from '@/lib/admin/refresh-plan';
import { CrawlSchemaOutdatedError, recordUnstartedCrawlFailure } from '@/lib/admin/crawl-repository';

export const maxDuration = 300; // same ceiling as the five existing re-crawl routes

function isAuthorizedCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error('[cron/crawl] CRON_SECRET is not set — refusing all requests (fail closed)');
    return false;
  }

  const authHeader = request.headers.get('authorization') ?? '';
  const expected = `Bearer ${secret}`;

  const actual = Buffer.from(authHeader);
  const expectedBuf = Buffer.from(expected);
  if (actual.length !== expectedBuf.length) return false;

  return timingSafeEqual(actual, expectedBuf);
}

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const schedule = await getSchedule();
    if (!schedule.enabled) {
      return NextResponse.json({ ran: false, reason: 'disabled' });
    }

    const candidates = await scheduledTargets({priority:schedule.priority, batchSize:schedule.batchSize, plannedCents:schedule.plannedCents});
    if (!candidates.length) return NextResponse.json({ ran: false, reason: 'nothing_due' });
    const campIds = candidates.map((c) => c.id);
    const dateIds = new Set(candidates.filter(c => c.dateOnly).map(c => c.id));
    // Early rechecks ask only for their expired facts, on the planned URL.
    const factRechecks = factTargets(candidates);

    // campfit#53 (spa-ingestion): no `fetchOptions.renderImpl` is configured here —
    // this is a Vercel serverless route, which cannot launch headless Chromium (see
    // scripts/scrape.ts's file doc). A `render: true`/`requiresRender: true` source
    // recrawled from here fails closed with traverse's typed `invalid-config`
    // FetchError instead of a crash or a silent unrendered fetch (AC6/AC7).
    const run = await runCrawlPipeline({
    // Stopped at maxDuration wherever it is: leave time to log what was not reached.
    finishBy: Date.now() + 270_000,
      campIds,
      ...(dateIds.size ? {
        dateChecks: { ids: dateIds, captures: new Map() },
        retryUrls: new Map(candidates.map(c => [c.id, c.websiteUrl])),
      } : {}),
      ...(factRechecks.size ? { factRechecks } : {}),
      triggeredBy: 'cron:scheduled-crawl',
      dueOnly: true,
      trigger: 'SCHEDULED',
      limit: schedule.batchSize,
    });

    return NextResponse.json({
      ran: true,
      runId: run.id,
      status: run.status,
      processedCamps: run.processedCamps,
      errorCount: run.errorCount,
      newProposals: run.newProposals,
    });
  } catch (err) {
    console.error('[cron/crawl] scheduled crawl failed:', err);
    // Candidate selection failed before any run existed. Leave a FAILED run
    // so the missing migration shows in the crawl monitor. (The pipeline
    // records its own when it is the one that hits this.)
    if (err instanceof CrawlSchemaOutdatedError && !err.recorded) {
      await recordUnstartedCrawlFailure({ triggeredBy: 'cron:scheduled-crawl', trigger: 'SCHEDULED', error: err.message });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Scheduled crawl failed' },
      { status: 500 },
    );
  }
}
