"use client";

import { useState, useMemo } from "react";
import { Mountain, ArrowRight, Sparkles, Sun, TreePine } from "lucide-react";
import Link from "next/link";
import { CampCard } from "@/components/camp-card";
import { SearchBar } from "@/components/search-bar";
import { CampFiltersPanel } from "@/components/camp-filters";
import {
  Camp, denverDate,
  SUMMER_WEEKS, SUMMER_YEAR, scheduledInWeek,
  CampCategory,
  CampFilters,
  CATEGORY_LABELS,
} from "@/lib/types";
import { cn, lowestRate } from "@/lib/utils";
import { useCommunity } from "@/lib/community-context";
import { applyDefaultRanking } from "@/lib/trust";
import { routes } from "@/lib/routes";

interface CampExplorerProps {
  camps: Camp[];
  totalCount: number;
}

export function CampExplorer({ camps, totalCount }: CampExplorerProps) {
  const { slug: communitySlug, displayName } = useCommunity();
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<CampFilters>({});

  const weeks = useMemo(() => SUMMER_WEEKS.filter(week =>
    camps.some(camp => scheduledInWeek(camp, week))), [camps]);
  const filteredCamps = useMemo(() => {
    const matched = camps.filter((camp) => {
      if (query) {
        const q = query.toLowerCase();
        const searchable = [
          camp.name,
          camp.description,
          camp.neighborhood,
          camp.category,
        ]
          .join(" ")
          .toLowerCase();
        if (!searchable.includes(q)) return false;
      }

      if (filters.category && !camp.categories?.includes(filters.category)) return false;
      if (filters.campType && !camp.campTypes?.includes(filters.campType)) return false;
      if (filters.neighborhood && camp.neighborhood !== filters.neighborhood)
        return false;

      if (filters.minAge != null || filters.maxAge != null) {
        const hasOverlap = camp.ageGroups.some((ag) => {
          if (ag.minAge == null && ag.maxAge == null) return false;
          const campMin = ag.minAge ?? 0;
          const campMax = ag.maxAge ?? 99;
          return (
            campMin <= (filters.maxAge ?? 99) &&
            campMax >= (filters.minAge ?? 0)
          );
        });
        if (!hasOverlap) return false;
      }

      if (filters.maxCost) {
        const weekly = lowestRate(camp.pricing, "PER_WEEK");
        if (!weekly || weekly.amount >= filters.maxCost) return false;
      }

      if (filters.week) {
        const week = SUMMER_WEEKS.find(w => w.start === filters.week);
        const hasWeek = week && scheduledInWeek(camp, week);
        if (!hasWeek) return false;
      }

      return true;
    });
    // R2/AC2: default browse + search results rank verified camps first
    // (flag-gated via applyDefaultRanking; stable, drops nothing).
    return applyDefaultRanking(matched);
  }, [camps, query, filters]);

  const today = denverDate();
  const comingSoonCamps = camps
    .filter((c) => {
      if (c.registrationStatus !== "COMING_SOON") return false;
      // If registration already opened (today or past), don't show in this section
      if (c.registrationOpenDate && c.registrationOpenDate <= today) return false;
      return true;
    })
    .sort((a, b) => {
      // Camps with a known open date first, sorted soonest first
      if (a.registrationOpenDate && b.registrationOpenDate)
        return a.registrationOpenDate.localeCompare(b.registrationOpenDate);
      if (a.registrationOpenDate) return -1;
      if (b.registrationOpenDate) return 1;
      return 0;
    });

  const categories = Object.entries(CATEGORY_LABELS).filter(([key]) =>
    camps.some((c) => c.category === key)
  );

  const isFiltered =
    !!query ||
    Object.values(filters).some((v) => v !== undefined);

  return (
    <div>
      {/* Hero Section */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-20 -right-20 w-96 h-96 bg-pine-200/20 rounded-full blur-3xl" />
          <div className="absolute top-40 -left-32 w-72 h-72 bg-amber-300/15 rounded-full blur-3xl" />
          <Mountain className="absolute bottom-0 right-10 w-64 h-64 text-pine-600/[0.04]" />
          <TreePine className="absolute bottom-4 right-64 w-32 h-32 text-pine-600/[0.04]" />
          <Sun className="absolute top-8 right-32 w-16 h-16 text-amber-300/20 animate-float" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6 pt-16 sm:pt-24 pb-12 sm:pb-16">
          <div className="max-w-2xl mx-auto text-center mb-10">
            <div className="public-count-chip inline-flex items-center gap-2 px-4 py-1.5 text-sm font-medium mb-6 animate-fade-in">
              <Sparkles className="w-4 h-4" />
              {totalCount} {totalCount === 1 ? "camp" : "camps"}
            </div>

            <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-extrabold text-bark-700 dark:text-cream-200 tracking-tight mb-5 text-balance animate-fade-up">
              Find camps in{" "}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-pine-500 to-pine-400">
                {displayName}
              </span>
            </h1>

            <p className="text-lg text-bark-400 dark:text-cream-400 leading-relaxed max-w-lg mx-auto mb-8 animate-fade-up stagger-1">
              {weeks.length ? "Filter by age, activity, neighborhood or week." :
                `Summer ${SUMMER_YEAR} dates aren’t listed yet. Check each provider for current dates.`} Save camps to get registration alerts.
            </p>

            <div className="max-w-xl mx-auto animate-fade-up stagger-2">
              <SearchBar
                value={query}
                onChange={setQuery}
                onFilterToggle={() => setShowFilters(!showFilters)}
                size="lg"
              />
            </div>
          </div>

          {/* Category pills */}
          <div className="flex flex-wrap justify-center gap-2 animate-fade-up stagger-3">
            {categories.map(([key, label]) => (
              <button
                key={key}
                onClick={() =>
                  setFilters((f) => ({
                    ...f,
                    category:
                      f.category === key ? undefined : (key as CampCategory),
                  }))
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
        </div>
      </section>

      {/* Filters panel */}
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <CampFiltersPanel
          weeks={weeks}
          filters={filters}
          onFiltersChange={setFilters}
          onClose={() => setShowFilters(false)}
          show={showFilters}
        />
      </div>

      {/* Registration opening soon */}
      {comingSoonCamps.length > 0 && !isFiltered && (
        <section className="mx-auto max-w-7xl px-4 sm:px-6 mt-12">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="section-heading flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-amber-300 animate-pulse" />
                Registration Opening Soon
              </h2>
              <p className="text-sm text-bark-300 mt-1">
                Set up alerts so you don&apos;t miss the window
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {comingSoonCamps.slice(0, 6).map((camp, i) => (
              <div
                key={camp.id}
                className="animate-fade-up"
                style={{ animationDelay: `${i * 0.1}s` }}
              >
                <CampCard camp={camp} weeklyOnly={!!filters.maxCost} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* All Camps */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 mt-16 pb-12">
        <div className="flex items-center justify-between mb-6">
          <h2 className="section-heading">
            {isFiltered
              ? `Results (${filteredCamps.length})`
              : "All Camps"}
          </h2>
          <Link
            href={routes.communityCalendar(communitySlug)}
            className="btn-secondary text-sm hidden sm:inline-flex"
          >
            Calendar View
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {filteredCamps.length === 0 ? (
          <div className="text-center py-20">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-cream-200 flex items-center justify-center">
              <Mountain className="w-8 h-8 text-bark-300" />
            </div>
            <h3 className="font-display font-bold text-bark-500 dark:text-cream-400 text-lg mb-2">
              No camps found
            </h3>
            <p className="text-bark-300 dark:text-cream-400 mb-6">
              Try adjusting your filters or search terms
            </p>
            <button
              onClick={() => {
                setQuery("");
                setFilters({});
              }}
              className="btn-secondary"
            >
              Clear all filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredCamps.map((camp, i) => (
              <div
                key={camp.id}
                className="animate-fade-up"
                style={{ animationDelay: `${Math.min(i, 6) * 0.05}s` }}
              >
                <CampCard camp={camp} weeklyOnly={!!filters.maxCost} />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
