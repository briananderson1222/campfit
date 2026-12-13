import { expect, it } from 'vitest';
import { CsvIngestionAdapter } from '@/lib/ingestion/csv-adapter';
import { parseRegistrationDate, parseRegistrationStatus } from '@/lib/ingestion/registration-parser';

it('keeps an explicit opening year and refuses ambiguous, undated and impossible dates', () => {
  expect(parseRegistrationDate('January 12, 2027 at 9 a.m.')).toEqual({ date: '2027-01-12', time: '9:00 AM' });
  expect(parseRegistrationDate('12/15/26 at 6 AM').date).toBe('2026-12-15');
  expect(parseRegistrationDate('2027-02-01').date).toBe('2027-02-01');
  for (const text of ['January 12', 'Opens 1/9', '2/29/2027', 'April 31, 2027',
    '1/13/27 members, 1/17/27 public', 'January 27, 2027 (members) at 10 am']) {
    expect(parseRegistrationDate(text)).toEqual({ date: null, time: null });
  }
});

it('does not promote negated, mixed or restricted registration to open', () => {
  for (const text of ['unavailable', 'not open', 'not accepting', 'open to members', 'open, waitlist for several days', 'filling quickly']) {
    expect(parseRegistrationStatus(text)).toBe('UNKNOWN');
  }
  expect(parseRegistrationStatus('OPEN!')).toBe('OPEN');
  expect(parseRegistrationStatus('Full')).toBe('FULL');
  expect(parseRegistrationStatus('Waitlist')).toBe('WAITLIST');
});

it('respects the workbook season, separate time, and missing care hours without verifying spreadsheet rows', () => {
  const adapter = new CsvIngestionAdapter([], 'summer', 2027);
  const row = { Name: 'Studio', 'Registration Date': 'January 13, 2027', 'Registration Time': '09:00:00',
    '2025 Info Released Yet?': 'Yes', 'June 7-11': 'Y', 'June 14-18': 'TBD', 'June 28-Jul 2': 'X',
    'Early Drop Off': 'Yes', 'Late Pick up': 'Y' };
  for (const Lunch of ['Not included', 'No, snacks provided', 'Snacks included - no lunch', 'Not provided']) {
    const camp = adapter.normalize({ ...row, Lunch })!;
    expect(camp).toMatchObject({ dataConfidence: 'PLACEHOLDER', lunchIncluded: false,
      registrationOpenDate: '2027-01-13', registrationOpenTime: '9:00 AM' });
    expect(camp.schedules.map(s => [s.startDate, s.endDate, s.earlyDropOff, s.latePickup])).toEqual([
      ['2027-06-07', '2027-06-11', null, null], ['2027-06-28', '2027-07-02', null, null],
    ]);
  }
  expect(adapter.normalize({ ...row, Lunch: 'Yes' })?.lunchIncluded).toBe(true);
  expect(adapter.normalize({ ...row, 'Registration Date': 'January 13, 2027 at 10am' })?.registrationOpenTime).toBeNull();
  expect(new CsvIngestionAdapter([], 'summer', 2026).normalize(row)?.schedules).toEqual([]);
});

it('keeps dated family sessions separate and holds season spans and stale school holidays', () => {
  const row = { Name: 'Family retreat', 'Weeks Run': [
    '6/1-8/1, one week and two week options',
    'June 5-August 9, 2027',
    'First Session: July 1st - July 8th, 2025',
    'Camp #1: April 30–31, 2027',
    '• Family Camp #2: July 4–7, 2027 (Family track)',
    '• Family Camp #3: July 28–August 2, 2027',
  ].join('\n') };
  const family = new CsvIngestionAdapter([], 'family', 2027).normalize(row)!;
  expect(family.schedules.map(s => [s.label, s.startDate, s.endDate])).toEqual([
    ['Family Camp #2', '2027-07-04', '2027-07-07'],
    ['Family Camp #3', '2027-07-28', '2027-08-02'],
  ]);
  const holiday = { Name: 'Holiday', 'January 19th - MLK day': 'Y' };
  expect(new CsvIngestionAdapter([], 'break', 2027).normalize(holiday)?.schedules).toEqual([]);
});

it('anchors winter weeks to the correct year and skips obsolete single-day columns', () => {
  const row = { Name: 'Break', 'Dec 29-Jan 2 (Holiday Week)': 'Y', 'Dec 28-Jan 1 (Holiday Week)': 'Y', 'Jan 5-7': 'Y' };
  const schedules = new CsvIngestionAdapter([], 'winter', 2027).normalize(row)?.schedules;
  expect(schedules).toEqual([expect.objectContaining({ startDate: '2026-12-28', endDate: '2027-01-01' })]);
});
