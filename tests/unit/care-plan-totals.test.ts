/**
 * The weekly optimizer's savings and budget claims with care quotes on
 * (roadmap F.5): final basket totals, complete quotes only.
 */
import { expect, it } from 'vitest';
import { careWeek } from '@/lib/care-plan';
import { basketTotals, DEFAULT_CARE_REQUEST, type CareQuoteListing, type CareRules } from '@/lib/care-quote';
import type { Camp, CampSchedule } from '@/lib/types';

const option = (campId: string, id: string, from: number, to: number, amount: number, chosen = false) => ({
  chosen,
  camp: {
    id: campId, campType: 'SUMMER_DAY', category: 'ARTS', registrationStatus: 'OPEN',
    pricing: [{ id: `${id}-rate`, scheduleId: id, label: 'Tuition', unit: 'PER_SESSION', amount, durationWeeks: null, ageQualifier: null, discountNotes: null }],
    ageGroups: [{ minAge: 5, maxAge: 10, minGrade: null, maxGrade: null }],
  } as unknown as Camp,
  session: { id, startDate: `2027-06-0${from}`, endDate: `2027-06-0${to}`, startTime: '9:00 AM', endTime: '4:00 PM', earlyDropOff: null, latePickup: null } as CampSchedule,
});
const sheet = (campId: string, fees: CareRules['fees'] = []): CareQuoteListing => ({
  preview: false,
  seasons: [{ campId, season: 2027, revision: 1, sourceUrl: 'https://p.example.test', reviewedOn: '2026-12-20', closedDates: [], operatingWeekdays: [1, 2, 3, 4, 5], options: [], fees }],
});
const regFee = (amountCents: number | null): CareRules['fees'][number] => ({
  id: 'reg', role: 'REGISTRATION', label: 'Registration', amountCents, currency: 'USD', unit: 'PER_SESSION', condition: 'REQUIRED',
  eligibility: 'ALL', careOption: null, sessions: 'ALL', validFrom: null, validTo: null, weekdays: null, creditedToTuition: false, billingKey: null,
});
const care = { start: 540, end: 960, days: [0, 1, 2, 3, 4], activity: 'ARTS', grade: null, age: 8, budget: 350 };
const request = { ...DEFAULT_CARE_REQUEST, dropOff: 540, pickUp: 960 };
// 2027-06-01 is a Tuesday: the week runs Tue–Sat in the optimizer's five-day frame.
const options = [option('x', 'week', 1, 5, 500, true), option('y', 'a', 1, 2, 120), option('y', 'b', 3, 5, 200)];

it('keeps the tuition-only claim without care quotes', () => {
  expect(careWeek('2027-06-01', options, care)).toMatchObject({ best: { cost: 32000 }, savings: 180, withinBudget: true });
});

it('drops a savings claim that per-session fees erase', () => {
  const totals = basketTotals({ x: sheet('x'), y: sheet('y', [regFee(25000)]) }, request);
  const result = careWeek('2027-06-01', options, care, { totals });
  expect(result.savings).toBeNull();
  expect(result.withinBudget).toBe(false);
});

it('claims savings from complete final totals only', () => {
  const complete = basketTotals({ x: sheet('x'), y: sheet('y', [regFee(1000)]) }, request);
  expect(careWeek('2027-06-01', options, care, { totals: complete }).savings).toBe(160);
  const partial = basketTotals({ x: sheet('x'), y: sheet('y', [regFee(null)]) }, request);
  expect(careWeek('2027-06-01', options, care, { totals: partial })).toMatchObject({ savings: null, withinBudget: null });
  const unquoted = basketTotals({ y: sheet('y') }, request);
  expect(careWeek('2027-06-01', options, care, { totals: unquoted }).savings).toBeNull();
});
