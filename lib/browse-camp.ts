import { coversPickup, latestPickup, type PickupTime } from './aftercare';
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
    ...(camp.providerIcon ? { providerIcon: camp.providerIcon } : {}),
    ...(camp.providerName ? { providerName: camp.providerName } : {}),
    ...(camp.namePlaces?.length ? { namePlaces: camp.namePlaces } : {}),
    communitySlug: camp.communitySlug, id, slug, name, description, organizationName, category, categories, campType, campTypes,
    city, neighborhood, lunchIncluded, registrationStatus, registrationOpenDate,
    registrationOpenTime, dataConfidence, lastVerifiedAt, schedules,
    ageGroups: camp.ageGroups.map(({ label, minAge, maxAge, minGrade, maxGrade }) =>
      ({ label, minAge, maxAge, minGrade, maxGrade })),
    pricing: camp.pricing.map(({ amount, unit }) => ({ amount, unit })),
    // A card names a camp website that stopped loading among what to check.
    ...(camp.pageDownSince ? { pageDownSince: camp.pageDownSince as string | null } : {}),
  };
}

export type BrowseCamp = Omit<ReturnType<typeof browseCamp>, 'organizationName' | 'communitySlug' | 'providerIcon' | 'providerName' | 'namePlaces'> & { providerIcon?: string | null; providerName?: string | null; namePlaces?: string[] } & { communitySlug?: string } & Pick<Camp, 'organizationName'> & { location?: VenuePoint; dateChecks?: Record<string,string>; availabilityMixed?: true };

// Only the first linked session in each week is rendered in the calendar.
// Resolve the anchors once on the server instead of shipping every schedule.
export function calendarCamp(camp: BrowseCamp) {
  const { id, slug, name, category, categories, campType, campTypes, dataConfidence, lastVerifiedAt } = camp;
  // A later session in the same week can end later even if the first one doesn't.
  const pickups = camp.schedules.flatMap(session => {
    const pickup = latestPickup(session);
    if (!pickup) return [];
    const weeks = SUMMER_WEEKS.flatMap((week, index) => session.startDate && session.startDate <= week.end &&
      (session.endDate || session.startDate) >= week.start ? [index] : []);
    return weeks.length ? [{ id: session.id, ...pickup, weeks }] : [];
  });
  return {
    ...(pickups.length ? { pickups } : {}),
    location: camp.location, id, slug, name, organizationName: camp.organizationName, providerName: camp.providerName, namePlaces: camp.namePlaces, neighborhood: camp.neighborhood, communitySlug:camp.communitySlug, city: venueCity(camp), category, categories, campType, campTypes, dataConfidence, lastVerifiedAt,
    ageGroups: camp.ageGroups.map(({minAge,maxAge,minGrade,maxGrade}) => ({minAge,maxAge,minGrade,maxGrade})),
    anchors: SUMMER_WEEKS.map(week => camp.schedules.find(s =>
      s.startDate && s.startDate <= week.end && (s.endDate || s.startDate) >= week.start)?.id ?? null),
  };
}
export type CalendarCamp = ReturnType<typeof calendarCamp>;

export function calendarAftercare(camps: CalendarCamp[], minimum?: PickupTime): CalendarCamp[] {
  if (!minimum) return camps;
  return camps.flatMap(camp => {
    const sessions = camp.pickups?.filter(s => coversPickup(s, minimum));
    if (!sessions?.length) return [];
    const anchors = camp.anchors.map((_, index) => sessions.find(s => s.weeks.includes(index))?.id ?? null);
    return [{ ...camp, anchors }];
  });
}
