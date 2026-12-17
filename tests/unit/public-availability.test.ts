import { expect, it } from 'vitest';
import { upcomingOpening, currentSessions, lunchSummary, publicAvailability, scheduleSummary } from '@/lib/public-availability';
import { matchesAgeGroup, formatAgeBand, formatCurrency, lowestRate, priceUnit, getAgeRangeSummary } from '@/lib/utils';
import { denverDate, type Camp, type CampPricing } from '@/lib/types';

const today = '2026-12-12';
const now = new Date('2026-12-12T19:00:00Z');
const expired = { startDate: '2026-07-04', endDate: '2026-07-08' };
const current = { startDate: '2026-12-11', endDate: today };
const single = { startDate: today, endDate: null };
const future = { startDate: '2027-01-03', endDate: '2027-01-08' };

it('includes ongoing, single-day and future sessions through the end of their last day in Denver', () => {
  const schedules = [expired, current, single, future, { startDate: '1970-01-01', endDate: today }];
  expect(currentSessions(schedules, denverDate(new Date('2026-12-13T06:59:59Z')))).toEqual([current, single, future]);
  expect(currentSessions(schedules, denverDate(new Date('2026-12-13T07:00:00Z')))).toEqual([future]);
});

const camp = {
  schedules: [expired], dataConfidence: 'PLACEHOLDER', registrationStatus: 'COMING_SOON',
  registrationOpenDate: '2026-01-04', registrationOpenTime: '9:00 AM',
} as Camp;

it('hides standalone spreadsheet flags without altering staff notes or complete sentences', () => {
  for (const interestingDetails of ['Y', 'n', ' TBD ', 'N/A', 'Yes', 'No', '']) {
    const source = { ...camp, interestingDetails };
    expect(publicAvailability(source, now).interestingDetails).toBeNull();
    expect(source.interestingDetails).toBe(interestingDetails);
  }
  const interestingDetails = 'No camp on June 18.';
  expect(publicAvailability({ ...camp, interestingDetails }, now).interestingDetails).toBe(interestingDetails);
});

it('does not recycle last season’s opening, hours or registration status', () => {
  expect(publicAvailability(camp, now)).toMatchObject({
    schedules: [], registrationStatus: 'UNKNOWN', registrationOpenDate: null, registrationOpenTime: null,
  });
  expect(camp.schedules).toHaveLength(1);
  expect(camp.registrationOpenDate).toBe('2026-01-04');
  const status = (changes: Partial<Camp>) => publicAvailability({ ...camp, ...changes }, now).registrationStatus;
  expect(status({ registrationStatus: 'OPEN', registrationOpenDate: null, schedules: [] })).toBe('UNKNOWN');
  expect(status({ registrationStatus: 'CLOSED' })).toBe('CLOSED');
  expect(status({ registrationOpenDate: '2027-02-04' })).toBe('COMING_SOON');
  expect(status({ registrationOpenDate: today })).toBe('UNKNOWN');
  expect(status({ registrationCloseDate: '2026-12-15' })).toBe('UNKNOWN');
  expect(status({ registrationCloseDate: '2026-12-01' })).toBe('CLOSED');
  expect(status({ registrationStatus: 'OPEN', dataConfidence: 'VERIFIED', registrationOpenDate: null, schedules: [] })).toBe('UNKNOWN');
});

it('preserves the unit on the lowest rate and leaves missing prices and ages unspecified', () => {
  const prices = [
    { amount: 199.99, unit: 'PER_WEEK' },
    { amount: 49, unit: 'PER_DAY' },
    { amount: 125, unit: 'PER_SESSION' },
  ] as CampPricing[];
  expect(lowestRate(prices)).toEqual(prices[1]);
  expect(lowestRate(prices, 'PER_WEEK')).toEqual(prices[0]);
  expect(lowestRate(prices, 'PER_CAMP')).toBeNull();
  expect(lowestRate([])).toBeNull();
  expect(formatCurrency(199.99) + priceUnit.PER_WEEK).toBe('$199.99/week');
  expect(getAgeRangeSummary([])).toBe('Ages not listed');
});

