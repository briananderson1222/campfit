import { describe, expect, it } from 'vitest';
import frontRange from '../fixtures/household/synthetic-front-range.json';
import hillCountry from '../fixtures/household/synthetic-hill-country.json';
import dps from '../../data/school-calendars/denver-dps-2026-27.json';
import aisd from '../../data/school-calendars/austin-isd-2026-27.json';
import apsGrades from '../../data/school-calendars/albuquerque-aps-2026-27-grades-1-12.json';
import apsK from '../../data/school-calendars/albuquerque-aps-2026-27-kindergarten.json';
import {
  applyAction, changedDates, eligibility, emptyHousehold, householdView, localDate, parseAction, parseCalendarFile,
  requiredCare, snapshot, uncovered,
  type Assignment, type Camper, type Household, type PlanOption, type SchoolCalendar,
} from '@/lib/household-plan';
import type { CareRules, FeeRule } from '@/lib/care-quote';
import type { CampSchedule } from '@/lib/types';

// Synthetic districts and camps only (tests/fixtures/household). Season 2031.
const calendar = (raw: unknown, id: string, revision = 1): SchoolCalendar => {
  const parsed = parseCalendarFile(raw);
  if (typeof parsed === 'string') throw new Error(parsed);
  return { ...parsed, id, revision, status: 'PUBLISHED' };
};
const FR = calendar(frontRange, 'fr-1');
const HC = calendar(hillCountry, 'hc-1');
const today = () => '2031-01-01';

const camper = (ordinal: number, patch: Partial<Camper> = {}): Camper => ({
  id: 'c' + ordinal, ordinal, age: null, grade: 3, calendar: 'fr-1', summerStart: null, summerEnd: null,
  dropOff: 8 * 60, pickup: 17 * 60, weekdays: 31, ...patch,
});
const session = (id: string, startDate: string, endDate: string, patch: Partial<CampSchedule> = {}): CampSchedule => ({
  id, label: id, startDate, endDate, startTime: '8:00 AM', endTime: '5:00 PM', earlyDropOff: null, latePickup: null, ...patch,
});
const option = (save: string, s: CampSchedule, price: number | null = 300, campId = save): PlanOption => ({
  save,
  camp: { id: campId, name: 'Camp ' + campId, campType: 'SUMMER_DAY', ageGroups: [{ id: 'g', label: 'K–8', minAge: null, maxAge: null, minGrade: 0, maxGrade: 8 }],
    pricing: price === null ? [] : [{ id: 'p-' + s.id, scheduleId: s.id, label: 'Week', amount: price, unit: 'PER_SESSION', durationWeeks: null, ageQualifier: null, discountNotes: null }] },
  session: s,
});
const assign = (c: string, o: PlanOption, status: Assignment['status'] = 'PLANNED', seen = snapshot(o.session)): Assignment =>
  ({ camper: c, save: o.save, session: o.session.id, status, seen });
const house = (patch: Partial<Household>): Household => ({ ...emptyHousehold(2031), id: 'h', ...patch });
const view = (h: Household, options: PlanOption[], calendars = [FR, HC], rules = {}) => householdView(h, calendars, options, { today, rules });
const sheet = (campId: string, fees: Partial<FeeRule>[] = []): CareRules => ({
  campId, season: 2031, revision: 1, sourceUrl: 'https://camp.example/fees', reviewedOn: '2030-12-01', closedDates: [], operatingWeekdays: [1, 2, 3, 4, 5], options: [],
  fees: fees.map((f, i) => ({ id: 'fee' + i, role: 'ANNUAL', label: 'Annual fee', amountCents: 5000, currency: 'USD', unit: 'PER_CHILD_SEASON', condition: 'REQUIRED',
    eligibility: 'ALL', careOption: null, sessions: 'ALL', validFrom: null, validTo: null, weekdays: null, creditedToTuition: false, billingKey: null, ...f })),
});
const cellOf = (v: ReturnType<typeof view>, date: string, ordinal: number) =>
  v.weeks.flatMap((w) => w.days).find((d) => d.date === date)!.cells.find((c) => c.camper.ordinal === ordinal)!;

