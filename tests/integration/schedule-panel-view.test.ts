// Formatting and response handling. Interactive controls are exercised in admin-controls.test.tsx.
import { BATCH_SIZES, isBatchSize } from '@/lib/admin/batch-sizes';
import { describe, expect, it } from 'vitest';

import {
  BATCH_SIZE_OPTIONS,
  PRIORITY_COPY,
  priorityLabel,
  formatUtcTimestamp,
  describeLastRun,
  describeNextRun,
  classifyScheduleLoad,
  type ScheduleLastRun,
  type ScheduleResponse,
} from '@/app/admin/crawls/schedule-panel-view';

describe('BATCH_SIZE_OPTIONS / PRIORITY_COPY — matches the route\'s own server-side ceilings', () => {
  it('offers exactly the batch sizes the admin route and the planner accept', () => {
    expect(BATCH_SIZE_OPTIONS).toEqual([5, 10, 25]);
    expect(BATCH_SIZE_OPTIONS).toBe(BATCH_SIZES);
    expect([5, 10, 25, 20, 50, '10', null].map(isBatchSize)).toEqual([true, true, true, false, false, false, false]);
  });

  it('covers exactly the cron-automation priority vocabulary (stale, never_crawled)', () => {
    expect(Object.keys(PRIORITY_COPY).sort()).toEqual(['never_crawled', 'stale']);
  });

  it('priorityLabel reuses crawl-modal.tsx\'s existing copy verbatim', () => {
    expect(priorityLabel('stale')).toBe('Highest priority');
    expect(priorityLabel('never_crawled')).toBe('Never Crawled');
  });
});

describe('formatUtcTimestamp', () => {
  it('formats an ISO timestamp in UTC, not the local test-runner timezone', () => {
    const label = formatUtcTimestamp('2026-07-08T09:00:00.000Z');
    expect(label).toContain('2026');
    expect(label).toContain('9:00');
    expect(label).toMatch(/UTC|GMT/);
  });
});

describe('describeLastRun', () => {
  it('reports "No scheduled run yet" when there is no last run', () => {
    expect(describeLastRun(null)).toBe('No scheduled run yet');
  });

  it('includes status, processed/total camps, and the started-at timestamp', () => {
    const lastRun: ScheduleLastRun = {
      id: 'run-1',
      status: 'COMPLETED',
      startedAt: '2026-07-06T09:00:00.000Z',
      completedAt: '2026-07-06T09:05:00.000Z',
      processedCamps: 5,
      totalCamps: 5,
      errorCount: 0,
    };
    const text = describeLastRun(lastRun);
    expect(text).toContain('COMPLETED');
    expect(text).toContain('5/5 camps');
    expect(text).not.toContain('error');
    expect(text).toContain('2026');
  });

  it('surfaces a non-zero error count, pluralized correctly', () => {
    const base: ScheduleLastRun = {
      id: 'run-2', status: 'FAILED', startedAt: '2026-07-06T09:00:00.000Z',
      completedAt: null, processedCamps: 2, totalCamps: 5, errorCount: 1,
    };
    expect(describeLastRun(base)).toContain(', 1 error');
    expect(describeLastRun({ ...base, errorCount: 3 })).toContain(', 3 errors');
  });

  it('reports "no camps" when totalCamps is 0 (matches the crawl-monitor card\'s own zero-camp copy convention)', () => {
    const lastRun: ScheduleLastRun = {
      id: 'run-3', status: 'FAILED', startedAt: '2026-07-06T09:00:00.000Z',
      completedAt: '2026-07-06T09:01:00.000Z', processedCamps: 0, totalCamps: 0, errorCount: 0,
    };
    expect(describeLastRun(lastRun)).toContain('no camps');
  });
});

describe('describeNextRun', () => {
  it('reports "Scheduling is disabled" when the schedule is off, regardless of the computed next-run timestamp', () => {
    expect(describeNextRun('2026-07-08T09:00:00.000Z', false)).toBe('Scheduling is disabled');
  });

  it('reports the formatted next-run timestamp when enabled', () => {
    const text = describeNextRun('2026-07-08T09:00:00.000Z', true);
    expect(text).toContain('Next run');
    expect(text).toContain('2026');
  });
});


describe('classifyScheduleLoad — campfit#92 code review HIGH fix (initial-load GET classification)', () => {
  const readyBody: ScheduleResponse = {
    schedule: { id: 'default', enabled: true, priority: 'stale', batchSize: 5, updatedAt: '2026-07-06T00:00:00.000Z', updatedBy: null },
    lastRun: null,
    nextRun: '2026-07-08T09:00:00.000Z',
  };

  it('ok: classifies a 2xx JSON body as ready data (never wrapped/re-shaped)', () => {
    const result = classifyScheduleLoad({ kind: 'ok', body: readyBody });
    expect(result).toEqual({ status: 'ready', data: readyBody });
  });

  it('non-ok: classifies a non-2xx response as an error, using the body\'s own {error} message — never passed through as ready data', () => {
    const result = classifyScheduleLoad({ kind: 'http-error', status: 403, body: { error: 'Forbidden' } });
    expect(result).toEqual({ status: 'error', message: 'Forbidden' });
  });

  it('non-ok: falls back to a status-coded message when the error body has no {error} string (e.g. an HTML 500 page parsed as null)', () => {
    const result = classifyScheduleLoad({ kind: 'http-error', status: 500, body: null });
    expect(result).toEqual({ status: 'error', message: 'Failed to load schedule (status 500)' });
  });

  it('non-ok: ignores a non-string {error} field and falls back to the generic status message', () => {
    const result = classifyScheduleLoad({ kind: 'http-error', status: 400, body: { error: 42 } });
    expect(result).toEqual({ status: 'error', message: 'Failed to load schedule (status 400)' });
  });

  it('reject: classifies a network-level fetch rejection as a reachable error state (not stuck on loading forever)', () => {
    const result = classifyScheduleLoad({ kind: 'network-error' });
    expect(result).toEqual({ status: 'error', message: 'Failed to load schedule' });
  });
});
