import { it, expect } from 'vitest';
import { dateRetryDecision, dateRetryProgram } from '@/lib/admin/date-retry';

it('offers model-free checks only for supported, unchanged, dated programs with no open review', () => {
  const url = 'https://campchiefouray.org/Summer-Camps-Programs/Availability-Registration';
  const row = {
    campId: 'id',
    campName: 'Camp Chief Ouray • Day Camp',
    campSlug: 'camp-chief-ouray-day-camp',
    communitySlug: 'denver',
    isPublic: true,
    hasSeasonDates: true,
    pendingReview: false,
    hasWebsite: true,
    websiteUrl: url,
    latestUrl: url,
    requiresRender: false,
    latestError: 'traverse-recrawl:no-items',
    latestRunId: 'run',
    failureCount: 1,
    latestStartedAt: '',
  };
  expect(dateRetryProgram(row, 2027)?.heading).toBe('Day Camp');
  expect(
    dateRetryProgram({ ...row, latestError: 'traverse-recrawl:ambiguous-multi-item' }, 2027),
  ).toBeTruthy();
  expect(dateRetryProgram({ ...row, latestError: 'no usable answer' }, 2027)).toBeTruthy();
  expect(dateRetryProgram(row, 2028)).toBeUndefined();
  for (const change of [
    { pendingReview: true },
    { latestError: 'review-preserved: protected' },
    { requiresRender: true },
    { hasSeasonDates: false },
    { websiteUrl: url + '/' },
    { latestUrl: null },
    { hasWebsite: false },
    { campName: 'Another program' },
    { communitySlug: 'boulder' },
    { latestError: 'timeout' },
  ])
    expect(dateRetryProgram({ ...row, ...change }, 2027)).toBeUndefined();
});

it('only recovers the original URL guard for a reviewed provider journey', () => {
  const url = 'https://artgaragedenver.com/summer-camp';
  const row = {
    campName: 'The Art Garage • Summer Art Camps',
    campSlug: 'art-garage',
    communitySlug: 'denver',
    hasSeasonDates: true,
    pendingReview: false,
    requiresRender: false,
    hasWebsite: true,
    websiteUrl: url,
    latestUrl: url,
    latestError: 'traverse-recrawl:program-mismatch: Check the provider URL and page format.',
  };
  expect(dateRetryProgram(row, 2027)?.heading).toBe(row.campName);
  expect(
    dateRetryProgram({ ...row, campName: '  The Art  Garage • Summer Art Camps\n' }, 2027)?.heading,
  ).toBe(row.campName);
  expect(dateRetryProgram({ ...row, campName: row.campName + ' West' }, 2027)).toBeUndefined();
  expect(dateRetryDecision({ ...row, requiresRender: true }, 2027).blocker).toBe('browserRequired');
  expect(dateRetryDecision({ ...row, pendingReview: true }, 2027).blocker).toBe('pendingReview');
  for (const change of [
    { pendingReview: true },
    { requiresRender: true },
    { latestUrl: url + '/' },
    { latestError: 'traverse-recrawl:program-mismatch: sessions 1/2/0/0' },
    { latestError: 'traverse-recrawl:program-mismatch: Schedule page moved.' },
    { latestError: 'traverse-recrawl:program-mismatch: Schedule format or document integrity changed.' },
    { campName: 'New Camp' },
  ])
    expect(dateRetryProgram({ ...row, ...change }, 2027)).toBeUndefined();
});

it('allows a deliberate capture retry while keeping route and document failures out of scheduled batches', async () => {
  const { incompleteScheduleError } = await import('@/lib/ingestion/schedule-response');
  const { changedRoute, changedFormat } = await import('@/lib/ingestion/schedule-route');
  const { scheduleIssue } = await import('@/lib/admin/program-match-issue');
  const { manualDateRetryProgram } = await import('@/lib/admin/date-retry');
  const websiteUrl = 'https://curiousjane.fun/colorado/';
  const incomplete = [204, 205, 206].map((status) => {
    const error = incompleteScheduleError(status)!;
    expect(scheduleIssue(error)?.label).toBe(status === 206 ? 'Partial response' : 'Empty response');
    expect(scheduleIssue(error)?.detail).toContain('HTTP ' + status);
    return error;
  });
  for (const latestError of [changedRoute, changedFormat, ...incomplete]) {
    const row = {
      latestError,
      websiteUrl,
      latestUrl: websiteUrl,
      communitySlug: 'denver',
      campSlug: 'curious-jane',
      campName: 'Curious Jane',
      hasSeasonDates: true,
      hasWebsite: true,
      requiresRender: false,
      pendingReview: false,
    };
    expect(dateRetryProgram(row, 2027)).toBeUndefined();
    expect(manualDateRetryProgram(row, 2027)?.reader).toBe('venues');
    for (const change of [
      { pendingReview: true },
      { requiresRender: true },
      { hasSeasonDates: false },
      { latestUrl: websiteUrl + 'other' },
      { latestError: latestError + ' extra' },
      { latestError: 'http-error: HTTP 206 from https://provider.example/' },
      { latestError: 'traverse-recrawl:program-mismatch: sessions 11/1/0/0' },
      {
        latestError:
          'traverse-recrawl:program-mismatch: Listing, dates or review changed during the check. Reload before retrying.',
      },
    ])
      expect(manualDateRetryProgram({ ...row, ...change }, 2027)).toBeUndefined();
  }
});

it('keeps a temporary 202 on the date-only path with no fallback to paid extraction', async () => {
  const { schedulePending } = await import('@/lib/ingestion/schedule-response');
  const websiteUrl = 'https://curiousjane.fun/colorado/';
  const row = {
    latestError: schedulePending,
    websiteUrl,
    latestUrl: websiteUrl,
    communitySlug: 'denver',
    campSlug: 'curious-jane',
    campName: 'Curious Jane',
    hasSeasonDates: true,
    hasWebsite: true,
    requiresRender: false,
    pendingReview: false,
  };
  expect(dateRetryProgram(row, 2027)?.reader).toBe('venues');
  expect(dateRetryProgram({ ...row, latestError: 'http-error: HTTP 403.' }, 2027)).toBeUndefined();
  expect(dateRetryProgram({ ...row, pendingReview: true }, 2027)).toBeUndefined();
});
