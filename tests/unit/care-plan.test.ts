import { it, expect } from 'vitest';
import { countdown, openingStart } from '@/lib/opening';
import { careWeek } from '@/lib/care-plan';
import { priorCalendar, scheduleDocuments } from '@/lib/ingestion/schedule-documents';
import type { Camp, CampSchedule } from '@/lib/types';

it('handles winter and summer reminders and never invents ambiguous hours', () => {
  expect(countdown('2027-01-01', new Date('2027-01-01T03:00Z'))).toBe('tomorrow');
  expect(openingStart('2027-01-04', '10:00 AM')).toBe('DTSTART:20270104T170000Z');
  expect(openingStart('2027-06-10', '10:00 AM')).toBe('DTSTART:20270610T160000Z');
  expect(openingStart('2027-03-14', '2:30 AM')).toBe('DTSTART;VALUE=DATE:20270314');
  expect(openingStart('2027-11-07', '1:30 AM')).toBe('DTSTART;VALUE=DATE:20271107');
  expect(openingStart('2027-06-10', null)).toBe('DTSTART;VALUE=DATE:20270610');
});

it('flags old registration calendars without retaining arbitrary URL details', () => {
  const body = '<a href="/schedules/calendar?token=private&amp;year=2026">Open</a>';
  const warning = priorCalendar(body, 'https://camp.test', 2027);
  expect(warning).toContain('2026');
  expect(warning).not.toContain('private');
  expect(priorCalendar(body, 'https://camp.test', 2026)).toBeUndefined();
});

it('identifies a prior camp guide without treating upload years or private links as evidence', () => {
  const base = 'https://camp.test';
  const body = '<a href="/camps-guide-2026.pdf">Accessibility copy</a><a href="/guide?token=private">View 2026 Camps Guide</a>';
  expect(scheduleDocuments(body, base)).toEqual([base + '/camps-guide-2026.pdf']);
  expect(priorCalendar(body, base, 2027)).toContain('2026');
  expect(priorCalendar(body, base, 2027)).not.toContain('private');
  expect(priorCalendar(body + '<a href="/new">2027 Camp Guide</a>', base, 2027)).toBeUndefined();
  expect(priorCalendar('<a href="/2025/camp-guide.pdf">2026–27 Camp Guide</a>', base, 2027)).toBeUndefined();
});

it('compares age-qualified prices across days and does not count unknown hours or costs', () => {
  const options = [
    ['week', 1, 5, 500],
    ['a', 1, 2, 120],
    ['b', 3, 5, 200],
    ['other', 1, 5, 20],
    ['unpriced', 1, 5, null],
  ].map(([id, a, b, amount]) => ({
    chosen: id === 'week',
    camp: {
      campType: 'SUMMER_DAY',
      category: 'ARTS',
      registrationStatus: 'OPEN',
      pricing: amount === null ? [] : [{ label: 'Tuition', unit: 'PER_SESSION', amount }],
      ageGroups: [{ minAge: 5, maxAge: id === 'other' ? 6 : 10, minGrade: null, maxGrade: null }],
    } as Camp,
    session: {
      id,
      startDate: '2027-06-0' + a,
      endDate: '2027-06-0' + b,
      startTime: '9:00 AM',
      endTime: '4:00 PM',
    } as CampSchedule,
  }));
  const care = { start: 540, end: 960, days: [0, 1, 2, 3, 4], activity: 'ARTS', grade: null, age: 8, budget: 350 };
  expect(careWeek('2027-06-01', options, care)).toMatchObject({ best: { cost: 32000 }, savings: 180 });
  options[2].session.endTime = null;
  expect(careWeek('2027-06-01', options, care).savings).toBeNull();
  options[0].session.endTime = null;
  expect(careWeek('2027-06-01', options, care).dayStatus[0]).toBe('unknown');
});

it('finds public booking links without retaining account pages, tokens or unrelated frames', () => {
  const page = 'https://camp.example/summer';
  const html = `<a href="/registration#fall">Register</a>
    <a href="/registration/login">Register</a><a href="/registration?code=x">Register</a>
    <iframe src="https://app.iclasspro.com/portal/arts/camps"></iframe>
    <iframe src="https://app.iclasspro.com.evil.example/camps"></iframe>
    <a href="https://www.hisawyer.com:8081/kids">Book</a>
    <a href="https://www.hisawyer.com/kids/account">Enroll</a>
    <a href="https://www.hisawyer.com/kids">Enroll</a>`;
  expect(scheduleDocuments(html,page)).toEqual(['https://camp.example/registration',
    'https://app.iclasspro.com/portal/arts/camps','https://www.hisawyer.com/kids']);
});

it('keeps mixed and ambiguous page years out of the past-season rule', async () => {
  const { priorSeasonHeading } = await import('@/lib/ingestion/schedule-documents');
  const old = '<h1>Summer Camp 2026</h1><p>Registration is open</p>';
  expect(priorSeasonHeading(old,2027)).toContain('2026');
  const catalog = '<h2>2026 Music Summer Camps</h2><h2>North campus June 22–26</h2>';
  expect(priorSeasonHeading(catalog,2027)).toContain('2026');
  for (const mixed of [
    '<h1>All programs</h1>' + catalog, '<h2>New offerings</h2>' + catalog,
    catalog + '<h2>Other summer camps</h2>', catalog + '<p>2027 registration</p>',
  ]) expect(priorSeasonHeading(mixed,2027)).toBeUndefined();
  for (const suffix of ['<p>2027 details</p>', '<p>2026–27</p>', '<h1>Other program</h1>']) {
    expect(priorSeasonHeading(old+suffix,2027)).toBeUndefined();
  }
});
