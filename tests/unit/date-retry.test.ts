import { it, expect } from 'vitest';
import { dateRetryProgram } from '@/lib/admin/date-retry';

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
