"use client";

import { X } from "lucide-react";
import {
  CampCategory,
  CampType,
  CAMP_TYPE_DESCRIPTIONS,
  AGE_RANGES,
  SUMMER_WEEKS,
  CampFilters,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import type { browseOptions } from "@/lib/camp-search";

interface CampFiltersProps {
  options: ReturnType<typeof browseOptions>;
  weeks: typeof SUMMER_WEEKS;
  filters: CampFilters;
  onFiltersChange: (filters: CampFilters) => void;
  onClose?: () => void;
  show: boolean;
}

const COST_RANGES = [
  { label: "Under $200", max: 200 },
  { label: "Under $300", max: 300 },
  { label: "Under $500", max: 500 },
  { label: "Any price", max: undefined },
];

export function CampFiltersPanel({
  options,
  weeks,
  filters,
  onFiltersChange,
  onClose,
  show,
}: CampFiltersProps) {
  if (!show) return null;

  const update = (partial: Partial<CampFilters>) => {
    onFiltersChange({ ...filters, ...partial });
  };

  const clearAll = () => onFiltersChange({});

  const activeCount = Object.values(filters).filter(
    (v) => v !== undefined && v !== ""
  ).length;

  return (
    <div className="glass-panel p-5 sm:p-6 animate-fade-up">
      <div className="flex items-center justify-between mb-5">
        <h3 className="font-display font-bold text-bark-700 text-lg">
          Filters
          {activeCount > 0 && (
            <span className="ml-2 text-sm font-normal text-bark-300">
              ({activeCount} active)
            </span>
          )}
        </h3>
        <div className="flex items-center gap-2">
          {activeCount > 0 && (
            <button
              onClick={clearAll}
              className="text-sm text-terracotta-400 hover:text-terracotta-500 font-medium transition-colors"
            >
              Clear all
            </button>
          )}
          {onClose && (
            <button
              aria-label="Close filters" onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-cream-200 transition-colors"
            >
              <X className="w-4 h-4 text-bark-400" />
            </button>
          )}
        </div>
      </div>

      <div className="space-y-5">
        {/* Category */}
        <FilterSection title="Category">
          <div className="flex flex-wrap gap-2">
            {options.categories.map(([key, label]) => (
              <button
                key={key}
                aria-pressed={filters.category === key}
                onClick={() =>
                  update({
                    category:
                      filters.category === key
                        ? undefined
                        : (key as CampCategory),
                  })
                }
                className={cn(
                  "filter-chip",
                  filters.category === key
                    ? "filter-chip-active"
                    : "filter-chip-inactive"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </FilterSection>

        {/* Camp Type */}
        <FilterSection title="Camp Type">
          <div className="flex flex-wrap gap-2">
            {options.campTypes.map(([key, label]) => (
              <button
                key={key}
                aria-pressed={filters.campType === key}
                title={CAMP_TYPE_DESCRIPTIONS[key as CampType]}
                onClick={() =>
                  update({
                    campType:
                      filters.campType === key
                        ? undefined
                        : (key as CampType),
                  })
                }
                className={cn(
                  "filter-chip",
                  filters.campType === key
                    ? "filter-chip-active"
                    : "filter-chip-inactive"
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {filters.campType && (
            <p className="text-sm text-bark-500 mt-2">{CAMP_TYPE_DESCRIPTIONS[filters.campType]}</p>
          )}
        </FilterSection>

        {/* Age Range */}
        <FilterSection title="Age or grade">
          <p className="mb-2 text-sm text-bark-500">We use the grades listed by the camp when available. Otherwise we match by age.</p>
          <div className="flex flex-wrap gap-2">
            {AGE_RANGES.map((range) => (
              <button
                key={range.label}
                aria-pressed={filters.ageGroup?.minGrade === range.minGrade}
                onClick={() => update({ ageGroup: filters.ageGroup?.minGrade === range.minGrade ? undefined : range })}
                className={cn(
                  "filter-chip",
                  filters.ageGroup?.minGrade === range.minGrade
                    ? "filter-chip-active"
                    : "filter-chip-inactive"
                )}
              >
                {range.label}
              </button>
            ))}
          </div>
        </FilterSection>

        {options.locations.length > 0 && (
          <FilterSection title="City or neighborhood">
            <select
              aria-label="City or neighborhood"
              className="input-field max-w-sm"
              value={filters.neighborhood ?? ""}
              onChange={e => update({ neighborhood: e.target.value || undefined })}
            >
              <option value="">All locations</option>
              {options.locations.map(place => <option key={place}>{place}</option>)}
            </select>
          </FilterSection>
        )}

        {/* Cost */}
        <FilterSection title="Weekly price">
          <p className="mb-2 text-sm text-bark-500">A price limit includes only camps with a listed weekly rate.</p>
          <div className="flex flex-wrap gap-2">
            {COST_RANGES.map((range) => (
              <button
                key={range.label}
                aria-pressed={filters.maxCost === range.max}
                onClick={() =>
                  update({
                    maxCost:
                      filters.maxCost === range.max ? undefined : range.max,
                  })
                }
                className={cn(
                  "filter-chip",
                  filters.maxCost === range.max
                    ? "filter-chip-active"
                    : "filter-chip-inactive"
                )}
              >
                {range.label}
              </button>
            ))}
          </div>
        </FilterSection>

        {/* Week */}
        <FilterSection title="Scheduled week">
          <div className="flex flex-wrap gap-2">
            {!weeks.length && <p className="text-sm text-bark-500">No summer dates listed yet.</p>}
            {weeks.map((week) => (
              <button
                key={week.start}
                aria-pressed={filters.week === week.start}
                onClick={() =>
                  update({
                    week: filters.week === week.start ? undefined : week.start,
                  })
                }
                className={cn(
                  "filter-chip text-xs",
                  filters.week === week.start
                    ? "filter-chip-active"
                    : "filter-chip-inactive"
                )}
              >
                {week.label}
              </button>
            ))}
          </div>
        </FilterSection>
      </div>
    </div>
  );
}

function FilterSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h4 className="text-xs font-semibold text-bark-400 uppercase tracking-wider mb-2.5">
        {title}
      </h4>
      {children}
    </div>
  );
}