it('summarizes only hours and care shared by every current session', () => {
  const morning = { startTime: '9:00 AM', endTime: '12:00 PM', earlyDropOff: '8:00 AM', latePickup: null };
  const afternoon = { startTime: '1:00 PM', endTime: '4:00 PM', earlyDropOff: null, latePickup: '5:00 PM' };
  const summary = (sessions: Partial<Camp['schedules'][number]>[]) => scheduleSummary(sessions as Camp['schedules']);
  expect(summary([])).toEqual({ hours: '', earlyDropOff: null, latePickup: null });
  expect(summary([morning, morning])).toMatchObject({ hours: '9:00 AM – 12:00 PM', earlyDropOff: '8:00 AM' });
  expect(summary([morning, afternoon])).toEqual({ hours: 'Hours vary by session', earlyDropOff: null, latePickup: null });
  expect(summary([morning, {}]).hours).toBe('Hours vary by session');
  expect(summary([{ endTime: '4:00 PM' }]).hours).toBe('Ends at 4:00 PM');
});

it('keeps program labels and grades while stating each age range once', () => {
  const band = { minAge: 5, maxAge: 10, label: 'ages 5-10' };
  expect(formatAgeBand(band)).toBe('Ages 5–10');
  expect(formatAgeBand({ ...band, label: 'Children ages 5-10' })).toBe('Ages 5–10');
  expect(formatAgeBand({ ...band, label: 'Children ages 5-10, beginner' })).toBe('Ages 5–10, beginner');
  expect(formatAgeBand({ ...band, label: 'Ages 5 to 10 years old' })).toBe('Ages 5–10');
  expect(getAgeRangeSummary([band, { minAge: 2, maxAge: 4.5, label: '' }])).toBe('Ages 5–10, Ages 2–4.5');
  expect(formatAgeBand({ ...band, label: '5–10, entering grades K–5' })).toBe('Ages 5–10, entering grades K–5');
  expect(formatAgeBand({ ...band, label: 'Grades 5–10' })).toBe('Grades 5–10 (ages 5–10)');
  expect(formatAgeBand({ ...band, label: 'Farm · ages 5–10' })).toBe('Farm · ages 5–10');
  expect(formatAgeBand({ ...band, label: 'Morning (ages 5 to 10)' })).toBe('Morning (ages 5 to 10)');
  expect(formatAgeBand({ ...band, label: 'Farm · ages 5–9' })).toBe('Farm · ages 5–9 (ages 5–10)');
  expect(getAgeRangeSummary([{ ...band, label: 'Morning' }])).toBe('Morning (ages 5–10)');
  expect(getAgeRangeSummary([band, { minAge: 12, maxAge: 14, label: '' }])).toBe('Ages 5–10, Ages 12–14');
  expect(getAgeRangeSummary([band, { minAge: 0, maxAge: 4, label: '' }])).toBe('Ages 0–10');
  expect(getAgeRangeSummary([band, { minAge: null, maxAge: null, label: 'Grade 8' }])).toBe('Ages 5–10, Grade 8');
});

it('uses school grade eligibility before ages, including PreK, kindergarten and incomplete bounds', () => {
  const lower = { minAge: 5, maxAge: 8, minGrade: 0, maxGrade: 2 };
  const ages = { minAge: 8, maxAge: 11, minGrade: null, maxGrade: null };
  expect(matchesAgeGroup(ages, lower)).toBe(true);
  expect(matchesAgeGroup({ ...ages, minGrade: 3 }, lower)).toBe(false);
  const unknown = { minAge: null, maxAge: null, minGrade: null, maxGrade: null };
  expect(matchesAgeGroup(unknown, lower)).toBe(false);
  expect(matchesAgeGroup({ ...unknown, minGrade: 0, maxGrade: 0 }, lower)).toBe(true);
  expect(matchesAgeGroup({ ...unknown, maxGrade: -1 }, lower)).toBe(false);
  expect(matchesAgeGroup({ ...unknown, minGrade: 4 }, lower)).toBe(false);
});

