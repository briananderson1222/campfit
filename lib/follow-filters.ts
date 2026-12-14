import { parseSelection } from '@kontourai/directory';
import { AGE_RANGES, CATEGORY_LABELS, CAMP_TYPE_LABELS, SUMMER_WEEKS, SUMMER_YEAR, summerWeeks, type CampFilters } from './types';
import type { browseOptions } from './camp-search';

export type Preferences = Pick<CampFilters, 'category' | 'campType' | 'city' | 'neighborhood' | 'week' | 'dayHours' | 'sessionYear' | 'dateView' | 'maxCost'> & { grade?: number; campId?: string };

export function preferences(f: CampFilters): Preferences {
  return { dateView: f.dateView, category: f.category, campType: f.campType, city: f.city, neighborhood: f.neighborhood,
    week: f.week, dayHours: f.dayHours, sessionYear: f.sessionYear, maxCost: f.maxCost, grade: f.ageGroup?.minGrade };
}

export function parsePreferences(input: unknown, options: ReturnType<typeof browseOptions>): Preferences | null {
  return parseSelection({
    category: options.categories.map(([key]) => key as keyof typeof CATEGORY_LABELS),
    campType: options.campTypes.map(([key]) => key as keyof typeof CAMP_TYPE_LABELS),
    city: options.cities,
    neighborhood: options.locations,
    dayHours: ['09-16'] as const,
    grade: AGE_RANGES.map(range => range.minGrade),
    maxCost: [200, 300, 500],
    dateView: ['summer', 'upcoming'] as const,
    sessionYear: [SUMMER_YEAR],
    week: SUMMER_WEEKS.map(w => w.start),
  }, input);
}

export function describePreferences(p: Preferences) {
  return [
    p.category && CATEGORY_LABELS[p.category], p.campType && CAMP_TYPE_LABELS[p.campType],
    p.city, p.neighborhood, AGE_RANGES.find(a => a.minGrade === p.grade)?.label,
    p.dateView === 'summer' && 'Summer', p.dateView === 'upcoming' && 'Upcoming dates',
    p.dayHours && '9 AM to 4 PM covered',
    p.maxCost && 'Under $' + p.maxCost + '/week',
    p.week ? summerWeeks(Number(p.week.slice(0, 4))).find(w => w.start === p.week)?.label + ', ' + p.week.slice(0,4) : p.sessionYear,
  ].filter(Boolean).join(' · ') || 'All camps';
}
