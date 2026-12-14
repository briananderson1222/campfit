import type { Camp } from './types';

// Only send fields used by search, the directory cards and the weekly calendar.
// Contact, source, address and application details stay on the detail page.
export function browseCamp(camp: Camp) {
  const {
    id, slug, name, description, organizationName, category, categories, campType, campTypes,
    city, neighborhood, lunchIncluded, registrationStatus, registrationOpenDate,
    registrationOpenTime, dataConfidence, lastVerifiedAt, schedules,
  } = camp;
  return {
    id, slug, name, description, organizationName, category, categories, campType, campTypes,
    city, neighborhood, lunchIncluded, registrationStatus, registrationOpenDate,
    registrationOpenTime, dataConfidence, lastVerifiedAt, schedules,
    ageGroups: camp.ageGroups.map(({ label, minAge, maxAge, minGrade, maxGrade }) =>
      ({ label, minAge, maxAge, minGrade, maxGrade })),
    pricing: camp.pricing.map(({ amount, unit }) => ({ amount, unit })),
  };
}

export type BrowseCamp = Omit<ReturnType<typeof browseCamp>, 'organizationName'> & Pick<Camp, 'organizationName'>;
