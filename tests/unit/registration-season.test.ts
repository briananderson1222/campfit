import { expect, it } from 'vitest';
import { registrationSeason, registrationSeasonChoices, registrationSeasonInput, registrationSeasonLabel } from '@/lib/registration-season';
import type { Camp } from '@/lib/types';

const summer = { campType: 'SUMMER_DAY', campTypes: [] } as unknown as Camp;
const sleepaway = { campType: 'SUMMER_DAY', campTypes: ['SLEEPAWAY', 'SCHOOL_BREAK'] } as unknown as Camp;
const breaks = { campType: 'SUMMER_DAY', campTypes: ['SCHOOL_BREAK'] } as unknown as Camp;
const winter = { campType: 'WINTER_BREAK', campTypes: [] } as unknown as Camp;

it('names a season for the year it ends in, turning over in September or, for school breaks, June', () => {
  expect(['2026-08-31', '2026-09-01', '2026-12-17', '2027-08-31'].map(day => registrationSeason(day, summer))).toEqual([2026, 2027, 2027, 2027]);
  expect(registrationSeason('2026-09-01', sleepaway)).toBe(2027);
  for (const listing of [breaks, winter])
    expect(['2026-05-31', '2026-06-01', '2026-12-17', '2027-05-31', '2027-06-01'].map(day => registrationSeason(day, listing)))
      .toEqual([2026, 2027, 2027, 2027, 2028]);
});

it('labels the season the way a family would say it', () => {
  expect(registrationSeasonLabel(2027, summer)).toBe('Summer 2027');
  expect(registrationSeasonLabel(2027, breaks)).toBe('2026–27 school year');
  expect(registrationSeasonChoices(breaks, new Date('2026-12-17T19:00:00Z')).map(c => c.label))
    .toEqual(['2025–26 school year', '2026–27 school year', '2027–28 school year']);
});

it('accepts a plausible year or nothing', () => {
  expect(registrationSeasonInput('2027')).toBe(2027);
  expect(registrationSeasonInput(2028)).toBe(2028);
  expect(registrationSeasonInput('')).toBeNull();
  expect(registrationSeasonInput(null)).toBeNull();
  for (const bad of ['27', '2027.5', 1999, 2101, 2027.5, {}, 'next']) expect(registrationSeasonInput(bad)).toBeUndefined();
});
