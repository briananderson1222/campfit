import { expect, it } from 'vitest';
import { campTiming, groupFindings, pageGroups, upcoming, type FindingTiming } from '@/lib/admin/catalog-priority';

const camp = (patch: Partial<Parameters<typeof campTiming>[0]> = {}): Parameters<typeof campTiming>[0] => ({
  communitySlug: 'denver', registrationStatus: 'COMING_SOON', registrationOpenDate: null, registrationOpenTime: null,
  registrationCloseDate: null, ...patch,
});

it('dates openings and sessions in the camp’s own zone and drops ended or impossible windows', () => {
  // 11:30 PM in Denver on Jan 4 is already Jan 5 in UTC; 12:30 AM Jan 5 in Austin.
  const now = new Date('2027-01-05T06:30:00Z');
  const denver = campTiming(camp({ registrationOpenDate: '2027-01-05', registrationOpenTime: '9am' }), [], now);
  expect(denver?.opens).toEqual({ date: '2027-01-05', days: 1, text: 'Opens Jan 5 · 9:00 AM MT' });
  const austin = campTiming(camp({ communitySlug: 'austin', registrationOpenDate: '2027-01-05', registrationOpenTime: '18:30' }), [], now);
  expect(austin?.opens).toEqual({ date: '2027-01-05', days: 0, text: 'Opens today · 6:30 PM CT' });
  // An unknown community has no zone, so the time is left out rather than shown in the wrong one.
  expect(campTiming(camp({ communitySlug: 'legacy', registrationOpenDate: '2027-02-01', registrationOpenTime: '9am' }), [], now)?.opens?.text)
    .toBe('Opens Feb 1');
  expect(campTiming(camp({ registrationOpenDate: '2027-01-03' }), [], now)).toBeUndefined();
  expect(campTiming(camp({ registrationOpenDate: '2027-02-01', registrationCloseDate: '2027-01-20' }), [], now)).toBeUndefined();
  expect(campTiming(camp({ registrationOpenDate: '2027-02-01', registrationStatus: 'CLOSED', registrationCloseDate: '2027-01-01' }), [], now))
    .toBeUndefined();

  const sessions = [
    { startDate: '2026-12-28', endDate: '2027-01-03' },
    { startDate: '2027-06-14', endDate: '2027-06-18' },
    { startDate: '2027-01-04', endDate: '2027-01-08' },
  ];
  expect(campTiming(camp(), sessions, now)?.session).toEqual({ date: '2027-01-04', days: 0, ongoing: true, text: 'In session' });
  expect(campTiming(camp(), sessions.slice(0, 2), now)?.session).toMatchObject({ days: 161, ongoing: false, text: 'Starts Jun 14' });
  expect(campTiming(camp(), [{ startDate: '2027-03-01', endDate: '2027-02-01' }], now)).toBeUndefined();
});

type Row = { id: string; area: string; timing?: FindingTiming; group?: { key: string; name: string } };
const soon = (days: number): FindingTiming => ({ opens: { date: 'x', days, text: 'Opens' } });

it('groups only by a linked provider in the same community and puts the soonest first', () => {
  const rows: Row[] = [
    { id: 'a', area: 'denver', group: { key: 'p1', name: 'River Arts' } },
    { id: 'b', area: 'denver' },
    { id: 'c', area: 'denver' },
    { id: 'd', area: 'denver', group: { key: 'p1', name: 'River Arts' }, timing: soon(3) },
    { id: 'a', area: 'denver', group: { key: 'p1', name: 'River Arts' } },
    { id: 'e', area: 'austin', group: { key: 'p1', name: 'River Arts' } },
    { id: 'f', area: 'denver', timing: soon(1) },
  ];
  const groups = groupFindings(rows);
  expect(groups.map((g) => g.key)).toEqual(['camp:f', 'provider:denver:p1', 'camp:b', 'camp:c', 'provider:austin:p1']);
  expect(groups[1]).toMatchObject({ name: 'River Arts', camps: 2, soon: 3 });
  expect(groups[1].findings.map((f) => f.id)).toEqual(['d', 'a', 'a']);
  expect(groups.find((g) => g.key === 'camp:b')?.name).toBeUndefined();
  expect(rows.filter(upcoming).map((r) => r.id)).toEqual(['d', 'f']);
  expect(upcoming({ timing: soon(46) })).toBe(false);

  const { page, left } = pageGroups(groups, 2);
  expect(page.map((g) => g.key)).toEqual(['camp:f', 'provider:denver:p1']);
  expect(left).toBe(3);
});
