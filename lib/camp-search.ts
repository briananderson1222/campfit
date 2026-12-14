import type { BrowseCamp } from './browse-camp';
import {
  type Camp, type CampFilters, CATEGORY_LABELS, CAMP_TYPE_LABELS,
  scheduledInWeek, SUMMER_WEEKS,
} from "./types";
import { clockMinutes } from './ingestion/session-time';
import { seasonSessions } from './season-coverage';
import { lowestRate, matchesAgeGroup } from "./utils";

// Some listings predate the multi-select fields. Use the same fallback as the cards.
function categories(camp: BrowseCamp) {
  return camp.categories?.length ? camp.categories : [camp.category];
}

function types(camp: BrowseCamp) {
  return camp.campTypes?.length ? camp.campTypes : [camp.campType];
}

function locations(camp: BrowseCamp) {
  return [camp.neighborhood?.trim(), camp.city?.trim()].filter(Boolean);
}

export function browseOptions(camps: BrowseCamp[]) {
  const activities = new Set(camps.flatMap(categories));
  const formats = new Set(camps.flatMap(types));
  return {
    categories: Object.entries(CATEGORY_LABELS).filter(([key]) => activities.has(key as Camp["category"])),
    campTypes: Object.entries(CAMP_TYPE_LABELS).filter(([key]) => formats.has(key as Camp["campType"])),
    locations: [...new Set(camps.flatMap(locations))].sort((a, b) => a.localeCompare(b, "en")),
  };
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
  for (const camp of camps) {
    if (filters.category && !categories(camp).includes(filters.category)) continue;
    if (filters.campType && !types(camp).includes(filters.campType)) continue;
    if (filters.neighborhood && !locations(camp).includes(filters.neighborhood)) continue;
    const group = filters.ageGroup;
    if (group && !camp.ageGroups.some(ages => matchesAgeGroup(ages, group))) continue;
    if (filters.maxCost) {
      const weekly = lowestRate(camp.pricing, "PER_WEEK");
      if (!weekly || weekly.amount >= filters.maxCost) continue;
    }
    const dates = matchingSessions(camp, filters, query, week);
    if (!dates.length && (week || filters.sessionYear || filters.dayHours || (query && !matchesListing(camp, query)))) continue;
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
  if (filters.week && !week) return [];
  let dates = filters.sessionYear ? seasonSessions(camp, filters.sessionYear) : camp.schedules;
  if (week) dates = dates.filter(s => scheduledInWeek({ schedules: [s] }, week));
  if (filters.dayHours) dates = dates.filter(s => {
    const start = clockMinutes(s.startTime), end = clockMinutes(s.endTime);
    return start !== null && end !== null && start <= 9 * 60 && end >= 16 * 60;
  });
  if (!query || !dates.length) return dates;
  const named = dates.filter(s => s.label && normalize(s.label).includes(query));
  return named.length || !matchesListing(camp, query) ? named : dates;
}
