import type { CrawlSchedule, CrawlSchedulePriority } from '@/lib/admin/schedule-repository';
import { BATCH_SIZES, isBatchSize } from '@/lib/admin/batch-sizes';

export const BATCH_SIZE_OPTIONS = BATCH_SIZES;

export const PRIORITY_COPY: Record<CrawlSchedulePriority, { label: string; description: string }> = {
  stale: {
    label: 'Highest priority',
    description: 'Prioritizes opening dates, then overdue checks. Pending reviews stay protected.',
  },
  never_crawled: {
    label: 'Never Crawled',
    description: 'Only camps without a completed crawl',
  },
};

export function priorityLabel(priority: CrawlSchedulePriority): string {
  return PRIORITY_COPY[priority]?.label ?? priority;
}

/** Minimal shape the panel needs from a `CrawlRun` row (the route's own
 * `lastRun` field, `app/api/admin/crawl-schedule/route.ts`'s
 * `getLastScheduledRun()` — a subset of `lib/admin/types.ts`'s full
 * `CrawlRun`, not a second/competing type). */
export interface ScheduleLastRun {
  id: string;
  status: string;
  startedAt: string;
  completedAt: string | null;
  processedCamps: number;
  totalCamps: number;
  errorCount: number;
}

/** Absolute UTC timestamp — matches the schedule route's own UTC-anchored
 * `nextRun` computation (`CRON_HOUR_UTC`), so last-run/next-run readouts use
 * the same timezone convention rather than mixing local + UTC. */
export function formatUtcTimestamp(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  });
}

/** "Last run" readout text — never a second stored copy of `CrawlRun`, just
 * a display-string derived from the route's live-queried `lastRun`. */
export function describeLastRun(lastRun: ScheduleLastRun | null): string {
  if (!lastRun) return 'No scheduled run yet';
  const camps = lastRun.totalCamps > 0
    ? `${lastRun.processedCamps}/${lastRun.totalCamps} camps`
    : 'no camps';
  const errors = lastRun.errorCount > 0
    ? `, ${lastRun.errorCount} error${lastRun.errorCount !== 1 ? 's' : ''}`
    : '';
  return `${lastRun.status} · ${camps}${errors} · ${formatUtcTimestamp(lastRun.startedAt)}`;
}

/** "Next run" readout text — a disabled schedule has no meaningful next run
 * (the route still computes one, but it will never fire), so the panel says
 * so explicitly rather than showing a misleading future date. */
export function describeNextRun(nextRunIso: string, enabled: boolean): string {
  if (!enabled) return 'Scheduling is disabled';
  return `Next run: ${formatUtcTimestamp(nextRunIso)}`;
}

/** Shape of `GET /api/admin/crawl-schedule`'s success-response body — the
 * panel's own `useState` shape. Lives here (not `schedule-panel.tsx`) so
 * `classifyScheduleLoad` below can be a plain, framework-free function over
 * this type without importing anything from the `'use client'` component. */
export interface ScheduleResponse {
  usage?:import('@/lib/ingestion/response-budget').Attempt[] | null;
  suggestions?: ReturnType<typeof import('@/lib/ingestion/response-budget').budgetSuggestions> | null;
  override?:boolean;
  customModel?:boolean;
  schedule: CrawlSchedule;
  lastRun: ScheduleLastRun | null;
  nextRun: string;
}

/** Discriminated outcome of the panel's initial-load GET, reduced to the
 * three shapes `classifyScheduleLoad` needs to tell apart — deliberately
 * NOT a `Response` object (so this stays fetch-free/pure and directly
 * testable): a happy-path parsed body, a non-2xx response's parsed (or
 * unparseable) body, or a network-level failure where `fetch` itself
 * rejected (no response, no body at all). */
export type ScheduleFetchOutcome =
  | { kind: 'ok'; body: unknown }
  | { kind: 'http-error'; status: number; body: unknown }
  | { kind: 'network-error' };

/** Result of classifying a `ScheduleFetchOutcome` — either the panel's
 * `state === 'ready'` data, or a `state === 'error'` message to render in
 * place of the schedule form (never both `schedule`/`error` at once, and
 * never a crash from dereferencing an error-shaped body as if it were a
 * `CrawlSchedule`). */
export type ScheduleLoadResult =
  | { status: 'ready'; data: ScheduleResponse }
  | { status: 'error'; message: string };

/** Best-effort `{ error: string }` extraction from a JSON error body (the
 * shape every admin route in this repo returns on a non-2xx response, e.g.
 * `requireAdminAccess()`'s `{ error: 'Forbidden' }` / `{ error: 'Unauthorized' }`)
 * — falls back to a generic message if the body isn't that shape (or isn't
 * parseable JSON at all, e.g. an HTML error page). */
function extractErrorMessage(body: unknown): string | null {
  if (body && typeof body === 'object' && 'error' in body) {
    const err = (body as { error?: unknown }).error;
    if (typeof err === 'string' && err.length > 0) return err;
  }
  return null;
}

/**
 * Classifies the initial-load GET's outcome into either the ready data or a
 * distinct error message — the fix for the HIGH finding in campfit#92's code
 * review: previously, a non-2xx JSON body (e.g. `403 { error: 'Forbidden' }`)
 * was passed straight to `setState`, so the panel's render immediately
 * dereferenced `schedule.enabled`/`schedule.priority` on an `undefined`
 * `schedule` and crashed. Every branch here returns a `status` the panel can
 * safely render without assuming any particular body shape survived.
 */
export function classifyScheduleLoad(outcome: ScheduleFetchOutcome): ScheduleLoadResult {
  switch (outcome.kind) {
    case 'network-error':
      return { status: 'error', message: 'Failed to load schedule' };
    case 'http-error':
      return {
        status: 'error',
        message: extractErrorMessage(outcome.body) ?? `Failed to load schedule (status ${outcome.status})`,
      };
    case 'ok': {
      const data = outcome.body as ScheduleResponse | null;
      const schedule = data?.schedule;
      if (!data || !schedule || typeof schedule.enabled !== 'boolean' ||
          !Object.hasOwn(PRIORITY_COPY, schedule.priority) ||
          !isBatchSize(schedule.batchSize) ||
          (schedule.plannedCents != null && (!Number.isSafeInteger(schedule.plannedCents) || schedule.plannedCents < 0 || schedule.plannedCents > 100000)) ||
          typeof data.nextRun !== 'string' || !Number.isFinite(Date.parse(data.nextRun))) {
        return { status: 'error', message: 'Could not confirm the crawl schedule. Reload to check the saved settings.' };
      }
      return { status: 'ready', data };
    }
  }
}