const week = session('w1', '2031-06-09', '2031-06-13');
const thursday = session('thu', '2031-06-16', '2031-06-19');
const morning = session('am', '2031-06-09', '2031-06-13', { startTime: '8:00 AM', endTime: '12:00 PM' });

describe('district calendars', () => {
  it('reads the synthetic files and rejects what it cannot read exactly', () => {
    expect(FR.season).toBe(2031);
    expect(FR.days.map((d) => d.kind)).toEqual(['TEACHER_WORKDAY', 'CLOSED', 'EARLY_DISMISSAL', 'EARLY_DISMISSAL']);
    expect(parseCalendarFile({ ...frontRange, schoolYear: '2030-32' })).toMatch(/consecutive/);
    expect(parseCalendarFile({ ...frontRange, summerEnd: null })).toMatch(/both, or neither/);
    expect(parseCalendarFile({ ...frontRange, partial: undefined })).toMatch(/partial/);
    expect(parseCalendarFile({ ...frontRange, sourceUrl: 'http://calendar.example' })).toMatch(/https/);
    expect(parseCalendarFile({ ...frontRange, days: [{ date: '2031-06-06', kind: 'CLOSED', dismissal: '12:00' }] })).toMatch(/early dismissal only/);
    expect(parseCalendarFile({ ...frontRange, days: [{ date: '2029-06-06', kind: 'CLOSED', dismissal: null }] })).toMatch(/school year/);
    expect(parseCalendarFile({ ...frontRange, timeZone: 'Mars/Olympus' })).toMatch(/IANA/);
    // Bounds may be missing while a district has not published them.
    const unpublished = parseCalendarFile({ ...frontRange, summerStart: null, summerEnd: null });
    expect(typeof unpublished === 'object' && unpublished.summerStart).toBeNull();
  });

  it('reads the reviewed Denver pilot file as partial, with no invented dismissal time', () => {
    const parsed = parseCalendarFile(dps);
    if (typeof parsed === 'string') throw new Error(parsed);
    expect(parsed).toMatchObject({ season: 2027, summerStart: '2027-06-07', summerEnd: '2027-08-20', partial: true, timeZone: 'America/Denver' });
    expect(parsed.days.find((d) => d.date === '2027-06-04')).toEqual({ date: '2027-06-04', kind: 'EARLY_DISMISSAL', dismissal: null });
    const needs = requiredCare(camper(1, { calendar: 'dps' }), { ...parsed, id: 'dps', revision: 1, status: 'PUBLISHED' }, []);
    expect(needs.get('2027-06-04')?.window).toEqual({ start: null, end: 1020 });
    expect(needs.get('2027-01-04')?.source).toBe('workday');
    expect(needs.has('2027-08-23')).toBe(false);
  });

  it('reads the reviewed Austin file: summer from the day after the last day to the day before school, and spring break', () => {
    const parsed = parseCalendarFile(aisd);
    if (typeof parsed === 'string') throw new Error(parsed);
    expect(parsed).toMatchObject({ season: 2027, timeZone: 'America/Chicago', partial: true, summerStart: '2027-05-28', summerEnd: '2027-08-11' });
    const needs = requiredCare(camper(1, { calendar: 'aisd' }), { ...parsed, id: 'aisd', revision: 1, status: 'PUBLISHED' }, []);
    expect(needs.has('2027-05-27')).toBe(false); // last day of classes
    expect(needs.get('2027-05-28')?.source).toBe('summer');
    expect(needs.get('2027-08-11')?.source).toBe('summer');
    expect(needs.has('2027-08-12')).toBe(false); // first day of classes
    expect(['2027-03-15', '2027-03-16', '2027-03-17', '2027-03-18', '2027-03-19'].map((d) => needs.get(d)?.source)).toEqual(Array(5).fill('closed'));
    expect(needs.has('2027-03-22')).toBe(false);
  });

  it('reads the reviewed Albuquerque files: one per fall start, closures only where school was in session', () => {
    const grades = parseCalendarFile(apsGrades), k = parseCalendarFile(apsK);
    if (typeof grades === 'string') throw new Error(grades);
    if (typeof k === 'string') throw new Error(k);
    expect(grades).toMatchObject({ season: 2027, timeZone: 'America/Denver', community: 'albuquerque', partial: true, summerStart: '2027-05-28', summerEnd: '2027-08-05' });
    expect(k).toMatchObject({ season: 2027, summerStart: '2027-05-28', summerEnd: '2027-08-09', days: [] });
    // Separate districts, so both can be published at once and each name says who it is for.
    expect(grades.district).not.toBe(k.district);
    expect(grades.name).toBe('Albuquerque APS · Grades 1–12');
    expect(k.name).toBe('Albuquerque APS · Kindergarten');
    const care = (c: typeof grades, id: string) => requiredCare(camper(1, { calendar: id }), { ...c, id, revision: 1, status: 'PUBLISHED' }, []);
    const g = care(grades, 'aps'), kg = care(k, 'aps-k');
    expect(g.has('2027-05-27')).toBe(false); // last day of school
    expect(g.get('2027-05-28')?.source).toBe('summer'); // staff-only day, no students
    expect(g.get('2027-08-05')?.source).toBe('summer');
    expect(g.has('2027-08-06')).toBe(false); // grades 1–12 start
    expect(kg.get('2027-08-09')?.source).toBe('summer');
    expect(kg.has('2027-08-10')).toBe(false); // kindergarten starts
    expect(kg.has('2027-03-22')).toBe(false); // no assumption about the year before kindergarten
    expect(['2027-03-22', '2027-03-26', '2026-12-25', '2027-01-01'].map((d) => g.get(d)?.source)).toEqual(['closed', 'closed', 'closed', 'closed']);
    expect(g.get('2027-01-04')?.source).toBe('workday');
    // Virtual conference days are school days, not closures.
    expect(g.has('2027-03-29') || g.has('2027-03-30') || g.has('2026-11-23')).toBe(false);
    expect(grades.days.every((d) => new Date(d.date + 'T00:00:00Z').getUTCDay() % 6 !== 0)).toBe(true);
  });

  it('accepts a draft of only confirmed days when the next school year’s start is not published', () => {
    const draft = parseCalendarFile({ ...apsGrades, summerStart: null, summerEnd: null });
    if (typeof draft === 'string') throw new Error(draft);
    const needs = requiredCare(camper(1, { calendar: 'draft' }), { ...draft, id: 'draft', revision: 1, status: 'DRAFT' }, []);
    // No summer is assumed: only the listed closures need care.
    expect([...needs.values()].every((n) => n.source !== 'summer')).toBe(true);
    expect(needs.has('2027-06-01')).toBe(false);
    expect(needs.get('2027-03-22')?.source).toBe('closed');
    expect(parseCalendarFile({ ...apsGrades, summerEnd: null })).toMatch(/both, or neither/);
  });

  it('uses local dates in each district’s own time zone', () => {
    const late = new Date('2031-06-02T05:30:00Z');
    expect(localDate(HC.timeZone, late)).toBe('2031-06-02');
    expect(localDate(FR.timeZone, late)).toBe('2031-06-01');
    expect(localDate('Nowhere/Invalid', late)).toBe('2031-06-01');
  });
});

