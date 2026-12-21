"use client";

import { DistanceChip, DistanceFields, LocateButton, locateHere, showDistance, useLocator, useNearby } from './nearby';
import { withinRadius, type Nearby } from '@/lib/geo/nearby';
import { useListHistory } from "@/lib/use-list-history";
import { venueCities } from "@/lib/venue";
import { useSearchOutcome } from "./site-metrics";
import Link from "next/link";
import { AftercareFilter } from './aftercare-filter';
import { aftercareLabel, pickupOptions, type PickupTime } from '@/lib/aftercare';
import { calendarAftercare, type CalendarCamp } from "@/lib/browse-camp";
import { useCommunity } from "@/lib/community-context";
import { routes } from "@/lib/routes";
import { memo, useCallback, useDeferredValue, useId, useState, useMemo } from "react";
import { DirectoryHeading } from "./directory-heading";
import { CalendarDays } from "lucide-react";
import { SearchBar, type SearchMode } from "./search-bar";
import { useSearchInput } from "@/lib/use-search-input";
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
  const [mode, setMode] = useState<SearchMode>("search");
  const [selectedWeek, setSelectedWeek] = useState("");
  const index = SUMMER_WEEKS.findIndex(item => item.start === selectedWeek);
  const ready = useHydrated();
  const [aftercare, setAftercare] = useState<PickupTime>();
  const [near, setNearby] = useNearby();
  const locator = useLocator();
  // A ZIP, a cleared distance or a restored list supersedes a pending location request.
  const { cancel } = locator;
  const setNear = useCallback((value?: Nearby) => { cancel(); setNearby(value); }, [cancel, setNearby]);
  const zipField = useId();
  const editDistance = () => { setMode("open"); showDistance(zipField); };
  const {query, setQuery, inputRef} = useSearchInput();
  const [expanded,setExpanded] = useState({ key:"",limit:20 });
  const [restoredSearch,setRestoredSearch] = useState("");
  const search = useDeferredValue(query.trim().toLowerCase());
  const { filteredCamps, unknown, pickupChoices } = useMemo(() => {
    const filters = {
      category: selectedCategory === "ALL" ? undefined : selectedCategory,
      campType: selectedType === "ALL" ? undefined : selectedType,
      ageGroup: selectedAge === AGE_FILTERS[0] ? undefined : selectedAge,
    };
    const eligible = camps.filter(camp => (!city || camp.city === city) && (index < 0 || camp.anchors[index]) &&
      matchesProgram(camp, filters) && (camp.name.toLowerCase().includes(search) || camp.organizationName?.toLowerCase().includes(search) || camp.city.toLowerCase().includes(search)));
    const options = withinRadius(eligible, near, camp => camp);
    const pickupChoices = pickupOptions(options.matches.flatMap(camp =>
      camp.care?.filter(session => index < 0 || session.weeks.includes(index)).map(session => session.until) ?? []), aftercare);
    const filtered = aftercare ? withinRadius(calendarAftercare(eligible, aftercare)
      .filter(camp => index < 0 || camp.anchors[index]), near, camp => camp) : options;
    return { filteredCamps: filtered.matches, unknown: filtered.unknown, pickupChoices };
  }, [camps, selectedCategory, selectedAge, selectedType, index, search, city, near, aftercare]);
  const resultKey = JSON.stringify([selectedCategory,selectedType,selectedAge.label,index,search,city,near,aftercare]);
  const limit = expanded.key === resultKey ? expanded.limit : 20;
  useListHistory("calendar:"+slug+":"+SUMMER_YEAR,
    {selectedCategory,selectedAge,selectedType,selectedWeek,query,limit,city,mode,near,aftercare}, saved => {
      const age = AGE_FILTERS.find(a => a.label === saved.selectedAge.label) ?? AGE_FILTERS[0];
      const key = JSON.stringify([saved.selectedCategory,saved.selectedType,age.label,
        SUMMER_WEEKS.findIndex(w=>w.start===saved.selectedWeek),saved.query.trim().toLowerCase(),saved.city,saved.near,saved.aftercare]);
      setMode(saved.mode ?? "search");
      setCity(saved.city);
      setSelectedCategory(saved.selectedCategory);
      setSelectedType(saved.selectedType);
      setSelectedAge(age);
      setSelectedWeek(saved.selectedWeek);
      setNear(saved.near);
      setAftercare(saved.aftercare);
      setQuery(saved.query);
      setExpanded({key,limit:saved.limit});
      setRestoredSearch(key);
    });
  const pending = search !== query.trim().toLowerCase();
  useSearchOutcome(!!aftercare || !!near || !!search || !!city || selectedCategory !== "ALL" || selectedType !== "ALL" ||
    selectedAge !== AGE_FILTERS[0] || index >= 0, pending, resultKey, filteredCamps.length > 0, restoredSearch);
  const options = useMemo(() => classifications(camps), [camps]);
  const categories = [["ALL", "All Categories"], ...options.categories];
  const campTypes = [["ALL", "All Types"], ...options.campTypes];

  const activeFilters = [
    city, SUMMER_WEEKS[index]?.label, aftercare && aftercareLabel(aftercare),
    selectedCategory !== "ALL" && categories.find(([key]) => key === selectedCategory)?.[1],
    selectedType !== "ALL" && campTypes.find(([key]) => key === selectedType)?.[1],
    selectedAge !== AGE_FILTERS[0] && selectedAge.label,
  ].filter(Boolean);

  function resetFilters() {
    setNear(undefined);
    setAftercare(undefined);
    setCity("");
    setSelectedCategory("ALL");
    setSelectedType("ALL");
    setSelectedAge(AGE_FILTERS[0]);
    setSelectedWeek("");
    setExpanded({key:"",limit:20});
  }

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-1 sm:pt-4 pb-12">
      <DirectoryHeading near={near} calendar switchHref={routes.community(slug)}>
        <p>{camps.length ? `Summer ${SUMMER_YEAR} · Check availability with the provider.` :
          `No summer dates are listed for ${displayName} yet.`}</p>
      </DirectoryHeading>

      {!camps.length ? (
        <div className="glass-panel p-6">
          <p className="mb-4">Browse camps by age or activity and check each provider’s website for dates.</p>
          <Link className="btn-primary" href={routes.community(slug)}>Browse camps in {displayName}</Link>
        </div>
      ) : (
      <>
      <SearchBar ready={ready} inputRef={inputRef} activeFilters={activeFilters.length + (near ? 1 : 0)}
        mode={mode} setMode={setMode} value={query} onChange={setQuery}
        onReset={resetFilters} count={filteredCamps.length} summary={activeFilters.join(' · ')} calendar
        locate={<LocateButton locator={locator} ready={ready} onLocate={() => locateHere(locator, slug, displayName, near, setNearby)} />}>
        <DistanceFields id={zipField} slug={slug} place={displayName} near={near} change={setNear} editing={cancel} ready={ready} />
        <div className="grid gap-2 grid-flow-col auto-cols-fr">
          <label className="grid min-w-0">
            <select aria-label="Summer week" disabled={!ready} value={selectedWeek} onChange={event => setSelectedWeek(event.target.value)}
              className="input-field h-12 min-w-0 px-2 sm:px-4 text-base font-normal">
              <option value="">Any week</option>
              {SUMMER_WEEKS.map(item => <option key={item.start} value={item.start}>{item.label}</option>)}
            </select>
          </label>
          {cities.length > 1 && <label className="grid min-w-0 gap-1 text-sm font-semibold">
            <select aria-label="Calendar city" disabled={!ready} className="input-field h-12 min-w-0 px-2 sm:px-4 text-base font-normal"
              value={city} onChange={event => setCity(event.target.value)}>
              <option value="">Any city</option>
              {cities.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>}
        </div>
        <AftercareFilter options={pickupChoices} disabled={!ready} value={aftercare} change={setAftercare} />
        <div className="space-y-4">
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
      </SearchBar>
      <DistanceChip near={near} locator={locator} unknown={unknown} change={setNear} edit={editDistance} />
      <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
        <p role="status" className="text-sm font-semibold text-bark-400 py-2">
          Showing {Math.min(limit, filteredCamps.length)} of {filteredCamps.length > limit ? filteredCamps.length : camps.length}
          {filteredCamps.length > limit && filteredCamps.length !== camps.length ? ' matching' : ' scheduled'} {camps.length === 1 ? "camp" : "camps"}
        </p>
        {(query || activeFilters.length > 0) &&
          <button className="underline min-h-11 text-sm" onClick={() => {
            setMode("search"); setQuery(""); resetFilters();
          }}>Clear all filters</button>}
      </div>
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
            {aftercare && <button className="btn-secondary mt-3" onClick={()=>setAftercare(undefined)}>Remove aftercare filter</button>}
          </div>
        ) : (
          <CalendarRows near={near} limit={limit} onMore={() => setExpanded({key:resultKey,limit:limit+20})}
            camps={filteredCamps} week={selectedWeek} />
        )}
      </div>


      </>
      )}
    </div>
  );
}

const CalendarRows = memo(function CalendarRows({near,camps,week,limit,onMore}: {near?: Nearby; camps: CalendarCamp[]; week:string; limit:number; onMore:()=>void}) {
  return <>
    <WeekCalendar near={near} camps={camps.slice(0,limit)} selectedWeek={week} />
    {limit < camps.length && <div className="mt-5 text-center">
      <button className="btn-secondary" onClick={onMore}>
        Show {Math.min(20,camps.length-limit)} more camps
      </button>
    </div>}
  </>;
});
