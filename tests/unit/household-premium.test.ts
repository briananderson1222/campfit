import { describe, expect, it } from 'vitest';
import {
  emptyHousehold, householdView, snapshot,
  type Assignment, type Camper, type Household, type PlanOption, type SchoolCalendar,
} from '@/lib/household-plan';
import { householdFixes, type Signals } from '@/lib/household-premium';
import type { CampSchedule } from '@/lib/types';

// Synthetic calendar and camps only. Summer 2031: two weeks, June 9–20.
const calendar: SchoolCalendar = {
  id: 'cal', district: 'synthetic', name: 'Synthetic Schools', community: 'denver', schoolYear: '2030-31', zone: '', timeZone: 'America/Denver',
  season: 2031, revision: 1, status: 'PUBLISHED', summerStart: '2031-06-09', summerEnd: '2031-06-20', days: [], partial: false,
  sourceUrl: 'https://calendar.example', reviewedOn: '2030-12-01',
};
const camper = (ordinal: number, patch: Partial<Camper> = {}): Camper => ({
  id: 'c' + ordinal, ordinal, age: null, grade: 3, calendar: 'cal', summerStart: null, summerEnd: null,
  dropOff: 8 * 60, pickup: 17 * 60, weekdays: 31, ...patch,
});
const session = (id: string, startDate: string, endDate: string, patch: Partial<CampSchedule> = {}): CampSchedule => ({
  id, label: id, startDate, endDate, startTime: '8:00 AM', endTime: '5:00 PM', earlyDropOff: null, latePickup: null, ...patch,
});
const option = (save: string, s: CampSchedule, grades: [number, number] = [0, 8]): PlanOption => ({
  save,
  camp: { id: 'camp-' + save, name: 'Camp ' + save, campType: 'SUMMER_DAY', pricing: [],
    ageGroups: [{ id: 'g', label: 'K–8', minAge: null, maxAge: null, minGrade: grades[0], maxGrade: grades[1] }] },
  session: s,
});
const assign = (c: string, o: PlanOption, status: Assignment['status'] = 'PLANNED'): Assignment =>
  ({ camper: c, save: o.save, session: o.session.id, status, seen: snapshot(o.session) });
const house = (patch: Partial<Household>): Household => ({ ...emptyHousehold(2031), id: 'h', ...patch });
const fixes = (h: Household, options: PlanOption[], signals: Signals = {}) =>
  householdFixes(h, householdView(h, [calendar], options, { today: () => '2031-01-01' }), options, signals);

const week1 = option('a', session('a1', '2031-06-09', '2031-06-13'));
const week2 = option('b', session('b2', '2031-06-16', '2031-06-20'));
const week2Half = option('h', session('h2', '2031-06-16', '2031-06-20', { endTime: '12:00 PM' }));
const week2Unlisted = option('u', session('u2', '2031-06-16', '2031-06-20', { startTime: null, endTime: null }));
const week2Older = option('o', session('o2', '2031-06-16', '2031-06-20'), [9, 12]);

