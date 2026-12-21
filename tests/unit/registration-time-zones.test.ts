import { expect, it } from 'vitest';
import { registrationNote } from '@/components/registration-pill';
import { formatRegistrationDate, listingZone, zoneLabel } from '@/lib/date-format';
import { countdown, openingStart } from '@/lib/opening';
import { publicAvailability, upcomingOpening } from '@/lib/public-availability';
import type { Camp } from '@/lib/types';

// Austin listings read their own dates and times on Central time; Colorado
// and Albuquerque stay Mountain; an unknown community never gets a time.

it('labels a listing’s wall time with its own zone, and drops it when the zone is unknown', () => {
  expect(listingZone({ communitySlug: 'austin' })).toBe('America/Chicago');
  expect(listingZone({ communitySlug: 'albuquerque' })).toBe('America/Denver');
  expect(listingZone({ communitySlug: 'denver' })).toBe('America/Denver');
  expect(listingZone({ communitySlug: 'nowhere' })).toBeNull();
  expect(listingZone({})).toBe('America/Denver');
  expect([zoneLabel('America/Chicago'), zoneLabel('America/Denver'), zoneLabel('America/Phoenix')]).toEqual(['CT', 'MT', null]);
  expect(formatRegistrationDate('2027-03-15', '9:00 AM', undefined, 'America/Chicago')).toBe('Mar 15, 2027 at 9:00 AM CT');
  expect(formatRegistrationDate('2027-03-15', '9:00 AM')).toBe('Mar 15, 2027 at 9:00 AM MT');
  expect(formatRegistrationDate('2027-03-15', '9:00 AM', undefined, null)).toBe('Mar 15, 2027');
  const note = registrationNote({ registrationStatus: 'COMING_SOON', registrationOpenDate: '2027-03-15', registrationOpenTime: '9:00 AM', communitySlug: 'austin' });
  expect(note).toContain('March 15, 2027 at 9:00 AM CT');
});

it('puts a Central opening at the right instant across daylight saving, and an unplaceable one on its day', () => {
  expect(openingStart('2027-01-04', '10:00 AM', 'America/Chicago')).toBe('DTSTART:20270104T160000Z');
  expect(openingStart('2027-03-15', '9:00 AM', 'America/Chicago')).toBe('DTSTART:20270315T140000Z');
  expect(openingStart('2027-03-15', '9:00 AM')).toBe('DTSTART:20270315T150000Z');
  expect(openingStart('2027-03-14', '2:30 AM', 'America/Chicago')).toBe('DTSTART;VALUE=DATE:20270314');
  expect(openingStart('2027-11-07', '1:30 AM', 'America/Chicago')).toBe('DTSTART;VALUE=DATE:20271107');
  expect(openingStart('2027-03-15', '9:00 AM', null)).toBe('DTSTART;VALUE=DATE:20270315');
});

it('counts days and turns the day over where the listing is', () => {
  const lateCentral = new Date('2027-03-16T05:30:00Z'); // 12:30 AM CDT, 11:30 PM MDT the day before
  expect(countdown('2027-03-17', lateCentral, 'America/Chicago')).toBe('tomorrow');
  expect(countdown('2027-03-17', lateCentral)).toBe('in 2 days');
  const opening = { registrationStatus: 'COMING_SOON', registrationOpenDate: '2027-03-15', registrationCloseDate: null, registrationOpenTime: null } as const;
  expect(upcomingOpening({ ...opening, communitySlug: 'austin' }, lateCentral)).toBeNull();
  expect(upcomingOpening({ ...opening, communitySlug: 'albuquerque' }, lateCentral)).toBe('2027-03-15');
});

it('shows coming soon until the listed Central time on opening day, and ignores a time with no known zone', () => {
  const camp = (communitySlug: string) => ({
    communitySlug, schedules: [{ id: 's', label: 'Week', startDate: '2027-06-07', endDate: '2027-06-11', startTime: null, endTime: null, earlyDropOff: null, latePickup: null }],
    pricing: [], dataConfidence: 'VERIFIED', registrationStatus: 'COMING_SOON',
    registrationOpenDate: '2027-03-15', registrationOpenTime: '9:00 AM', registrationCloseDate: null,
  }) as unknown as Camp;
  const between = new Date('2027-03-15T14:30:00Z'); // 9:30 AM CDT, 8:30 AM MDT
  expect(publicAvailability(camp('austin'), between).registrationStatus).toBe('UNKNOWN');
  expect(publicAvailability(camp('denver'), between).registrationStatus).toBe('COMING_SOON');
  expect(publicAvailability(camp('austin'), new Date('2027-03-15T13:30:00Z')).registrationStatus).toBe('COMING_SOON');
  expect(publicAvailability(camp('nowhere'), between).registrationStatus).toBe('UNKNOWN');
});