it.each([
  ['2026-12-15', '6:00 AM', '2026-12-15T13:00:00Z'],
  ['2027-06-01', '12:30 PM', '2027-06-01T18:30:00Z'],
  ['2027-06-01', '12:00 AM', '2027-06-01T06:00:00Z'],
])('stops promising a future opening at the provider time in Denver on %s at %s', (date, time, instant) => {
  const source = { ...camp, registrationOpenDate: date, registrationOpenTime: time };
  const before = new Date(Date.parse(instant) - 1);
  const at = new Date(instant);
  expect(publicAvailability(source, before).registrationStatus).toBe('COMING_SOON');
  expect(publicAvailability({ ...source, registrationStatus: 'OPEN' }, before).registrationStatus).toBe('COMING_SOON');
  expect(publicAvailability(source, at).registrationStatus).toBe('UNKNOWN');
  const dated = { ...source, registrationStatus: 'OPEN' as const, schedules: [{ ...camp.schedules[0], startDate: '2099-06-01', endDate: '2099-06-01' }] };
  expect(publicAvailability(dated, at).registrationStatus).toBe('OPEN');
  expect(publicAvailability({ ...dated, registrationStatus: 'COMING_SOON' }, at).registrationStatus).toBe('UNKNOWN');
  for (const status of ['FULL', 'WAITLIST', 'CLOSED'] as const) {
    expect(publicAvailability({ ...source, registrationStatus: status }, at).registrationStatus).toBe(status);
  }
});

it('does not turn a default meal flag or an old season into a lunch guarantee', () => {
  expect(lunchSummary({ lunchIncluded: false, schedules: [] })).toBe('Check with the camp');
  const past = publicAvailability({ ...camp, lunchIncluded: true }, now);
  expect(lunchSummary(past)).toBe('Check with the camp');
  expect(lunchSummary({ ...camp, lunchIncluded: true })).toContain('Confirm for your session');
});

it('keeps saved cards and reminder exports aligned even with an old closed status', () => {
  const source = { ...camp, registrationOpenDate: '2027-01-04', registrationStatus: 'CLOSED' as const };
  expect(upcomingOpening(source, now)).toEqual('2027-01-04');
  expect(publicAvailability(source, now).registrationOpenDate).toEqual(upcomingOpening(source, now));
  const conflict = { ...source, registrationCloseDate: '2026-12-28' };
  expect(upcomingOpening(conflict, now)).toBeNull();
  expect(publicAvailability(conflict, now).registrationOpenDate).toBeNull();
});

it('plans around sessions the provider calendar offers and reads an unknown status as open when one is', () => {
  const session = (id: string, bookable?: boolean) =>
    ({ id, label: id, ...future, startTime: '13:00', endTime: '16:00', ...(bookable === undefined ? {} : { booking: { bookable, observed: today } }) });
  const listing = { ...camp, registrationStatus: 'UNKNOWN', registrationOpenDate: null, schedules: [session('full', false), session('open', true), session('plain')] } as unknown as Camp;
  const shown = publicAvailability(listing, now);
  expect(shown.schedules.map((s) => s.id)).toEqual(['open', 'plain']);
  expect(shown.registrationStatus).toBe('OPEN');
  expect(publicAvailability(listing, now, true).schedules).toHaveLength(3);
  // Nothing offered leaves the status unknown. A stated status is never overridden.
  const none = { ...listing, schedules: [session('full', false), session('plain')] } as unknown as Camp;
  expect(publicAvailability(none, now).registrationStatus).toBe('UNKNOWN');
  expect(publicAvailability({ ...listing, registrationStatus: 'WAITLIST' } as Camp, now).registrationStatus).toBe('WAITLIST');
});