describe('I · required care', () => {
  it('derives summer weekdays, closures and workdays from the district, within the weekday mask', () => {
    const needs = requiredCare(camper(1), FR, []);
    expect(needs.get('2031-06-09')).toMatchObject({ source: 'summer', window: { start: 480, end: 1020 } });
    expect(needs.has('2031-06-14')).toBe(false); // Saturday
    expect(needs.get('2031-03-17')?.source).toBe('closed');
    expect(needs.get('2031-02-14')?.source).toBe('workday');
    const mwf = requiredCare(camper(1, { weekdays: 0b10101 }), FR, []);
    expect(mwf.has('2031-06-10')).toBe(false);
    expect(mwf.has('2031-06-09')).toBe(true);
  });

  it('turns a half-day closure into only the requested afternoon need', () => {
    expect(requiredCare(camper(1), FR, []).get('2031-06-06')).toMatchObject({ source: 'early', window: { start: 720, end: 1020 } });
    // Pickup before the dismissal time: nothing to cover.
    expect(requiredCare(camper(1, { pickup: 11 * 60 }), FR, []).has('2031-06-06')).toBe(false);
    // No published time: the need is there, its start unknown.
    expect(requiredCare(camper(1), FR, []).get('2031-05-23')?.window).toEqual({ start: null, end: 1020 });
  });

  it('applies overrides: none, family, travel and manual days', () => {
    const needs = requiredCare(camper(1), FR, [
      { camper: 'c1', date: '2031-06-09', kind: 'NONE', start: null, end: null },
      { camper: 'c1', date: '2031-06-10', kind: 'FAMILY', start: null, end: null },
      { camper: 'c1', date: '2031-04-04', kind: 'NEED', start: 600, end: 900 },
      { camper: 'c2', date: '2031-06-11', kind: 'NONE', start: null, end: null },
    ]);
    expect(needs.has('2031-06-09')).toBe(false);
    expect(needs.get('2031-06-10')?.outside).toBe('FAMILY');
    expect(needs.get('2031-04-04')).toMatchObject({ source: 'manual', window: { start: 600, end: 900 } });
    expect(needs.has('2031-06-11')).toBe(true);
  });

  it('uses the parent’s own dates when no district is chosen', () => {
    const needs = requiredCare(camper(1, { calendar: null, summerStart: '2031-07-07', summerEnd: '2031-07-11' }), null, []);
    expect([...needs.keys()]).toEqual(['2031-07-07', '2031-07-08', '2031-07-09', '2031-07-10', '2031-07-11']);
  });

  it('highlights changed dates after a new revision and keeps the parent’s overrides', () => {
    const next = calendar({ ...frontRange, summerStart: '2031-06-10', days: [...frontRange.days, { date: '2031-04-18', kind: 'CLOSED', dismissal: null }] }, 'fr-2', 2);
    const overrides = [{ camper: 'c1', date: '2031-03-17', kind: 'FAMILY' as const, start: null, end: null }];
    expect(changedDates(camper(1), FR, next, overrides)).toEqual(['2031-04-18', '2031-06-09']);
    const v = view(house({ campers: [camper(1)], overrides }), [], [FR, next]);
    expect(v.reviews).toEqual([expect.objectContaining({ kind: 'calendar', to: 'fr-2', changed: ['2031-04-18', '2031-06-09'] })]);
    expect(cellOf(v, '2031-03-17', 1).status).toBe('outside');
  });
});

