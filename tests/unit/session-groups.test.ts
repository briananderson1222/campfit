import { describe, expect, it } from 'vitest';
import { sessionGroups, sessionLength } from '@/lib/session-groups';
import { sessionAgesLabel, gradeName } from '@/lib/session-ages';
import { sessionRateLabel } from '@/lib/public-availability';

const s = (label: string) => ({ label });

describe('sessionGroups', () => {
  it('puts a named program under its own heading', () => {
    const groups = sessionGroups([s('Session 1'), s('SIT Program · Session 1'), s('Session 1A'), s('SIT Program · Session 2')], 'Shwayder Camp');
    expect(groups.map((g) => [g.program, g.sessions.map((x) => x.label)])).toEqual([
      [null, ['Session 1', 'Session 1A']],
      ['SIT Program', ['Session 1', 'Session 2']],
    ]);
  });

  it('leaves names alone when every session or only one shares the prefix, or it is the camp', () => {
    expect(sessionGroups([s('Moab Adventure · Grades 7th - 10th'), s('Moab Adventure · Grades 7th - 10th')], 'Moab')
      .map((g) => g.program)).toEqual([null]);
    expect(sessionGroups([s('Week 1 · Full day'), s('Week 2 · Full day'), s('Week 3')], 'Camp').map((g) => g.program)).toEqual([null]);
    expect(sessionGroups([s('Camp Elim · A'), s('Camp Elim · B'), s('Other')], 'Camp Elim').map((g) => g.program)).toEqual([null]);
  });
});

describe('sessionLength', () => {
  it('counts weeks, nights for an overnight, or days', () => {
    expect(sessionLength('2027-06-15', '2027-07-04', true)).toBe('3 weeks');
    expect(sessionLength('2027-06-15', '2027-06-27', true)).toBe('2 weeks');
    expect(sessionLength('2027-06-29', '2027-07-04', true)).toBe('1 week');
    expect(sessionLength('2027-06-29', '2027-07-02', true)).toBe('3 nights');
    expect(sessionLength('2027-06-19', '2027-06-20', true)).toBe('1 night');
    expect(sessionLength('2027-07-06', '2027-07-09', false)).toBe('4 days');
    expect(sessionLength('2027-06-07', '2027-06-11', false)).toBe('5 days');
    expect(sessionLength('2027-06-07', '2027-06-07', false)).toBeNull();
  });
});

describe('session ages and rate labels', () => {
  it('writes grades the way providers do', () => {
    expect([-1, 0, 1, 2, 3, 4, 11, 12].map(gradeName)).toEqual(['Pre-K', 'K', '1st', '2nd', '3rd', '4th', '11th', '12th']);
    expect(sessionAgesLabel({ minGrade: 5, maxGrade: 10 })).toBe('Grades 5th–10th');
    expect(sessionAgesLabel({ minGrade: 11, maxGrade: 11 })).toBe('Grade 11th');
    expect(sessionAgesLabel({ minAge: 6, maxAge: 9 })).toBe('Ages 6–9');
    expect(sessionAgesLabel({})).toBeNull();
  });

  it('names a session’s rate without repeating the session', () => {
    const session = { label: 'Session 1A', startDate: '2027-06-15' };
    expect(sessionRateLabel(session, 'Session 1A · Temple Emanuel member')).toBe('Temple Emanuel member');
    expect(sessionRateLabel(session, 'Session 1A')).toBe('');
    expect(sessionRateLabel(session, 'Session 1AB · Standard')).toBe('Session 1AB · Standard');
  });
});
