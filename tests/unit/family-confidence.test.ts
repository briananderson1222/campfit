import { describe, expect, it } from 'vitest';
import {
  confirmSummary, daysSince, dateCheckStale, familyConfidence, type ConfidenceInput,
} from '@/lib/family-confidence';

const today = '2026-12-16';
const year = 2027;
const base: ConfidenceInput = {
  dataConfidence: 'PLACEHOLDER',
  lastVerifiedAt: null,
  registrationStatus: 'OPEN',
  schedules: [{ id: 'a', startDate: '2027-06-07' }, { id: 'b', startDate: '2027-06-14' }],
  ageGroups: [{}],
  pricing: [{}],
};
const keys = (camp: ConfidenceInput) => familyConfidence(camp, { today, year }).confirm.map((item) => item.key);

describe('familyConfidence', () => {
  it('credits only a dated staff rollup as verification and still asks about open spots', () => {
    const result = familyConfidence({ ...base, dataConfidence: 'VERIFIED', lastVerifiedAt: '2026-11-20T00:00:00Z' }, { today, year });
    expect(result.verified).toBe(true);
    expect(result.checked).toEqual(['Staff verified the listing and session details in Nov 2026.']);
    expect(result.confirm.map((item) => item.key)).toEqual(['spots']);
  });

  it('flags an old staff verification for a recheck without dropping it', () => {
    const result = familyConfidence({ ...base, dataConfidence: 'VERIFIED', lastVerifiedAt: '2026-03-01T00:00:00Z' }, { today, year });
    expect(result.verified).toBe(true);
    expect(result.confirm[0]).toMatchObject({ key: 'verification-stale', short: 'details' });
    expect(result.confirm[0].text).toContain('Mar 2026');
  });

  it('never treats an AI date check as staff verification', () => {
    const result = familyConfidence({ ...base, lastVerifiedAt: '2026-12-01T00:00:00Z', dateChecks: { a: '2026-12-10', b: '2026-12-10' } }, { today, year });
    expect(result.verified).toBe(false);
    expect(result.checked).toEqual(['We automatically matched all 2 session dates to the provider’s site on Dec 10. Staff haven’t verified them.']);
    expect(result.checked.join(' ')).not.toMatch(/Staff verified/);
    expect(result.confirm.map((item) => item.key)).toEqual(['spots']);
  });

  it('names unchecked, partly checked and stale dates', () => {
    expect(keys(base)).toEqual(['dates-unchecked', 'spots']);
    const partial = familyConfidence({ ...base, dateChecks: { a: '2026-10-01' } }, { today, year });
    expect(partial.checked[0]).toContain('1 of 2 session dates');
    expect(partial.confirm.map((item) => item.key)).toEqual(['dates-partial', 'dates-stale', 'spots']);
    expect(partial.confirm[1].text).toContain('Oct 1');
  });

  it('reports an expired staff verification and pending season dates', () => {
    const stale = { ...base, dataConfidence: 'STALE' as const, lastVerifiedAt: '2026-01-15T00:00:00Z' };
    expect(familyConfidence(stale, { today, year }).verified).toBe(false);
    expect(keys(stale)).toEqual(['verification-expired', 'dates-unchecked', 'spots']);
    expect(keys({ ...base, schedules: [] })).toEqual(['dates-pending', 'spots']);
    const winter = { ...base, schedules: [{ id: 'w', startDate: '2026-12-28' }] };
    expect(keys(winter)).toEqual(['dates-pending', 'dates-unchecked', 'spots']);
    expect(familyConfidence(winter, { today, year }).confirm[0].text).toBe('2027 session dates aren’t posted yet.');
  });

  it('lists missing ages, price and registration, and skips spots when registration is closed', () => {
    expect(keys({ ...base, ageGroups: [], pricing: [], registrationStatus: 'UNKNOWN' }))
      .toEqual(['dates-unchecked', 'ages', 'price', 'registration', 'spots']);
    expect(keys({ ...base, registrationStatus: 'CLOSED' })).toEqual(['dates-unchecked']);
  });
});

describe('helpers', () => {
  it('summarizes distinct compact items and omits ones shown elsewhere', () => {
    const { confirm } = familyConfidence({ ...base, dateChecks: { a: '2026-10-01' }, pricing: [] }, { today, year });
    expect(confirmSummary(confirm)).toEqual(['dates', 'price', 'open spots']);
    expect(confirmSummary(confirm, ['price'])).toEqual(['dates', 'open spots']);
  });

  it('measures Denver calendar days and treats invalid values as unknown', () => {
    expect(daysSince('2026-12-15', today)).toBe(1);
    expect(daysSince('2026-11-16T05:00:00Z', today)).toBe(30);
    expect(daysSince('not a date', today)).toBeNull();
    expect(dateCheckStale(['2026-11-16'], today)).toBe(false);
    expect(dateCheckStale(['2026-11-15', '2026-12-15'], today)).toBe(true);
    expect(dateCheckStale([], today)).toBe(false);
  });

  it('says when CampFit last read the camp’s website, and asks to call when it stopped loading', () => {
    const read = familyConfidence({ ...base, pageReachedAt: '2026-12-15T18:00:00Z' }, { today, year });
    expect(read.checked).toContain('CampFit last read the camp’s website on Dec 15.');
    const down = familyConfidence({ ...base, pageReachedAt: '2026-12-10T18:00:00Z', pageDownSince: '2026-12-15T18:00:00Z' }, { today, year });
    expect(down.checked.join(' ')).not.toMatch(/last read/);
    expect(down.confirm[0]).toMatchObject({ key: 'site-down', short: 'website down' });
    expect(down.confirm[0].text).toBe('The camp’s website hasn’t loaded since Dec 15, so CampFit can’t tell whether anything changed. Call the camp to confirm.');
    expect(confirmSummary(down.confirm)).toEqual(['website down', 'dates', 'open spots']);
  });
});

