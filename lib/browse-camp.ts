import type { VenuePoint } from './geo/nearby';
import { venueCity } from './venue';
import { type Camp, SUMMER_WEEKS } from './types';

// Only send fields used by search, the directory cards and the weekly calendar.
// Contact, source, address and application details stay on the detail page.
export function browseCamp(camp: Camp) {
  const {
    id, slug, name, description, organizationName, category, categories, campType, campTypes,
    city, neighborhood, lunchIncluded, registrationStatus, registrationOpenDate,
    registrationOpenTime, dataConfidence, lastVerifiedAt, schedules,
  } = camp;
  return {
    communitySlug: camp.communitySlug, id, slug, name, description, organizationName, category, categories, campType, campTypes,
    city, neighborhood, lunchIncluded, registrationStatus, registrationOpenDate,
    registrationOpenTime, dataConfidence, lastVerifiedAt, schedules,
    ageGroups: camp.ageGroups.map(({ label, minAge, maxAge, minGrade, maxGrade }) =>
      ({ label, minAge, maxAge, minGrade, maxGrade })),
    pricing: camp.pricing.map(({ amount, unit }) => ({ amount, unit })),
  };
}

export type BrowseCamp = Omit<ReturnType<typeof browseCamp>, 'organizationName' | 'communitySlug'> & { communitySlug?: string } & Pick<Camp, 'organizationName'> & { location?: VenuePoint; dateChecks?: Record<string,string> };

// Only the first linked session in each week is rendered in the calendar.
// Resolve the anchors once on the server instead of shipping every schedule.
export function calendarCamp(camp: BrowseCamp) {
  const { id, slug, name, category, categories, campType, campTypes, dataConfidence, lastVerifiedAt } = camp;
  return {
    location: camp.location, id, slug, name, organizationName: camp.organizationName, communitySlug:camp.communitySlug, city: venueCity(camp), category, categories, campType, campTypes, dataConfidence, lastVerifiedAt,
    ageGroups: camp.ageGroups.map(({minAge,maxAge,minGrade,maxGrade}) => ({minAge,maxAge,minGrade,maxGrade})),
    anchors: SUMMER_WEEKS.map(week => camp.schedules.find(s =>
      s.startDate && s.startDate <= week.end && (s.endDate || s.startDate) >= week.start)?.id ?? null),
  };
}
export type CalendarCamp = ReturnType<typeof calendarCamp>;