describe('K · coverage', () => {
  it('lets two children attend the same session at twice the per-child tuition', () => {
    const o = option('s1', week);
    const v = view(house({ campers: [camper(1), camper(2)], assignments: [assign('c1', o), assign('c2', o)] }), [o]);
    // Without a reviewed care sheet the tuition is known but the total is not.
    expect(v.cost).toMatchObject({ confirmed: 0, planned: 60000, unpriced: 0, incomplete: 2, complete: false });
    const reviewed = view(house({ campers: [camper(1), camper(2)], assignments: [assign('c1', o), assign('c2', o)] }), [o], [FR], { s1: sheet('s1') });
    expect(reviewed.cost).toMatchObject({ planned: 60000, complete: true });
    expect(cellOf(v, '2031-06-09', 1).status).toBe('planned');
    expect(cellOf(v, '2031-06-09', 2).status).toBe('planned');
  });

  it('counts only registered sessions as confirmed and leaves a waitlist gap open', () => {
    const o = option('s1', week);
    const v = view(house({ campers: [camper(1), camper(2)], assignments: [assign('c1', o, 'REGISTERED'), assign('c2', o, 'WAITLISTED')] }), [o]);
    expect(cellOf(v, '2031-06-10', 1).status).toBe('covered');
    const waiting = cellOf(v, '2031-06-10', 2);
    expect(waiting.status).toBe('gap');
    expect(waiting.waitlisted).toHaveLength(1);
    expect(v.cost).toMatchObject({ confirmed: 30000, planned: 30000 });
  });

  it('leaves Friday uncovered after a Thursday-ending session', () => {
    const o = option('s1', thursday);
    const v = view(house({ campers: [camper(1)], assignments: [assign('c1', o)] }), [o]);
    expect(cellOf(v, '2031-06-19', 1).status).toBe('planned');
    expect(cellOf(v, '2031-06-20', 1).status).toBe('gap');
  });

  it('shows the uncovered afternoon of a half-day session and an aftercare hint', () => {
    const o = option('s1', morning);
    const later = option('s2', { ...morning, id: 'am2', latePickup: '5:30 PM' });
    const v = view(house({ campers: [camper(1), camper(2)], assignments: [assign('c1', o), assign('c2', later)] }), [o, later]);
    expect(cellOf(v, '2031-06-09', 1)).toMatchObject({ status: 'partial', gaps: [[720, 1020]], aftercare: false });
    expect(cellOf(v, '2031-06-09', 2).aftercare).toBe(true);
  });

  it('saves a backup without counting its cost or coverage', () => {
    const o = option('s1', week);
    const v = view(house({ campers: [camper(1)], assignments: [assign('c1', o, 'BACKUP')] }), [o]);
    expect(cellOf(v, '2031-06-09', 1)).toMatchObject({ status: 'gap', backups: [expect.anything()] });
    expect(v.cost.planned).toBe(0);
  });

  it('keeps unpriced and unknown-hour sessions visible instead of guessing', () => {
    const free = option('s1', week, null);
    const noHours = option('s2', { ...thursday, startTime: null, endTime: null });
    const v = view(house({ campers: [camper(1)], assignments: [assign('c1', free), assign('c1', noHours)] }), [free, noHours]);
    expect(v.cost).toMatchObject({ unpriced: 1, complete: false });
    expect(cellOf(v, '2031-06-16', 1).status).toBe('check');
    expect(cellOf(v, '2031-05-23', 1).status).toBe('check');
  });

  it('charges a once-per-camper fee to each sibling and a household fee once, from the shared quote', () => {
    const a = option('s1', week), b = option('s1', thursday);
    const h = house({ campers: [camper(1), camper(2)], assignments: [assign('c1', a), assign('c1', b), assign('c2', a)] });
    const perChild = view(h, [a, b], [FR], { s1: sheet('s1', [{}]) });
    // Three sessions at $300, and the $50 annual fee once for each child, not each week.
    expect(perChild.cost).toMatchObject({ planned: 90000 + 2 * 5000, complete: true });
    const household = view(h, [a, b], [FR], { s1: sheet('s1', [{ unit: 'PER_HOUSEHOLD', label: 'Family fee' }]) });
    expect(household.cost.planned).toBe(90000 + 5000);
    // Removing one child's sessions keeps the other child's fee.
    const one = view({ ...h, assignments: h.assignments.filter((x) => x.camper === 'c2') }, [a, b], [FR], { s1: sheet('s1', [{}]) });
    expect(one.cost.planned).toBe(30000 + 5000);
    // Registered alone is the confirmed part.
    const mixed = view({ ...h, assignments: [assign('c1', a, 'REGISTERED'), assign('c2', a)] }, [a], [FR], { s1: sheet('s1', [{}]) });
    expect(mixed.cost).toMatchObject({ confirmed: 35000, planned: 70000 });
  });

  it('counts reviewed late care as coverage, and never listed care without a review', () => {
    const o = option('s1', { ...morning, latePickup: '5:00 PM' });
    const h = house({ campers: [camper(1)], assignments: [assign('c1', o)] });
    expect(cellOf(view(h, [o]), '2031-06-09', 1).status).toBe('partial');
    const rules = { s1: { ...sheet('s1', [{ role: 'CARE', label: 'Aftercare', unit: 'PER_DAY', amountCents: 1000, careOption: 'late', condition: 'ELECTIVE' }]),
      options: [{ id: 'late', kind: 'LATE' as const, availability: 'OFFERED' as const, label: 'Aftercare', start: 720, end: 1020, weekdays: null, exceptDates: [], sessions: 'ALL' as const, separateEnrollment: false }] } };
    const v = view(h, [o], [FR], rules);
    expect(cellOf(v, '2031-06-09', 1).status).toBe('planned');
    expect(v.cost.planned).toBe(30000 + 5 * 1000);
  });

  it('flags an overlap within one child and simultaneous pickups at different camps across children', () => {
    const a = option('s1', week), b = option('s2', { ...week, id: 'w1b' });
    const overlap = view(house({ campers: [camper(1)], assignments: [assign('c1', a), assign('c1', b)] }), [a, b]);
    expect(cellOf(overlap, '2031-06-09', 1).overlap).toBe(true);
    expect(overlap.totals.overlaps).toBe(5);

    const pickups = house({ campers: [camper(1), camper(2)], assignments: [assign('c1', a), assign('c2', b)] });
    const june9 = (v: ReturnType<typeof view>) => v.weeks.flatMap((w) => w.days).find((d) => d.date === '2031-06-09')!;
    const day = (h: Household) => june9(view(h, [a, b]));
    expect(day(pickups).pickup).toEqual({ date: '2031-06-09', campers: [1, 2], time: 1020 });
    // Same camp: one pickup. A resolved day stays visible and stops counting.
    const same = option('s2', { ...week, id: 'w1b' }, 300, 's1');
    expect(june9(view(house({ campers: [camper(1), camper(2)], assignments: [assign('c1', a), assign('c2', same)] }), [a, same])).pickup).toBeNull();
    const resolved = view({ ...pickups, pickupsResolved: ['2031-06-09'] }, [a, b]);
    expect(june9(resolved)).toMatchObject({ resolved: true });
    expect(resolved.totals.pickups).toBe(4);
  });

  it('asks for review when a session moves, and stops once the parent keeps it', () => {
    const o = option('s1', week);
    const moved = option('s1', { ...week, startDate: '2031-06-16', endDate: '2031-06-20' });
    const h = house({ campers: [camper(1)], assignments: [assign('c1', o)] });
    const v = view(h, [moved]);
    expect(v.reviews).toEqual([expect.objectContaining({ kind: 'moved', from: expect.objectContaining({ startDate: '2031-06-09' }), to: expect.objectContaining({ startDate: '2031-06-16' }) })]);
    // Until the parent looks, the moved week is a check, never covered.
    expect(cellOf(v, '2031-06-16', 1)).toMatchObject({ status: 'check', check: ['moved'] });
    const kept = applyAction(h, { type: 'keepMoved', camper: 'c1', save: 's1', session: 'w1' }, { options: [moved], calendars: [FR], newId: () => 'x' });
    expect(view(kept, [moved]).reviews).toEqual([]);
    expect(cellOf(view(kept, [moved]), '2031-06-16', 1).status).toBe('planned');
  });

  it('never counts an archived or unsaved session and says so', () => {
    const o = option('s1', week);
    const v = view(house({ campers: [camper(1)], assignments: [assign('c1', o, 'REGISTERED')] }), []);
    expect(v.reviews).toEqual([expect.objectContaining({ kind: 'withdrawn', camper: 1 })]);
    expect(v.cost.confirmed).toBe(0);
    expect(cellOf(v, '2031-06-09', 1).status).toBe('gap');
  });

  it('prefers session grades to camp ages and keeps unknown eligibility uncertain', () => {
    const camp = { ...option('s1', week).camp, ageGroups: [{ id: 'g', label: 'all', minAge: 5, maxAge: 12, minGrade: null, maxGrade: null }] };
    const s = { ...week, minGrade: 4, maxGrade: 6 };
    expect(eligibility({ age: 8, grade: 3 }, { camp, session: s })).toBe('no');
    expect(eligibility({ age: 8, grade: 5 }, { camp, session: s })).toBe('yes');
    expect(eligibility({ age: 8, grade: null }, { camp, session: s })).toBe('unknown');
    expect(eligibility({ age: 8, grade: null }, { camp, session: week })).toBe('yes');
    expect(eligibility({ age: null, grade: null }, { camp, session: week })).toBe('unknown');
    const v = view(house({ campers: [camper(1)], assignments: [assign('c1', { save: 's1', camp, session: s })] }), [{ save: 's1', camp, session: s }]);
    expect(v.reviews.map((r) => r.kind)).toEqual(['eligibility']);
  });

  it('never turns a gap green for an ineligible camper or unknown eligibility', () => {
    const o = option('s1', { ...week, minGrade: 5, maxGrade: 6 }, 300);
    const registered = (c: Camper) => view(house({ campers: [c], assignments: [assign(c.id, o, 'REGISTERED')] }), [o]);
    expect(cellOf(registered(camper(1, { grade: 3 })), '2031-06-09', 1)).toMatchObject({ status: 'check', check: ['eligibility'] });
    expect(cellOf(registered(camper(1, { grade: null })), '2031-06-09', 1)).toMatchObject({ status: 'check', check: ['eligibility'] });
    expect(cellOf(registered(camper(1, { grade: 5 })), '2031-06-09', 1).status).toBe('covered');
    // An eligible sibling's coverage is unaffected.
    const both = view(house({ campers: [camper(1, { grade: 3 }), camper(2, { grade: 6 })], assignments: [assign('c1', o, 'REGISTERED'), assign('c2', o, 'REGISTERED')] }), [o]);
    expect([cellOf(both, '2031-06-09', 1).status, cellOf(both, '2031-06-09', 2).status]).toEqual(['check', 'covered']);
  });

  it('keeps separately enrolled care planned after registering for camp, and closed days uncovered', () => {
    const o = option('s1', morning);
    const late = { id: 'late', kind: 'LATE' as const, availability: 'OFFERED' as const, label: 'Aftercare', start: 720, end: 1020, weekdays: null, exceptDates: [], sessions: 'ALL' as const, separateEnrollment: true };
    const rules = { s1: { ...sheet('s1', [{ role: 'CARE', label: 'Aftercare', unit: 'PER_DAY', amountCents: 1000, careOption: 'late', condition: 'ELECTIVE' }]), options: [late], closedDates: ['2031-06-11'] } };
    const v = view(house({ campers: [camper(1)], assignments: [assign('c1', o, 'REGISTERED')] }), [o], [FR], rules);
    expect(cellOf(v, '2031-06-09', 1).status).toBe('planned');
    // The same care, enrolled with camp, is confirmed by registering.
    const together = { s1: { ...rules.s1, options: [{ ...late, separateEnrollment: false }] } };
    expect(cellOf(view(house({ campers: [camper(1)], assignments: [assign('c1', o, 'REGISTERED')] }), [o], [FR], together), '2031-06-09', 1).status).toBe('covered');
    // A reviewed closure inside the session covers nothing.
    expect(cellOf(v, '2031-06-11', 1)).toMatchObject({ status: 'gap', gaps: [[480, 1020]] });
    const fullDay = option('s1', week);
    const closed = view(house({ campers: [camper(1)], assignments: [assign('c1', fullDay, 'REGISTERED')] }), [fullDay], [FR], { s1: { ...sheet('s1'), closedDates: ['2031-06-11'] } });
    expect(cellOf(closed, '2031-06-11', 1).status).toBe('gap');
    expect(cellOf(closed, '2031-06-10', 1).status).toBe('covered');
  });

  it('marks family care and travel as covered from outside', () => {
    const h = house({ campers: [camper(1)], overrides: [{ camper: 'c1', date: '2031-06-11', kind: 'TRAVEL', start: null, end: null }] });
    expect(cellOf(view(h, []), '2031-06-11', 1).status).toBe('outside');
  });

  it('shows only today onwards, by the camper’s own district clock', () => {
    const v = householdView(house({ campers: [camper(1, { calendar: 'hc-1' })] }), [FR, HC], [], { today: (tz) => (tz === 'America/Chicago' ? '2031-08-04' : '2031-01-01') });
    expect(v.weeks.map((w) => w.start)).toEqual(['2031-08-04']);
  });

  it('notes campers with no dates and partial district lists', () => {
    const v = view(house({ campers: [camper(1), camper(2, { calendar: null })] }), []);
    expect(v.unset).toEqual([2]);
    expect(v.partialCalendars.map((c) => c.id)).toEqual(['fr-1']);
  });

  it('finds gaps between intervals', () => {
    expect(uncovered([480, 1020], [[540, 600], [900, 1100]])).toEqual([[480, 540], [600, 900]]);
    expect(uncovered([480, 1020], [[0, 1440]])).toEqual([]);
  });
});

