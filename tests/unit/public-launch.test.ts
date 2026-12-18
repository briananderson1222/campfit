import { expect, it } from 'vitest';
import { authReturnPath } from '@/lib/auth-return-path';
import { exclusiveEndDate } from '@/lib/calendar-dates';
import { summerWeeks, summerYear, scheduledInWeek, type CampSchedule } from '@/lib/types';

it('keeps internal deep links through sign in', () => {
  expect(authReturnPath('/admin/changes?tab=corrections')).toBe('/admin/changes?tab=corrections');
  for (const next of [null, '//other.example', '/..//other.example', 'https://other.example']) {
    expect(authReturnPath(next)).toBe('/dashboard');
  }
});

it('switches summers in September in Denver and includes partial and multiweek sessions', () => {
  expect(summerYear(new Date('2026-09-01T05:59Z'))).toBe(2026);
  expect(summerYear(new Date('2026-09-01T06:00Z'))).toBe(2027);
  const weeks = summerWeeks(2027);
  expect(weeks[0].start).toBe('2027-05-31');
  const session = { startDate: '2027-06-08', endDate: '2027-06-18' } as CampSchedule;
  expect(
    weeks.filter((week) => scheduledInWeek({ schedules: [session, session] }, week)).map((w) => w.start),
  ).toEqual(['2027-06-07', '2027-06-14']);
  expect(exclusiveEndDate('2027-12-30', '2027-12-31')).toBe('20280101');
  expect(exclusiveEndDate('2028-02-28')).toBe('20280229');
});
