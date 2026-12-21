/**
 * app/api/admin/crawl-schedule/route.ts — admin GET/PATCH for the singleton
 * `CrawlSchedule` row (campfit#92, Wave 2).
 *
 * Admin-only (no `allowModerator`): the schedule is a single global toggle
 * (see `lib/admin/schedule-repository.ts` / `016_crawl_schedule.sql` — no
 * `communitySlug` column, explicitly out of scope), not something scoped to
 * one moderator's community, so it follows the `requireAdminAccess()`
 * no-args admin-only precedent (`app/api/admin/site-hints/route.ts`,
 * `app/api/admin/users/route.ts`), not the `{ allowModerator: true }` one.
 *
 * `lastRun` is derived live from `CrawlRun` (never a second stored copy —
 * avoids the `#98`-class drift risk of two sources of truth); `nextRun` is
 * based on the daily GitHub Actions schedule in scrape.yml.
 */
import { budgetHistory } from '@/lib/admin/budget-history';
import { budgets, budgetSuggestions, summarizeBudgets } from '@/lib/ingestion/response-budget';
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { BATCH_SIZES, isBatchSize } from '@/lib/admin/batch-sizes';
import { getLastScheduledRun, getSchedule, updateSchedule, type CrawlSchedulePriority } from '@/lib/admin/schedule-repository';

export const dynamic = 'force-dynamic';

const CRON_HOUR_UTC = 21;

/** Cron-automation vocabulary only — matches `CrawlSchedulePriority` and the
 * plan's explicit restriction (never 'all'/'missing'/'coming_soon'/'specific'). */
const VALID_PRIORITIES: CrawlSchedulePriority[] = ['stale', 'never_crawled'];


function computeNextRun(from: Date): string {
  const next = new Date(Date.UTC(
    from.getUTCFullYear(),
    from.getUTCMonth(),
    from.getUTCDate(),
    CRON_HOUR_UTC,
    0,
    0,
    0,
  ));
  if (next.getTime() <= from.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next.toISOString();
}

export async function GET() {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const [schedule, lastRun] = await Promise.all([
    getSchedule(),
    getLastScheduledRun(),
  ]);

  return scheduleResponse(schedule, lastRun);
}

export async function PATCH(request: Request) {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return NextResponse.json({error:'Invalid settings.'},{status:400});
  const patch: {
    enabled?: boolean;
    priority?: CrawlSchedulePriority;
    batchSize?: number;
    plannedCents?: number | null;
    responseBudget?:number;
    retryModel?:'default'|'glm-5.4';
    updatedBy?: string;
  } = {};

  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') {
      return NextResponse.json({ error: 'enabled must be a boolean' }, { status: 400 });
    }
    patch.enabled = body.enabled;
  }

  if (body.priority !== undefined) {
    if (!VALID_PRIORITIES.includes(body.priority)) {
      return NextResponse.json(
        { error: `priority must be one of: ${VALID_PRIORITIES.join(', ')}` },
        { status: 400 },
      );
    }
    patch.priority = body.priority;
  }

  if (body.batchSize !== undefined) {
    if (!isBatchSize(body.batchSize)) {
      return NextResponse.json(
        { error: `batchSize must be one of: ${BATCH_SIZES.join(', ')}` },
        { status: 400 },
      );
    }
    patch.batchSize = body.batchSize;
  }

  if (body.plannedCents !== undefined) {
    if (body.plannedCents !== null && (!Number.isSafeInteger(body.plannedCents) || body.plannedCents < 0 || body.plannedCents > 100000))
      return NextResponse.json({ error: 'Use whole cents from 0 to 100,000 or clear the limit.' }, { status: 400 });
    patch.plannedCents = body.plannedCents;
  }
  if (body.responseBudget !== undefined) {
    if (!budgets.some(value=>value===body.responseBudget))
      return NextResponse.json({error:'Choose a listed response limit.'},{status:400});
    patch.responseBudget = body.responseBudget;
  }
  if (body.retryModel !== undefined) {
    if (body.retryModel !== 'default' && body.retryModel !== 'glm-5.4')
      return NextResponse.json({error:'Choose a listed retry model.'},{status:400});
    patch.retryModel = body.retryModel;
  }
  patch.updatedBy = auth.access.email;

  const schedule = await updateSchedule(patch);
  const lastRun = await getLastScheduledRun();

  return scheduleResponse(schedule, lastRun);
}

async function scheduleResponse(schedule: Awaited<ReturnType<typeof getSchedule>>, lastRun: Awaited<ReturnType<typeof getLastScheduledRun>>) {
  // A telemetry outage must not make a successful settings change look like a failure.
  const history = await budgetHistory().catch(() => null);
  return NextResponse.json({
    schedule,
    lastRun,
    nextRun: computeNextRun(new Date()),
    usage: history && summarizeBudgets(history),
    suggestions: history && budgetSuggestions(history),
    override: !!process.env.TRAVERSE_MAX_TOKENS,
    customModel: !!(process.env.TRAVERSE_MODEL || process.env.TRAVERSE_RUNTIME_PROFILES),
  });
}