it('stops showing a status saved for a season that is over, and keeps any date still ahead', () => {
  // 12 December 2026 is in the 2027 summer season and the 2026–27 school year.
  const session = { id: 's', label: 'Week 1', startDate: '2027-06-07', endDate: '2027-06-11', startTime: null, endTime: null };
  const listing = { ...camp, campType: 'SUMMER_DAY', campTypes: ['SUMMER_DAY'], schedules: [session],
    registrationStatus: 'OPEN', registrationOpenDate: null, registrationOpenTime: null } as unknown as Camp;
  const shown = (changes: Partial<Camp>) => publicAvailability({ ...listing, ...changes }, now);
  expect(shown({}).registrationStatus).toBe('OPEN');
  expect(shown({ registrationSeason: 2027 }).registrationStatus).toBe('OPEN');
  for (const status of ['OPEN', 'FULL', 'WAITLIST', 'CLOSED'] as const)
    expect(shown({ registrationSeason: 2026, registrationStatus: status }).registrationStatus).toBe('UNKNOWN');
  // A past opening or closing from that season goes with it.
  expect(shown({ registrationSeason: 2026, registrationCloseDate: '2026-08-01' }))
    .toMatchObject({ registrationStatus: 'UNKNOWN', registrationCloseDate: null, registrationSeason: null });
  // A wrong tag never hides a date that has not happened yet.
  expect(shown({ registrationSeason: 2026, registrationStatus: 'COMING_SOON', registrationOpenDate: '2027-01-21' }))
    .toMatchObject({ registrationStatus: 'COMING_SOON', registrationOpenDate: '2027-01-21', registrationSeason: 2026 });
  expect(shown({ registrationSeason: 2026, registrationCloseDate: '2027-05-01' }).registrationStatus).toBe('OPEN');
  // The provider's own calendar still speaks for itself.
  const offered = { ...session, booking: { bookable: true, observed: today } };
  expect(shown({ registrationSeason: 2026, registrationStatus: 'CLOSED', schedules: [offered] } as Partial<Camp>).registrationStatus).toBe('OPEN');
  // School-break programs keep last June's status through the school year.
  const breaks = { campType: 'SCHOOL_BREAK', campTypes: ['SCHOOL_BREAK'] } as Partial<Camp>;
  expect(shown({ ...breaks, registrationSeason: 2027 }).registrationStatus).toBe('OPEN');
  expect(shown({ ...breaks, registrationSeason: 2026 }).registrationStatus).toBe('UNKNOWN');
});

it('does not call a listing coming soon while the calendar offers a day before that opening', () => {
  const day = (id: string, startDate: string, bookable?: boolean) => ({ id, label: id, startDate, endDate: startDate,
    startTime: null, endTime: null, ...(bookable === undefined ? {} : { booking: { bookable, observed: today } }) });
  const listing = { ...camp, campType: 'SCHOOL_BREAK', campTypes: ['SCHOOL_BREAK'], registrationSeason: 2027,
    registrationStatus: 'COMING_SOON', registrationOpenDate: '2027-01-21', registrationOpenTime: null,
    schedules: [day('winter', '2026-12-21', true), day('spring', '2027-03-29')] } as unknown as Camp;
  const shown = publicAvailability(listing, now);
  expect(shown).toMatchObject({ registrationStatus: 'OPEN', registrationOpenDate: '2027-01-21' });
  // Not offered, or offered only after the opening: still coming soon.
  for (const schedules of [[day('winter', '2026-12-21')], [day('winter', '2026-12-21', false)], [day('spring', '2027-03-29', true)]])
    expect(publicAvailability({ ...listing, schedules } as unknown as Camp, now).registrationStatus).toBe('COMING_SOON');
});

it('shows a status of coming soon recorded for this season before any date or session is posted', () => {
  const listing = { ...camp, campType: 'SUMMER_DAY', campTypes: ['SUMMER_DAY'], schedules: [], dataConfidence: 'PLACEHOLDER',
    registrationStatus: 'COMING_SOON', registrationOpenDate: null, registrationOpenTime: null } as unknown as Camp;
  const shown = (changes: Partial<Camp>) => publicAvailability({ ...listing, ...changes }, now).registrationStatus;
  expect(shown({ registrationSeason: 2027 })).toBe('COMING_SOON');
  expect(shown({ registrationSeason: 2028 })).toBe('COMING_SOON');
  // Untagged or from a finished season: still unknown, as before.
  expect(shown({})).toBe('UNKNOWN');
  expect(shown({ registrationSeason: 2026 })).toBe('UNKNOWN');
  // Only "coming soon" is taken on trust. An opening that has passed is not.
  expect(shown({ registrationSeason: 2027, registrationStatus: 'OPEN' })).toBe('UNKNOWN');
  expect(shown({ registrationSeason: 2027, registrationStatus: 'FULL' })).toBe('UNKNOWN');
  expect(shown({ registrationSeason: 2027, registrationOpenDate: '2026-11-01' })).toBe('UNKNOWN');
});
