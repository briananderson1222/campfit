"use client";

import Link from "next/link";
import { useCommunity } from "@/lib/community-context";
import { routes } from "@/lib/routes";
import { useState, useMemo } from "react";
import { CalendarDays, Filter } from "lucide-react";
import { WeekCalendar } from "@/components/week-calendar";
import {
  Camp,
  SUMMER_YEAR,
  AGE_RANGES,
  CampCategory,
  CampType,
  CATEGORY_LABELS,
  CAMP_TYPE_LABELS,
} from "@/lib/types";
import { cn, matchesAgeGroup } from "@/lib/utils";

const AGE_FILTERS = [{ label: "All Ages", minAge: 0, maxAge: 99, minGrade: -1, maxGrade: 12 }, ...AGE_RANGES];
function hasCategory(camp: Camp, key: string) {
  return camp.categories?.length ? camp.categories.some(category => category === key) : camp.category === key;
}
function hasType(camp: Camp, key: string) {
  return camp.campTypes?.length ? camp.campTypes.some(type => type === key) : camp.campType === key;
}

interface CalendarExplorerProps {
  camps: Camp[];
}

export function CalendarExplorer({ camps }: CalendarExplorerProps) {
  const { slug, displayName } = useCommunity();
  const [selectedCategory, setSelectedCategory] = useState<CampCategory | "ALL">("ALL");
  const [selectedAge, setSelectedAge] = useState(AGE_FILTERS[0]);
  const [selectedType, setSelectedType] = useState<CampType | "ALL">("ALL");

  const filteredCamps = useMemo(() => {
    return camps.filter((camp) => {
      if (selectedCategory !== "ALL" && !hasCategory(camp, selectedCategory))
        return false;
      if (selectedType !== "ALL" && !hasType(camp, selectedType)) return false;
      if (selectedAge !== AGE_FILTERS[0] && !camp.ageGroups.some(group => matchesAgeGroup(group, selectedAge))) return false;
      return true;
    });
  }, [camps, selectedCategory, selectedAge, selectedType]);

  const categories: [string, string][] = [
    ["ALL", "All Categories"],
    ...Object.entries(CATEGORY_LABELS).filter(([key]) =>
      camps.some((c) => hasCategory(c, key))
    ),
  ];

  const campTypes: [string, string][] = [
    ["ALL", "All Types"],
    ...Object.entries(CAMP_TYPE_LABELS).filter(([key]) =>
      camps.some((c) => hasType(c, key))
    ),
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 py-8 sm:py-12">
      {/* Header */}
      <div className="mb-8 animate-fade-up">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-2xl bg-pine-600 flex items-center justify-center">
            <CalendarDays className="w-5 h-5 text-cream-100" />
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-bark-700 tracking-tight">
            Summer {SUMMER_YEAR} Calendar
          </h1>
        </div>
        <p className="text-bark-400 ml-[52px]">
          {camps.length ? "Choose a colored week to see session dates. Check with the provider for open spots." :
            `No summer dates are listed for ${displayName} yet.`}
        </p>
      </div>

      {!camps.length ? (
        <div className="glass-panel p-6">
          <p className="mb-4">Browse camps by age or activity and check each provider’s website for dates.</p>
          <Link className="btn-primary" href={routes.community(slug)}>Browse camps in {displayName}</Link>
        </div>
      ) : (
      <>
      {/* Filters */}
      <div className="glass-panel p-5 mb-8 animate-fade-up stagger-1">
        <div className="flex items-center gap-2 mb-4 text-bark-400">
          <Filter className="w-4 h-4" />
          <span className="text-sm font-medium">Filter camps</span>
        </div>

        <div className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-bark-400 uppercase tracking-wider mb-2 block">
              Category
            </label>
            <div className="flex flex-wrap gap-2">
              {categories.map(([key, label]) => (
                <button
                  key={key}
                  aria-pressed={selectedCategory === key}
                  onClick={() => setSelectedCategory(key as CampCategory | "ALL")}
                  className={cn(
                    "filter-chip text-xs",
                    selectedCategory === key ? "filter-chip-active" : "filter-chip-inactive"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-6">
            <div>
              <label className="text-xs font-semibold text-bark-400 uppercase tracking-wider mb-2 block">
                Camp Type
              </label>
              <div className="flex flex-wrap gap-2">
                {campTypes.map(([key, label]) => (
                  <button
                    key={key}
                    aria-pressed={selectedType === key}
                    onClick={() => setSelectedType(key as CampType | "ALL")}
                    className={cn(
                      "filter-chip text-xs",
                      selectedType === key ? "filter-chip-active" : "filter-chip-inactive"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-bark-400 uppercase tracking-wider mb-2 block">
                Age Group
              </label>
              <div className="flex flex-wrap gap-2">
                {AGE_FILTERS.map((age) => (
                  <button
                    key={age.label}
                    aria-pressed={selectedAge === age}
                    onClick={() => setSelectedAge(age)}
                    className={cn(
                      "filter-chip text-xs",
                      selectedAge.label === age.label ? "filter-chip-active" : "filter-chip-inactive"
                    )}
                  >
                    {age.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 mb-4 text-xs text-bark-300 animate-fade-up stagger-2">
        <span className="font-semibold uppercase tracking-wider">Legend:</span>
        {[
          ["Sports", "bg-terracotta-400/70"],
          ["Arts", "bg-amber-300/70"],
          ["STEM", "bg-sky-400/70"],
          ["Nature", "bg-pine-500/70"],
          ["Theater", "bg-rose-500/70"],
          ["Cooking", "bg-orange-400/70"],
          ["Multi-Activity", "bg-pine-300/70"],
        ].map(([label, color]) => (
          <span key={label} className="flex items-center gap-1.5">
            <span className={`w-4 h-3 rounded ${color}`} />
            {label}
          </span>
        ))}
      </div>

      {/* Calendar */}
      <div className="glass-panel p-4 sm:p-6 animate-fade-up stagger-3">
        {filteredCamps.length === 0 ? (
          <div className="text-center py-16 text-bark-300">
            <CalendarDays className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-display font-semibold text-bark-400">
              No camps match your filters
            </p>
            <p className="text-sm mt-1">Try broadening your search</p>
          </div>
        ) : (
          <WeekCalendar camps={filteredCamps} />
        )}
      </div>

      <p role="status" className="text-center text-xs text-bark-400 mt-6">
        Showing {filteredCamps.length} of {camps.length} scheduled camps
      </p>
      </>
      )}
    </div>
  );
}
