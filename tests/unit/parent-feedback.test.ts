import { describe, expect, it } from 'vitest';
import { feedbackYears, parseFeedbackDelete, parseFeedbackInput } from '@/lib/parent-feedback';

const years = [2027, 2026];
const valid = { year: 2027, answer: 'yes', tags: ['organization', 'pickup'], attended: true };

describe('parent feedback contract', () => {
  it('uses this year and last in the camp\'s own zone', () => {
    const now = new Date('2027-01-01T06:30:00Z'); // 00:30 in Austin, 23:30 Dec 31 in Denver
    expect(feedbackYears('America/Chicago', now)).toEqual([2027, 2026]);
    expect(feedbackYears('America/Denver', now)).toEqual([2026, 2025]);
  });

  it('accepts exactly the PUT shape and orders tags', () => {
    expect(parseFeedbackInput(valid, years)).toEqual({ year: 2027, answer: 'yes', tags: ['pickup', 'organization'] });
    expect(parseFeedbackInput({ ...valid, tags: [] , answer: 'no', year: 2026 }, years))
      .toEqual({ year: 2026, answer: 'no', tags: [] });
  });

  it.each([
    ['extra key', { ...valid, note: 'hi' }],
    ['child name', { ...valid, child: 'Sam' }],
    ['missing attestation', { year: 2027, answer: 'yes', tags: [] }],
    ['attested false', { ...valid, attended: false }],
    ['attested truthy string', { ...valid, attended: 'true' }],
    ['year out of window', { ...valid, year: 2025 }],
    ['future year', { ...valid, year: 2028 }],
    ['fractional year', { ...valid, year: 2026.5 }],
    ['string year', { ...valid, year: '2027' }],
    ['unknown answer', { ...valid, answer: 'YES' }],
    ['unknown tag', { ...valid, tags: ['staff'] }],
    ['duplicate tag', { ...valid, tags: ['pickup', 'pickup'] }],
    ['tags not an array', { ...valid, tags: 'pickup' }],
    ['array body', [valid]],
    ['null', null],
    ['string', 'yes'],
  ])('rejects %s', (_label, body) => {
    expect(parseFeedbackInput(body, years)).toBeNull();
  });

  it('accepts exactly { year } for DELETE', () => {
    expect(parseFeedbackDelete({ year: 2026 }, years)).toBe(2026);
    expect(parseFeedbackDelete({ year: 2025 }, years)).toBe(2025);
    expect(parseFeedbackDelete({ year: 2028 }, years)).toBeNull();
    expect(parseFeedbackDelete({ year: 2026, answer: 'yes' }, years)).toBeNull();
    expect(parseFeedbackDelete({}, years)).toBeNull();
    expect(parseFeedbackDelete(Object.assign(Object.create({ year: 2026 })), years)).toBeNull();
  });
});
