import { expect, it } from 'vitest';
import { accuracy, comparable, scoreCase, type Expected } from '@/lib/admin/eval-score';

const week = (startDate: string, endDate: string, label = 'x') => ({ label, startDate, endDate, startTime: null, endTime: null });
const expected: Expected = {
  contactPhone: { value: '720-460-0267', decision: 'applied' },
  applicationUrl: { value: 'https://portal.example/camps/49?sortBy=time', decision: 'applied' },
  registrationOpenDate: { value: '2027-01-17', decision: 'applied' },
  schedules: { value: [week('2027-06-07', '2027-06-11'), week('2027-06-14', '2027-06-18')], decision: 'applied' },
  pricing: { value: [{ label: 'Week', amount: 295, unit: 'PER_WEEK' }], decision: 'applied' },
  description: { value: 'A week of gymnastics and games.', decision: 'applied' },
  name: { value: 'Summer Camps 2027', decision: 'kept' },
  categories: { value: ['SPORTS', 'ARTS'], decision: 'kept' },
};

it('scores applied values on what was read, whatever the formatting', () => {
  const score = scoreCase(expected, {
    contactPhone: '(720) 460-0267',
    applicationUrl: 'http://www.portal.example/camps/49/',
    registrationOpenDate: '2027-01-17T00:00:00.000Z',
    // The page's own names for the same weeks, plus one the reviewer was not shown.
    schedules: [week('2027-06-14', '2027-06-18', 'Week 2'), week('2027-06-07', '2027-06-11', 'Week 1'), week('2027-06-21', '2027-06-25', 'Week 3')],
    pricing: [{ label: 'Cost: $295 per week', amount: 295, unit: 'PER_WEEK' }],
    description: 'Afternoon gymnastics camp with aerial silks.',
  });
  expect(score.fields).toMatchObject({
    contactPhone: 'match', applicationUrl: 'match', registrationOpenDate: 'match', schedules: 'match', pricing: 'match', description: 'present',
    name: 'quiet', categories: 'quiet',
  });
  expect(score).toMatchObject({ scored: 6, matched: 6, declined: 2, repeated: 0 });
  expect(accuracy(score)).toBe(1);
});

it('counts a wrong, partial or missing value against the model, and a repeated suggestion separately', () => {
  const score = scoreCase(expected, {
    contactPhone: '720-460-0268',
    schedules: [week('2027-06-07', '2027-06-11')],
    pricing: [{ label: 'Week', amount: 295, unit: 'PER_DAY' }],
    description: '',
    name: 'summer camps  2027',
    categories: ['SPORTS'],
  });
  expect(score.fields).toEqual({
    contactPhone: 'different', applicationUrl: 'missing', registrationOpenDate: 'missing', schedules: 'partial', pricing: 'different',
    description: 'missing', name: 'repeated', categories: 'changed',
  });
  expect(score).toMatchObject({ scored: 6, matched: 0, declined: 2, repeated: 1 });
  expect(accuracy(score)).toBe(0);
  // A page that could not be read at all misses every applied value.
  expect(scoreCase(expected, {})).toMatchObject({ scored: 6, matched: 0, repeated: 0 });
  expect(accuracy({ scored: 0, matched: 0 })).toBeNull();
});

it('compares values the way a person would read them', () => {
  expect(comparable('city', '  Denver ')).toBe(comparable('city', 'denver'));
  expect(comparable('campTypes', ['SUMMER_DAY', 'SLEEPAWAY'])).toBe(comparable('campTypes', ['SLEEPAWAY', 'SUMMER_DAY']));
  expect(comparable('socialLinks', { instagram: 'https://instagram.com/camp/' })).toBe(comparable('socialLinks', { instagram: 'http://www.instagram.com/camp' }));
  expect(comparable('lunchIncluded', true)).not.toBe(comparable('lunchIncluded', false));
  expect(comparable('zip', null)).toBe('');
});
