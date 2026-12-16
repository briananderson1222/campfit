import { incompleteScheduleStatus, schedulePending } from '@/lib/ingestion/schedule-response';
import { changedFormat, changedRoute, retryReviewedRoute } from '@/lib/ingestion/schedule-route';
import { dateProgram } from '@/lib/ingestion/date-programs';
import { classifyError } from './crawl-error-kind';
import type { UncrawlableCampRow } from './crawl-failure-repository';

type RetryRow = Pick<
  UncrawlableCampRow,
  | 'requiresRender'
  | 'pendingReview'
  | 'hasSeasonDates'
  | 'hasWebsite'
  | 'websiteUrl'
  | 'latestUrl'
  | 'latestError'
  | 'communitySlug'
  | 'campSlug'
  | 'campName'
>;

// The UI, API and batch job must agree before promising a model-free check.
export function dateRetryDecision(row: RetryRow, year: number, mode: 'manual' | 'scheduled' = 'scheduled') {
  if (year !== 2027) return { blocker: 'unsupportedSeason' } as const;
  if (row.pendingReview) return { blocker: 'pendingReview' } as const;
  if (row.requiresRender) return { blocker: 'browserRequired' } as const;
  if (!row.hasSeasonDates) return { blocker: 'noSeasonDates' } as const;
  if (!row.hasWebsite || !row.websiteUrl) return { blocker: 'missingWebsite' } as const;
  if (row.websiteUrl !== row.latestUrl) return { blocker: 'changedWebsite' } as const;
  // A moderator can repeat a failed capture, never accept a new route or
  // format. The worker still requires all original evidence on the new read.
  const repeatCapture =
    mode === 'manual' &&
    (row.latestError === changedRoute ||
      row.latestError === changedFormat ||
      incompleteScheduleStatus(row.latestError) !== undefined);
  const kind = classifyError(row.latestError);
  if (
    kind !== 'AMBIGUOUS_MATCH' &&
    kind !== 'NO_ITEMS' &&
    kind !== 'EXTRACTION_FAILED' &&
    row.latestError !== schedulePending &&
    !repeatCapture &&
    !retryReviewedRoute(row.websiteUrl, row.latestError)
  )
    return { blocker: 'otherFailure' } as const;
  const program = dateProgram(row.websiteUrl, row.communitySlug, row.campSlug, row.campName);
  return program ? { program, blocker: null } : ({ blocker: 'unknownProgram' } as const);
}

export function dateRetryProgram(row: RetryRow, year: number, mode: 'manual' | 'scheduled' = 'scheduled') {
  const decision = dateRetryDecision(row, year, mode);
  return decision.blocker === null ? decision.program : undefined;
}

export function manualDateRetryProgram(row: RetryRow, year: number) {
  return dateRetryProgram(row, year, 'manual');
}
