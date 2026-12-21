import { describe, expect, it } from 'vitest';
import {
  aging,
  campMissing,
  filterSeason,
  formatValue,
  fromClockInput,
  missingSummary,
  nextRegistration,
  officialLink,
  parseSeasonEdit,
  rowCounts,
  seasonReportText,
  seasonRows,
  sessionMissing,
  toClock24,
  type SeasonCamp,
  type SeasonSession,
} from '@/lib/provider-season';

const session = (id: string, over: Partial<SeasonSession> = {}): SeasonSession => ({
  id, label: 'Week ' + id, startDate: '2027-06-0' + id, endDate: '2027-06-0' + id,
  startTime: '9:00 AM', endTime: '3:00 PM', earlyDropOff: null, latePickup: null, priced: true, ...over,
});
const camp = (over: Partial<SeasonCamp> = {}): SeasonCamp => ({
  id: 'c1', name: 'Clay Camp', city: 'Denver', communitySlug: 'denver', website: 'https://clay.example/camps',
  applicationUrl: null, campType: 'SUMMER_DAY', registrationStatus: 'OPEN', registrationOpenDate: null,
  registrationCloseDate: null, sessions: [session('1'), session('2'), session('3')],
  status: { pending: false, latest: null, confirmedOn: null }, ...over,
});

describe('parseSeasonEdit', () => {
  it('accepts only valid, ordered values and normalizes times', () => {
    const parsed = parseSeasonEdit({ hours: { start: '8:30 am', end: '3:30 PM' }, pickup: { time: '5:30 PM' } });
    expect(parsed).toEqual({ edit: { hours: { start: '8:30 AM', end: '3:30 PM' }, pickup: { time: '5:30 PM' } } });
    expect(parseSeasonEdit({ hours: { start: '3:00 PM', end: '9:00 AM' } })).toHaveProperty('error');
    expect(parseSeasonEdit({ early: { time: '1:00 PM' } })).toHaveProperty('error');
    expect(parseSeasonEdit({ pickup: { time: '11:00 AM' } })).toHaveProperty('error');
    expect(parseSeasonEdit({ careFee: { care: 'late', cents: 1.5, unit: 'day' } })).toHaveProperty('error');
    expect(parseSeasonEdit({ careFee: { care: 'late', cents: 200001, unit: 'day' } })).toHaveProperty('error');
    expect(parseSeasonEdit({ deadline: { kind: 'closing', date: '2027-02-30', time: null } })).toHaveProperty('error');
    expect(parseSeasonEdit({})).toHaveProperty('error');
  });

  it('refuses unsafe official links', () => {
    expect(officialLink('https://reg.example/camp?id=4')).toBe('https://reg.example/camp?id=4');
    for (const bad of ['http://reg.example', 'https://u:p@reg.example', 'https://reg.example/#x', 'javascript:alert(1)', 'https://localhost'])
      expect(officialLink(bad)).toBeNull();
  });
});

describe('seasonRows', () => {
  it('builds before/after rows, leaves exceptions unchanged and counts real changes', () => {
    const c = camp({ sessions: [session('1'), session('2', { startTime: '8:30 AM', endTime: '3:30 PM' }), session('3')] });
    const { rows, exceptions } = seasonRows(c, new Set(['1', '2', '3']), new Set(['3']), {
      hours: { start: '8:30 AM', end: '3:30 PM' },
      link: { url: 'https://reg.example/' },
    });
    expect(exceptions).toEqual([{ id: '3', label: 'Week 3' }]);
    expect(rows.filter((r) => r.session === '3')).toEqual([]);
    expect(rows.find((r) => r.session === '1')).toMatchObject({
      field: 'hours', before: { start: '9:00 AM', end: '3:00 PM' }, after: { start: '8:30 AM', end: '3:30 PM' }, status: 'change',
    });
    expect(rows.find((r) => r.session === '2')?.status).toBe('same');
    expect(rows.find((r) => r.field === 'link')).toMatchObject({ session: null, before: null, status: 'change' });
    expect(rowCounts(rows)).toEqual({ changes: 2, sessions: 1, same: 1, invalid: 0 });
  });

  it('flags values that conflict with a session instead of submitting them', () => {
    const { rows } = seasonRows(camp(), new Set(['1']), new Set(), {
      early: { time: '9:30 AM' },
      pickup: { time: '2:00 PM' },
      deadline: { kind: 'closing', date: '2027-07-01', time: null },
    });
    expect(rows.map((r) => [r.field, r.status])).toEqual([
      ['early', 'invalid'], ['pickup', 'invalid'], ['deadline', 'invalid'],
    ]);
  });

  it('checks care times against new hours set in the same edit', () => {
    const { rows } = seasonRows(camp(), new Set(['1']), new Set(), {
      hours: { start: '10:00 AM', end: '2:00 PM' },
      pickup: { time: '2:30 PM' },
    });
    expect(rows.find((r) => r.field === 'pickup')?.status).toBe('change');
  });

  it('writes a short staff summary with exceptions and the source', () => {
    const c = camp();
    const { rows, exceptions } = seasonRows(c, new Set(['1', '2', '3']), new Set(['2']), { pickup: { time: '5:30 PM' } });
    const text = seasonReportText({ season: 2027, rows, exceptions, note: 'July 4 week ends at noon', source: 'https://clay.example/camps' });
    expect(text).toBe([
      'Season update · 2027 · 2 sessions',
      'Late pickup → 5:30 PM · Week 1, Week 3',
      'Unchanged: Week 2',
      'Note: July 4 week ends at noon',
      'Source https://clay.example/camps',
    ].join('\n'));
  });
});

