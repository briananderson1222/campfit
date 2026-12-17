import { venueMatcher } from '@kontourai/directory';
import { areas } from './communities';
import { venueCity, venueCities } from './venue';
import type { BrowseCamp } from './browse-camp';
import {
  type Camp, type CampFilters, CATEGORY_LABELS, CAMP_TYPE_LABELS,
  scheduledInWeek, SUMMER_WEEKS, SUMMER_YEAR, summerWeeks,
} from "./types";
import { aftercareEnd, coversPickup } from './aftercare';
import { regularHours } from './public-availability';
import { seasonSessions } from './season-coverage';
import { lowestRate, matchesAgeGroup } from "./utils";

// Some listings predate the multi-select fields. Use the same fallback as the cards.
type Classified = Pick<BrowseCamp, 'category'|'categories'|'campType'|'campTypes'>;

function categories(camp: Classified) {
  return camp.categories?.length ? camp.categories : [camp.category];
}

function types(camp: Classified) {
  return camp.campTypes?.length ? camp.campTypes : [camp.campType];
}

function locations(camp: BrowseCamp) {
  return [camp.neighborhood?.trim(), venueCity(camp)].filter(Boolean);
}

export function classifications(camps: Classified[]) {
  const activities = new Set(camps.flatMap(categories));
  const formats = new Set(camps.flatMap(types));
  return {
    categories: Object.entries(CATEGORY_LABELS).filter(([key]) => activities.has(key as Camp["category"])),
    campTypes: Object.entries(CAMP_TYPE_LABELS).filter(([key]) => formats.has(key as Camp["campType"])),
  };
}

export function browseOptions(camps: BrowseCamp[]) {
  return { ...classifications(camps), cities: venueCities(camps), locations: [...new Set(camps.flatMap(locations))].sort((a, b) => a.localeCompare(b, "en")) };
}

export function matchesProgram(camp: Classified & { ageGroups: Parameters<typeof matchesAgeGroup>[0][] }, filters: CampFilters) {
  if (filters.category && !categories(camp).includes(filters.category)) return false;
  if (filters.campType && !types(camp).includes(filters.campType)) return false;
  const group = filters.ageGroup;
  return !group || camp.ageGroups.some(ages => matchesAgeGroup(ages,group));
}

function normalize(value: string) {
  return value.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ");
}

export function filterCamps<T extends BrowseCamp>(camps: T[], filters: CampFilters) {
  return searchCamps(camps, filters).map(row => row.camp);
}

export function searchCamps<T extends BrowseCamp>(camps: T[], filters: CampFilters) {
  const query = normalize(filters.query ?? "");
  const week = SUMMER_WEEKS.find(w => w.start === filters.week);
  if (filters.week && !week) return [];
  const rows: { camp: T; dates: T["schedules"] }[] = [];
  const matchesVenue = venueMatcher(areas, filters);
  for (const camp of camps) {
    if (!matchesVenue(venueCity(camp))) continue;
    if (!matchesProgram(camp,filters)) continue;
    if (filters.city && venueCity(camp) !== filters.city) continue;
    if (filters.neighborhood && !locations(camp).includes(filters.neighborhood)) continue;
    if (filters.maxCost) {
      const weekly = lowestRate(camp.pricing, "PER_WEEK");
      if (!weekly || weekly.amount >= filters.maxCost) continue;
    }
    if (filters.dateView === 'pending') {
      if (week || filters.aftercare || filters.dayHours || seasonSessions(camp, filters.sessionYear ?? SUMMER_YEAR).length) continue;
      if (!query || matchesListing(camp, query)) rows.push({ camp, dates: [] });
      continue;
    }
    const dates = matchingSessions(camp, filters, query, week);
    if (!dates.length && (week || filters.dateView || filters.sessionYear || filters.aftercare || filters.dayHours || (query && !matchesListing(camp, query)))) continue;
    rows.push({ camp, dates });
  }
  return rows;
}

function matchesListing(camp: BrowseCamp, query: string) {
  return [
    camp.name, camp.description, camp.organizationName, ...locations(camp),
    ...categories(camp).map(key => CATEGORY_LABELS[key]),
    ...types(camp).map(key => CAMP_TYPE_LABELS[key]),
  ].some(field => field && normalize(field).includes(query));
}

// If a session name matches, surface that session. A camp-level match can
// still qualify the listing when its sessions use different names.
export function matchingSessions(camp: BrowseCamp, filters: CampFilters,
  query = normalize(filters.query ?? ""), week = SUMMER_WEEKS.find(w => w.start === filters.week)) {
  if (filters.dateView === 'pending' || (filters.week && !week)) return [];
  let dates = filters.sessionYear ? seasonSessions(camp, filters.sessionYear) : camp.schedules;
  if (filters.dateView === 'summer') {
    const weeks = filters.sessionYear && filters.sessionYear !== SUMMER_YEAR ? summerWeeks(filters.sessionYear) : SUMMER_WEEKS;
    dates = dates.filter(s => weeks.some(w => scheduledInWeek({ schedules: [s] }, w)));
  }
  if (week) dates = dates.filter(s => scheduledInWeek({ schedules: [s] }, week));
  const pickup = filters.aftercare;
  if (pickup) dates = dates.filter(s => coversPickup(aftercareEnd(s), pickup));
  if (filters.dayHours) dates = dates.filter(s => {
    const { start, end } = regularHours(s);
    return start !== null && end !== null && start <= 9 * 60 && end >= 16 * 60;
  });
  if (!query || !dates.length) return dates;
  const named = dates.filter(s => s.label && normalize(s.label).includes(query));
  return named.length || !matchesListing(camp, query) ? named : dates;
}
