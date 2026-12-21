import { aftercareLabel, isPickupTime } from './aftercare';
import { areas, areaName } from './communities';
import { selectedValues, parseSelection } from '@kontourai/directory';
import { AGE_RANGES, CATEGORY_LABELS, CAMP_TYPE_LABELS, SUMMER_WEEKS, SUMMER_YEAR, summerWeeks, type CampFilters } from './types';
import type { browseOptions } from './camp-search';

export type Preferences = Pick<CampFilters, 'category' | 'campType' | 'areas' | 'cities' | 'city' | 'neighborhood' | 'week' | 'aftercare' | 'dayHours' | 'sessionYear' | 'dateView' | 'maxCost'> & { grade?: number; campId?: string; updates?: true };

export function preferences(f: CampFilters): Preferences {
  return { areas:f.areas, cities:f.cities, dateView: f.dateView, category: f.category, campType: f.campType, city: f.city, neighborhood: f.neighborhood,
    week: f.week, aftercare: f.aftercare, dayHours: f.dayHours, sessionYear: f.sessionYear, maxCost: f.maxCost, grade: f.ageGroup?.minGrade };
}

/** `pending` reopens a browsing search with schedules pending; a follow can never select it. */
export function parsePreferences(input: unknown, options: ReturnType<typeof browseOptions>, { pending = false } = {}): Preferences | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { cities, areas: regions, ...rest } = input as Record<string,unknown>;
  if ((cities !== undefined || regions !== undefined) && 'city' in rest) return null;
  const selected = parseSelection({
    category: options.categories.map(([key]) => key as keyof typeof CATEGORY_LABELS),
    campType: options.campTypes.map(([key]) => key as keyof typeof CAMP_TYPE_LABELS),
    city: options.cities,
    neighborhood: options.locations,
    aftercare: isPickupTime(rest.aftercare) ? [rest.aftercare] : [],
    dayHours: ['09-16'] as const,
    grade: AGE_RANGES.map(range => range.minGrade),
    maxCost: [200, 300, 500],
    dateView: pending ? ['summer', 'upcoming', 'pending'] as const : ['summer', 'upcoming'] as const,
    sessionYear: [SUMMER_YEAR],
    week: SUMMER_WEEKS.map(w => w.start),
  }, rest);
  if (!selected) return null;
  const result: Preferences = selected;
  if (cities !== undefined) {
    const choices = selectedValues(options.cities, cities);
    if (!choices) return null;
    result.cities = choices;
  }
  if (regions !== undefined) {
    const choices = selectedValues(areas.map(area => area.slug), regions);
    if (!choices) return null;
    result.areas = choices;
  }
  return result;
}

export function describePreferences(p: Preferences) {
  return [
    p.category && CATEGORY_LABELS[p.category], p.campType && CAMP_TYPE_LABELS[p.campType],
    p.areas?.map(slug => slug === 'denver' ? 'Denver metro' : areaName(slug) + ' area').join(', '), p.cities?.join(', '), p.city, p.neighborhood, AGE_RANGES.find(a => a.minGrade === p.grade)?.label,
    p.dateView === 'pending' && SUMMER_YEAR + ' dates pending', p.dateView === 'summer' && 'Summer', p.dateView === 'upcoming' && 'Upcoming dates',
    p.aftercare && aftercareLabel(p.aftercare),
    p.dayHours && '9 AM to 4 PM covered',
    p.maxCost && 'Under $' + p.maxCost + '/week',
    p.week ? summerWeeks(Number(p.week.slice(0, 4))).find(w => w.start === p.week)?.label + ', ' + p.week.slice(0,4) : p.sessionYear,
  ].filter(Boolean).join(' · ') || 'All camps';
}
