"use client";

import { useListHistory } from "@/lib/use-list-history";
import { venueCities } from "@/lib/venue";
import { useSearchOutcome } from "./site-metrics";
import Link from "next/link";
import type { CalendarCamp } from "@/lib/browse-camp";
import { useCommunity } from "@/lib/community-context";
import { routes } from "@/lib/routes";
import { memo, useDeferredValue, useState, useMemo } from "react";
import { CalendarDays, SlidersHorizontal } from "lucide-react";
import { WeekCalendar } from "@/components/week-calendar";
import {
  SUMMER_YEAR, SUMMER_WEEKS,
  AGE_RANGES,
  CampCategory,
  CampType,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { classifications, matchesProgram } from "@/lib/camp-search";
import { useHydrated } from "@/lib/use-hydrated";

const AGE_FILTERS = [{ label: "All Ages", minAge: 0, maxAge: 99, minGrade: -1, maxGrade: 12 }, ...AGE_RANGES];

interface CalendarExplorerProps {
  camps: CalendarCamp[];
}

export function CalendarExplorer({ camps }: CalendarExplorerProps) {
  const { slug, displayName } = useCommunity();
  const [selectedCategory, setSelectedCategory] = useState<CampCategory | "ALL">("ALL");
  const [selectedAge, setSelectedAge] = useState(AGE_FILTERS[0]);
  const [selectedType, setSelectedType] = useState<CampType | "ALL">("ALL");

  const cities = useMemo(() => venueCities(camps), [camps]);
  const [city,setCity] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [selectedWeek, setSelectedWeek] = useState("");
  const index = SUMMER_WEEKS.findIndex(item => item.start === selectedWeek);
  const ready = useHydrated();
  const [query,setQuery] = useState("");
  const [expanded,setExpanded] = useState({ key:"",limit:20 });
  const [restoredSearch,setRestoredSearch] = useState("");
  const search = useDeferredValue(query.trim().toLowerCase());
  const filteredCamps = useMemo(() => {
    const filters = {
      category: selectedCategory === "ALL" ? undefined : selectedCategory,
      campType: selectedType === "ALL" ? undefined : selectedType,
      ageGroup: selectedAge === AGE_FILTERS[0] ? undefined : selectedAge,
    };
    return camps.filter(camp => (!city || camp.city === city) && (index < 0 || camp.anchors[index]) &&
      matchesProgram(camp, filters) && (camp.name.toLowerCase().includes(search) || camp.city.toLowerCase().includes(search)));
  }, [camps, selectedCategory, selectedAge, selectedType, index, search, city]);
  const resultKey = JSON.stringify([selectedCategory,selectedType,selectedAge.label,index,search,city]);
  const limit = expanded.key === resultKey ? expanded.limit : 20;
  useListHistory("calendar:"+slug+":"+SUMMER_YEAR,
    {selectedCategory,selectedAge,selectedType,selectedWeek,query,limit,city,showFilters}, saved => {
      const age = AGE_FILTERS.find(a => a.label === saved.selectedAge.label) ?? AGE_FILTERS[0];
      const key = JSON.stringify([saved.selectedCategory,saved.selectedType,age.label,
        SUMMER_WEEKS.findIndex(w=>w.start===saved.selectedWeek),saved.query.trim().toLowerCase(),saved.city]);
      setShowFilters(saved.showFilters ?? false);
      setCity(saved.city);
      setSelectedCategory(saved.selectedCategory);
      setSelectedType(saved.selectedType);
      setSelectedAge(age);
      setSelectedWeek(saved.selectedWeek);
      setQuery(saved.query);
      setExpanded({key,limit:saved.limit});
      setRestoredSearch(key);
    });
  const pending = search !== query.trim().toLowerCase();
  useSearchOutcome(!!search || !!city || selectedCategory !== "ALL" || selectedType !== "ALL" ||
    selectedAge !== AGE_FILTERS[0] || index >= 0, pending, resultKey, filteredCamps.length > 0, restoredSearch);
  const options = useMemo(() => classifications(camps), [camps]);
  const categories = [["ALL", "All Categories"], ...options.categories];
  const campTypes = [["ALL", "All Types"], ...options.campTypes];

  const activeFilters = [
    selectedCategory !== "ALL" && categories.find(([key]) => key === selectedCategory)?.[1],
    selectedType !== "ALL" && campTypes.find(([key]) => key === selectedType)?.[1],
    selectedAge !== AGE_FILTERS[0] && selectedAge.label,
  ].filter(Boolean);

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 py-8 sm:py-12">
      {/* Header */}
      <div className="mb-5 animate-fade-up">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-2xl bg-pine-600 flex items-center justify-center">
            <CalendarDays className="w-5 h-5 text-cream-100" />
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-bark-700 tracking-tight">
            Summer {SUMMER_YEAR} Calendar
          </h1>
        </div>
        <p className="text-sm text-bark-400 sm:ml-[52px]">
          {camps.length ? "Choose a week to see camps that meet during it. Check exact dates and open spots with the provider." :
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
      <div className="glass-panel p-4 mb-5 animate-fade-up stagger-1">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
            <label className="grid min-w-0 gap-1 text-sm font-semibold">
              Camp name
              <input className="input-field h-12 min-w-0 text-base font-normal" type="search" aria-label="Find a camp on the calendar"
                placeholder="Find a camp by name" value={query} disabled={!ready} onChange={e => setQuery(e.target.value)} />
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-semibold">
              Summer week
              <select disabled={!ready} value={selectedWeek} onChange={event => setSelectedWeek(event.target.value)}
                className="input-field h-12 min-w-0 text-base font-normal">
                <option value="">All weeks</option>
                {SUMMER_WEEKS.map(item => <option key={item.start} value={item.start}>{item.label}</option>)}
              </select>
            </label>
            {cities.length > 1 && <label className="grid min-w-0 gap-1 text-sm font-semibold">
              City
              <select aria-label="Calendar city" disabled={!ready} className="input-field h-12 min-w-0 text-base font-normal"
                value={city} onChange={event => setCity(event.target.value)}>
                <option value="">All cities</option>
                {cities.map(name => <option key={name}>{name}</option>)}
              </select>
            </label>}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-bark-400">
            <button type="button" aria-expanded={showFilters} aria-controls="calendar-options"
              className="btn-secondary min-h-11 px-3" disabled={!ready} onClick={() => setShowFilters(open => !open)}>
              <SlidersHorizontal className="w-4 h-4" /> {showFilters ? 'Hide filters' : 'More filters'}
            </button>
            {(query || city || selectedCategory !== "ALL" || selectedType !== "ALL" || selectedAge !== AGE_FILTERS[0] || selectedWeek) &&
              <button className="ml-auto underline min-h-11 text-sm" onClick={() => {
                setCity(""); setQuery(""); setSelectedCategory("ALL"); setSelectedType("ALL"); setSelectedAge(AGE_FILTERS[0]);
                setSelectedWeek(""); setExpanded({key:"",limit:20});
              }}>Clear all filters</button>}
          </div>
          {!showFilters && activeFilters.length > 0 && <p className="text-sm font-semibold">
            {activeFilters.join(' · ')}
          </p>}
          <div id="calendar-options" hidden={!showFilters} className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-bark-400 uppercase tracking-wider mb-2 block">
                Category
              </label>
              <div className="flex flex-wrap gap-2">
                {categories.map(([key, label]) => (
                  <button
                    key={key}
                    disabled={!ready}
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
                      disabled={!ready}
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
                      disabled={!ready}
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
      </div>

      <p role="status" className="mb-3 text-sm font-semibold text-bark-400">
        {filteredCamps.length <= 20 ? "Showing" : "Matched"} {filteredCamps.length} of {camps.length} scheduled {camps.length === 1 ? "camp" : "camps"}
      </p>
      {/* Legend */}
      <div className="hidden lg:flex flex-wrap items-center gap-4 mb-4 text-xs text-bark-300 animate-fade-up stagger-2">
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
      <div aria-busy={pending} className="glass-panel p-4 sm:p-6 animate-fade-up stagger-3">
        {filteredCamps.length === 0 ? (
          <div className="text-center py-16 text-bark-300">
            <CalendarDays className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-display font-semibold text-bark-400">
              No camps match your filters
            </p>
            <p className="text-sm mt-1">Try broadening your search</p>
          </div>
        ) : (
          <CalendarRows limit={limit} onMore={() => setExpanded({key:resultKey,limit:limit+20})}
            camps={filteredCamps} week={selectedWeek} />
        )}
      </div>


      </>
      )}
    </div>
  );
}

const CalendarRows = memo(function CalendarRows({camps,week,limit,onMore}: {camps: CalendarCamp[]; week:string; limit:number; onMore:()=>void}) {
  return <>
    <WeekCalendar camps={camps.slice(0,limit)} selectedWeek={week} />
    {limit < camps.length && <div className="mt-5 text-center">
      <button className="btn-secondary" onClick={onMore}>
        Show {Math.min(20,camps.length-limit)} more camps
      </button>
    </div>}
  </>;
});