describe('J · temporary changes', () => {
  const ctx = { options: [option('s1', week)], calendars: [FR, HC], newId: (() => { let n = 0; return () => 'new' + ++n; })() };
  const base = parseAction({ type: 'addCamper', camper: { age: null, grade: 2, calendar: 'fr-1', summerStart: null, summerEnd: null, dropOff: 480, pickup: 1020, weekdays: 31 } }, 2031);

  it('validates every action and never trusts free text', () => {
    expect(typeof base).toBe('object');
    expect(parseAction({ type: 'addCamper', camper: { dropOff: 600, pickup: 500, weekdays: 31 } }, 2031)).toMatch(/pickup time after/);
    expect(parseAction({ type: 'addCamper', camper: { dropOff: 480, pickup: 900, weekdays: 0 } }, 2031)).toMatch(/weekday/);
    expect(parseAction({ type: 'setOverride', camper: 'c1', date: '2033-06-01', kind: 'NONE' }, 2031)).toMatch(/season/);
    expect(parseAction({ type: 'setOverride', camper: 'c1', date: '2031-06-02', kind: 'FAMILY', start: 600, end: 700 }, 2031)).toMatch(/Only a day/);
    expect(parseAction({ type: 'assign', camper: 'c1', save: 's', session: 'x', status: 'BOOKED' }, 2031)).toMatch(/planned/);
    expect(parseAction({ type: 'rename', name: 'Ada' }, 2031)).toBe('Unknown change.');
    expect(parseAction({ type: 'addCamper', camper: { name: 'Ada', age: null, grade: null, calendar: null, summerStart: null, summerEnd: null, dropOff: 480, pickup: 900, weekdays: 31 } }, 2031))
      .not.toHaveProperty('camper.name');
  });

  it('numbers campers, removes one without touching the other, and caps the household', () => {
    if (typeof base === 'string' || base.type !== 'addCamper') throw new Error('bad');
    let h = emptyHousehold(2031);
    h = applyAction(h, base, ctx);
    h = applyAction(h, base, ctx);
    expect(h.campers.map((c) => c.ordinal)).toEqual([1, 2]);
    const [one, two] = h.campers;
    h = applyAction(h, { type: 'assign', camper: one.id, save: 's1', session: 'w1', status: 'PLANNED' }, ctx);
    h = applyAction(h, { type: 'assign', camper: two.id, save: 's1', session: 'w1', status: 'REGISTERED' }, ctx);
    h = applyAction(h, { type: 'removeCamper', id: one.id }, ctx);
    expect(h.assignments).toEqual([expect.objectContaining({ camper: two.id, status: 'REGISTERED' })]);
    h = applyAction(h, base, ctx);
    expect(h.campers.map((c) => c.ordinal).sort()).toEqual([1, 2]);
    h = applyAction(applyAction(h, base, ctx), base, ctx);
    expect(() => applyAction(h, base, ctx)).toThrow(/up to 4/);
  });

  it('refuses another season’s or a withdrawn calendar and sessions outside the season', () => {
    if (typeof base === 'string' || base.type !== 'addCamper') throw new Error('bad');
    const old = { ...FR, id: 'old', status: 'WITHDRAWN' as const };
    expect(() => applyAction(emptyHousehold(2031), { ...base, camper: { ...base.camper, calendar: 'old' } }, { ...ctx, calendars: [old] })).toThrow(/current district/);
    const h = applyAction(emptyHousehold(2031), base, ctx);
    const far = option('s9', session('far', '2035-06-04', '2035-06-08'));
    expect(() => applyAction(h, { type: 'assign', camper: h.campers[0].id, save: 's9', session: 'far', status: 'PLANNED' }, { ...ctx, options: [far] })).toThrow(/season/);
  });
});