describe('missing and aging details', () => {
  it('lists per-session and camp-wide gaps with the sessions they affect', () => {
    const c = camp({ registrationStatus: 'UNKNOWN', sessions: [session('1', { priced: false }), session('2', { latePickup: '5:30 PM', earlyDropOff: '7:30 AM' })] });
    expect(sessionMissing(c, c.sessions[0])).toEqual(['early', 'pickup', 'fees']);
    expect(campMissing(c)).toEqual(['deadline', 'link']);
    expect(missingSummary(c)).toEqual([
      { key: 'early', sessions: 1 }, { key: 'pickup', sessions: 1 }, { key: 'fees', sessions: 1 },
      { key: 'deadline', sessions: 2 }, { key: 'link', sessions: 2 },
    ]);
  });

  it('does not ask an overnight camp for daily hours or care', () => {
    const c = camp({ campType: 'SLEEPAWAY', sessions: [session('1', { startTime: null, endTime: null })] });
    expect(sessionMissing(c, c.sessions[0])).toEqual([]);
  });

  it('treats a confirmation older than 120 days, or none, as aging', () => {
    expect(aging(null, '2027-01-10')).toBe(true);
    expect(aging('2026-12-01', '2027-01-10')).toBe(false);
    expect(aging('2026-08-01', '2027-01-10')).toBe(true);
  });

  it('shows the next registration date still ahead', () => {
    expect(nextRegistration(camp({ registrationOpenDate: '2027-01-06', registrationCloseDate: '2027-05-01' }), '2027-01-10'))
      .toEqual({ label: 'Closes', date: '2027-05-01' });
    expect(nextRegistration(camp({ registrationOpenDate: '2026-12-01' }), '2027-01-10')).toBeNull();
  });
});

describe('filterSeason', () => {
  const camps = [
    camp(),
    camp({ id: 'c2', name: 'Boulder', city: 'Boulder', applicationUrl: 'https://reg.example/', sessions: [session('4', { startTime: null, endTime: null }), session('5')], status: { pending: true, latest: null, confirmedOn: null } }),
  ];
  it('filters by camp, location, pending review and missing field', () => {
    expect(filterSeason(camps, { city: 'Boulder' }).map((c) => c.id)).toEqual(['c2']);
    expect(filterSeason(camps, { pending: true }).map((c) => c.id)).toEqual(['c2']);
    expect(filterSeason(camps, { missing: 'hours' }).map((c) => [c.id, c.sessions.map((s) => s.id)])).toEqual([['c2', ['4']]]);
    // A camp-wide gap keeps every session of that camp.
    expect(filterSeason(camps, { missing: 'link' }).map((c) => [c.id, c.sessions.length])).toEqual([['c1', 3]]);
  });
});

it('converts between browser time inputs and the site spelling', () => {
  expect(fromClockInput('07:05')).toBe('7:05 AM');
  expect(fromClockInput('12:00')).toBe('12:00 PM');
  expect(fromClockInput('17:30')).toBe('5:30 PM');
  expect(fromClockInput('25:00')).toBe('');
  expect(toClock24('5:30 PM')).toBe('17:30');
  expect(toClock24(null)).toBeNull();
  expect(formatValue('careFee', { care: 'late', cents: 1050, unit: 'day' })).toBe('$10.50/day late care');
  expect(formatValue('deadline', { kind: 'closing', date: '2027-05-01', time: '5:00 PM' })).toBe('Closes May 1, 2027 · 5:00 PM');
});
