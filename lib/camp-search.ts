import {
  type Camp, type CampFilters, CATEGORY_LABELS, CAMP_TYPE_LABELS,
  scheduledInWeek, SUMMER_WEEKS,
} from "./types";
import { seasonSessions } from './season-coverage';
import { lowestRate, matchesAgeGroup } from "./utils";

// Some listings predate the multi-select fields. Use the same fallback as the cards.
function categories(camp: Camp) {
  return camp.categories?.length ? camp.categories : [camp.category];
}

function types(camp: Camp) {
  return camp.campTypes?.length ? camp.campTypes : [camp.campType];
}

function locations(camp: Camp) {
  return [camp.neighborhood?.trim(), camp.city?.trim()].filter(Boolean);
}

export function browseOptions(camps: Camp[]) {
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

export function filterCamps(camps: Camp[], filters: CampFilters) {
  const query = normalize(filters.query ?? "");
  const week = filters.week && SUMMER_WEEKS.find(w => w.start === filters.week);
  if (filters.week && !week) return [];
  return camps.filter(camp => {
    if (filters.category && !categories(camp).includes(filters.category)) return false;
    if (filters.campType && !types(camp).includes(filters.campType)) return false;
    if (filters.neighborhood && !locations(camp).includes(filters.neighborhood)) return false;
    const group = filters.ageGroup;
    if (group && !camp.ageGroups.some(ages => matchesAgeGroup(ages, group))) return false;
    if (filters.maxCost) {
      const weekly = lowestRate(camp.pricing, "PER_WEEK");
      if (!weekly || weekly.amount >= filters.maxCost) return false;
    }
    const schedules = filters.sessionYear ? seasonSessions(camp, filters.sessionYear) : camp.schedules;
    if (filters.sessionYear && !schedules.length) return false;
    if (week && !scheduledInWeek({ schedules }, week)) return false;
    if (!query) return true;

    const fields = [
      camp.name, camp.description, camp.organizationName, ...locations(camp),
      ...categories(camp).map(key => CATEGORY_LABELS[key]),
      ...types(camp).map(key => CAMP_TYPE_LABELS[key]),
    ];
    if (fields.some(field => field && normalize(field).includes(query))) return true;
    // A named activity in July must not qualify a different session in June.
    return schedules.some(session => session.label && normalize(session.label).includes(query)
      && (!week || scheduledInWeek({ schedules: [session] }, week)));
  });
}