describe('householdFixes', () => {
  it('lists each camper’s open week with saved sessions that fill it, best first', () => {
    const h = house({ campers: [camper(1), camper(2, { grade: null, age: null })], assignments: [assign('c1', week1)] });
    const f = fixes(h, [week1, week2, week2Half, week2Unlisted, week2Older]);
    const c1 = f.open.filter((w) => w.camper.ordinal === 1);
    // Camper 1 is planned for week one: only week two is open.
    expect(c1.map((w) => w.week)).toEqual(['2031-06-16']);
    expect(c1[0].days).toHaveLength(5);
    // Full fit first, unlisted hours after; a half day never claims to fill a full day; grade 9–12 is left out for a 3rd grader.
    expect(c1[0].alternatives.map((a) => a.option.session.id)).toEqual(['b2', 'u2']);
    expect(c1[0].alternatives[1].fit).toBe('hours-unknown');
    // Camper 2 has no grade or age: eligibility stays unknown, never assumed.
    const c2 = f.open.find((w) => w.camper.ordinal === 2 && w.week === '2031-06-09')!;
    expect(c2.alternatives[0].option.session.id).toBe('a1');
    expect(c2.alternatives[0].eligible).toBe('unknown');
  });

  it('ranks open over not tracked over full, drops closed, and collects full sessions that can be watched', () => {
    const other = option('c', session('c2', '2031-06-16', '2031-06-20'));
    const third = option('d', session('d2', '2031-06-16', '2031-06-20'));
    const closed = option('e', session('e2', '2031-06-16', '2031-06-20'));
    const h = house({ campers: [camper(1)], assignments: [assign('c1', week1)] });
    const signals: Signals = {
      b2: { kind: 'full', watchable: true, watch: null },
      d2: { kind: 'open', watchable: true, watch: null },
      e2: { kind: 'closed', watchable: true, watch: null },
    };
    const f = fixes(h, [week1, week2, other, third, closed], signals);
    expect(f.open[0].alternatives.map((a) => [a.option.session.id, a.signal?.kind ?? null])).toEqual([['d2', 'open'], ['c2', null], ['b2', 'full']]);
    expect(f.watchable).toEqual(['b2']);
  });

  it('never offers a watch the server did not allow, or one already running', () => {
    const h = house({ campers: [camper(1)] });
    const f = fixes(h, [week1, week2], {
      a1: { kind: 'full', watchable: false, watch: null },
      b2: { kind: 'waitlist', watchable: true, watch: 'ACTIVE' },
    });
    expect(f.watchable).toEqual([]);
  });

  it('keeps waitlisted and backup sessions as alternatives, labelled, and skips what the camper already attends', () => {
    const h = house({ campers: [camper(1)], assignments: [assign('c1', week2, 'WAITLISTED'), assign('c1', week1, 'REGISTERED')] });
    const f = fixes(h, [week1, week2]);
    expect(f.open).toHaveLength(1);
    expect(f.open[0].alternatives).toHaveLength(1);
    expect(f.open[0].alternatives[0]).toMatchObject({ current: 'WAITLISTED', option: { session: { id: 'b2' } } });
  });

  it('lists overlaps and unresolved pickups across campers, and nothing when the plan is covered', () => {
    const early = option('x', session('x1', '2031-06-09', '2031-06-13', { startTime: '8:00 AM', endTime: '3:00 PM' }));
    const late = option('y', session('y1', '2031-06-09', '2031-06-13', { startTime: '9:00 AM', endTime: '5:00 PM' }));
    const other = option('z', session('z1', '2031-06-09', '2031-06-13', { startTime: '8:00 AM', endTime: '5:00 PM' }));
    const both = option('w', session('w2', '2031-06-16', '2031-06-20'));
    const h = house({
      campers: [camper(1), camper(2)],
      assignments: [assign('c1', early), assign('c1', late), assign('c2', other), assign('c1', both), assign('c2', both)],
    });
    const f = fixes(h, [early, late, other, both]);
    expect(f.open).toEqual([]);
    expect(f.clashes.filter((c) => c.kind === 'overlap')).toHaveLength(5);
    expect(f.clashes.find((c) => c.kind === 'overlap')).toMatchObject({ camper: { ordinal: 1 }, names: ['Camp x · x1', 'Camp y · y1'] });
    // Same camp in week two: one pickup, no clash. Week one: Camper 1 ends at 5 at camp y, Camper 2 at 5 at camp z.
    expect(f.clashes.filter((c) => c.kind === 'pickup').map((c) => c.date)).toEqual(['2031-06-09', '2031-06-10', '2031-06-11', '2031-06-12', '2031-06-13']);
    const resolved = fixes({ ...h, pickupsResolved: ['2031-06-09'] }, [early, late, other, both]);
    expect(resolved.clashes.filter((c) => c.kind === 'pickup')).toHaveLength(4);
  });
});
