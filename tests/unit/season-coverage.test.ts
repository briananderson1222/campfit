import { expect, it } from 'vitest';
import { coverageText, reviewText, seasonCoverage } from '@/lib/season-coverage';
import type { Camp } from '@/lib/types';

it('reports only sessions starting in the planning year, with each check counted once', () => {
  const camps = [
    { dataConfidence: 'VERIFIED', lastVerifiedAt: '2026-12-12', schedules: [{ id: 'a', startDate: '2027-06-02' }] },
    { dataConfidence: 'PLACEHOLDER', lastVerifiedAt: '2026-12-13', schedules: [
      { id: 'b', startDate: '2026-12-30' }, { id: 'c', startDate: '2027-03-12' },
      { id: 'd', startDate: '2027-05-02' }, { id: 'e', startDate: '2027-05-03' },
    ] },
    { dataConfidence: 'VERIFIED', lastVerifiedAt: null, schedules: [{ id: 'f', startDate: '2027-06-02' }] },
  ] as Camp[];
  const checks = new Map([['a', '2026-11-30'], ['b', '2026-12-02'], ['c', '2026-12-13'], ['e', '2026-12-12']]);
  const coverage = seasonCoverage(camps, checks, 2027);
  expect(coverage).toMatchObject({ verified: 1, ai: 2, first: '2026-12-12', last: '2026-12-13' });
  expect(coverageText(coverage)).toBe('5 sessions in 2027 across 3 camps');
  expect(reviewText(coverage)).toContain('Dates checked automatically for 2 other sessions');
  expect(reviewText(seasonCoverage(camps, checks, 2028))).toBe('');
});
