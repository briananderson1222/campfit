'use client';

import { CampType, CAMP_TYPE_DESCRIPTIONS, AGE_RANGES, SUMMER_WEEKS, CampFilters } from '@/lib/types';
import { cn } from '@/lib/utils';
import type { browseOptions } from '@/lib/camp-search';

interface CampFiltersProps {
  options: ReturnType<typeof browseOptions>;
  weeks: typeof SUMMER_WEEKS;
  filters: CampFilters;
  statewide: boolean;
  onFiltersChange: (filters: CampFilters) => void;
}

const COST_RANGES = [
  { label: 'Under $200', max: 200 },
  { label: 'Under $300', max: 300 },
  { label: 'Under $500', max: 500 },
  { label: 'Any price', max: undefined },
];

export function CampFiltersPanel({ options, weeks, filters, statewide, onFiltersChange }: CampFiltersProps) {
  const update = (partial: Partial<CampFilters>) => {
    onFiltersChange({ ...filters, ...partial });
  };

  return (
    <div className="space-y-4">
      {/* Camp Type */}
      <FilterSection title="Camp type">
        <div className="flex flex-wrap gap-2">
          {options.campTypes.map(([key, label]) => (
            <button
              key={key}
              aria-pressed={filters.campType === key}
              title={CAMP_TYPE_DESCRIPTIONS[key as CampType]}
              onClick={() =>
                update({
                  campType: filters.campType === key ? undefined : (key as CampType),
                })
              }
              className={cn(
                'filter-chip',
                filters.campType === key ? 'filter-chip-active' : 'filter-chip-inactive',
              )}
            >
              {statewide && key === 'SUMMER_DAY'
                ? 'Day camps'
                : statewide && key === 'SLEEPAWAY'
                  ? 'Overnight'
                  : label}
            </button>
          ))}
        </div>
        {filters.campType && (
          <p className="text-sm text-bark-500 mt-2">{CAMP_TYPE_DESCRIPTIONS[filters.campType]}</p>
        )}
      </FilterSection>

      {/* Age Range */}
      <FilterSection title="Age or grade">
        <p className="mb-2 text-sm text-bark-500">
          We use the grades listed by the camp when available. Otherwise we match by age.
        </p>
        <div className="flex flex-wrap gap-2">
          {AGE_RANGES.map((range) => (
            <button
              key={range.label}
              aria-pressed={filters.ageGroup?.minGrade === range.minGrade}
              onClick={() =>
                update({ ageGroup: filters.ageGroup?.minGrade === range.minGrade ? undefined : range })
              }
              className={cn(
                'filter-chip',
                filters.ageGroup?.minGrade === range.minGrade ? 'filter-chip-active' : 'filter-chip-inactive',
              )}
            >
              {range.label}
            </button>
          ))}
        </div>
      </FilterSection>

      {/* Cost */}
      <FilterSection title="Weekly price">
        <p className="mb-2 text-sm text-bark-500">
          A price limit includes only camps with a listed weekly rate.
        </p>
        <div className="flex flex-wrap gap-2">
          {COST_RANGES.map((range) => (
            <button
              key={range.label}
              aria-pressed={filters.maxCost === range.max}
              onClick={() =>
                update({
                  maxCost: filters.maxCost === range.max ? undefined : range.max,
                })
              }
              className={cn(
                'filter-chip',
                filters.maxCost === range.max ? 'filter-chip-active' : 'filter-chip-inactive',
              )}
            >
              {range.label}
            </button>
          ))}
        </div>
      </FilterSection>

      {!weeks.length && <p className="text-sm text-bark-500">No summer dates listed yet.</p>}
    </div>
  );
}

function FilterSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="text-xs font-semibold text-bark-400 uppercase tracking-wider mb-2.5">{title}</h4>
      {children}
    </div>
  );
}
