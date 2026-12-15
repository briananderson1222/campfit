"use client";

import { PlacesPicker } from './places-picker';
import { placesPath, type Places } from '@/lib/places';
import { WeekCalendar } from './week-calendar';
import { calendarCamp } from '@/lib/browse-camp';
import { useListHistory, resumeAreaList } from "@/lib/use-list-history";
import { useSearchOutcome } from './site-metrics';
import { Fragment, memo, useDeferredValue, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { FollowButton } from "./follows";
import { CampCard } from "./camp-card";
import { SearchBar } from "./search-bar";
import { CampFiltersPanel } from "./camp-filters";
import type { BrowseCamp } from "@/lib/browse-camp";
import { coverageText, reviewText, seasonSessions, type seasonCoverage } from "@/lib/season-coverage";
import { SUMMER_YEAR, SUMMER_WEEKS, scheduledInWeek, type CampCategory, type CampFilters } from "@/lib/types";
import { formatRegistrationDate } from "@/lib/date-format";
import { cn, lowestRate } from "@/lib/utils";
import { browseOptions, filterCamps, searchCamps } from "@/lib/camp-search";
import { useSearchInput } from "@/lib/use-search-input";
import { useHydrated } from "@/lib/use-hydrated";
import { useCommunity } from "@/lib/community-context";
import { routes } from "@/lib/routes";

interface CampExplorerProps {
  initialWeek?: string;
  initialCity?: string;
  initialPlaces?: Places;
  calendar?: boolean;
  camps: BrowseCamp[];
  coverage: ReturnType<typeof seasonCoverage>;
}

const batch = 18;

export function CampExplorer({ camps, coverage, initialWeek, initialCity, initialPlaces, calendar }: CampExplorerProps) {
  const { slug, displayName } = useCommunity();
  const ready = useHydrated();
  const { query, setQuery, inputRef } = useSearchInput();
  const options = useMemo(() => browseOptions(camps), [camps]);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<CampFilters>({week:initialWeek, city:initialCity, ...initialPlaces});
  const effective = useMemo<CampFilters>(() => calendar ?
    {...filters, sessionYear:SUMMER_YEAR, dateView:'summer'} : filters,[calendar,filters]);
  const search = useDeferredValue(query);
  const [sort, setSort] = useState("default");
  const resultKey = JSON.stringify([filters, query, sort]);
  const [expanded, setExpanded] = useState({key:"", limit:batch});
  const limit = expanded.key === resultKey ? expanded.limit : batch;
  const [restoredSearch, setRestoredSearch] = useState("");
  useListHistory("camps:"+slug+":"+SUMMER_YEAR+":"+(initialWeek ?? "")+":"+(initialCity ?? "")+(initialPlaces ? ":places" : ""),
    {filters,query,sort,showFilters,limit}, saved => {
      setQuery(saved.query);
      setFilters(saved.filters);
      setSort(saved.sort);
      setShowFilters(saved.showFilters);
      setExpanded({key:JSON.stringify([saved.filters,saved.query,saved.sort]),limit:saved.limit});
      setRestoredSearch(JSON.stringify([saved.filters,saved.query]));
    });
  const reviews = reviewText(coverage);
  const weeks = useMemo(() => SUMMER_WEEKS.filter(week =>
    week.start === initialWeek || camps.some(camp => scheduledInWeek(camp, week))), [camps, initialWeek]);

  const pending = effective.dateView === "pending";
  const moreFilters = [filters.ageGroup, filters.campType, filters.maxCost, filters.category,
    filters.dayHours, filters.dateView || filters.sessionYear].filter(Boolean).length;
  const results = useMemo(() => {
    const rows = searchCamps(camps, { ...effective, query: search });
    if (sort === "name") rows.sort((a, b) => a.camp.name.localeCompare(b.camp.name, 'en'));
    if (sort === "date") rows.sort((a, b) =>
      (a.dates[0]?.startDate ?? "9999").localeCompare(b.dates[0]?.startDate ?? "9999"));
    if (sort === "price") rows.sort((a, b) =>
      (lowestRate(a.camp.pricing, "PER_WEEK")?.amount ?? Infinity) -
      (lowestRate(b.camp.pricing, "PER_WEEK")?.amount ?? Infinity));
    if (sort === "opening") rows.sort((a, b) =>
      (a.camp.registrationOpenDate || "9999").localeCompare(b.camp.registrationOpenDate || "9999"));
    return rows;
  }, [camps, effective, search, sort]);

  const filtered = !!query.trim() || Object.values(filters).some(v => v !== undefined);
  const calendarRows = useMemo(() => calendar
    ? results.slice(0, limit).map(({camp, dates}) => calendarCamp({...camp,schedules:dates})) : [],
    [calendar, results, limit]);
  const widenCity = !results.length && !!(filters.city || filters.cities || filters.areas) &&
    filterCamps(camps,{...effective,city:undefined,cities:undefined,areas:undefined,query:search}).length > 0;
  const widenWeek = !results.length && !!filters.week &&
    filterCamps(camps,{...effective,week:undefined,query:search}).length > 0;
  useSearchOutcome(filtered, query !== search, JSON.stringify([filters, search]), results.length > 0, restoredSearch,
    widenCity ? 'search_widen_city' : widenWeek ? 'search_widen_week' : undefined);
  const opening = results.reduce<BrowseCamp | undefined>((first, {camp}) =>
    camp.registrationStatus === 'COMING_SOON' && camp.registrationOpenDate &&
    (!first?.registrationOpenDate || camp.registrationOpenDate < first.registrationOpenDate) ? camp : first, undefined);
  const clear = () => { setQuery(""); setFilters({}); setExpanded({key:"",limit:batch}); };
  const chip = (active: boolean) => cn("filter-chip", active ? "filter-chip-active" : "filter-chip-inactive");
  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 py-3 sm:py-8">
      <header className="space-y-2">
        <div className="flex items-center justify-between gap-3 text-sm font-semibold">
          <Link href="/" className="underline underline-offset-4">Change area</Link>
          {initialPlaces ? <Link href={placesPath(filters,!calendar)} onNavigate={()=>resumeAreaList(placesPath(filters,!calendar))} className="inline-flex gap-2 items-center py-2 underline underline-offset-4">
            <CalendarDays aria-hidden className="w-4 h-4"/>{calendar?'Camp list':'Summer calendar'}
          </Link> : weeks.length > 0 && <Link href={routes.communityCalendar(slug)} onNavigate={()=>resumeAreaList(routes.communityCalendar(slug))} className="inline-flex gap-2 items-center py-2 underline underline-offset-4">
            <CalendarDays aria-hidden className="w-4 h-4"/> Summer calendar
          </Link>}
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-bark-700 dark:text-cream-100">
          {calendar ? 'Summer '+SUMMER_YEAR+' calendar in ' : 'Find camps in '}{slug === "denver" ? "the Denver area" : displayName}
        </h1>
        {slug === 'denver' && <p className="text-sm">Includes nearby towns and overnight camps farther away.</p>}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-bark-500 dark:text-cream-300">
          <p>{coverageText(coverage)}</p>
          {reviews && <details className="max-w-xl">
            <summary className="cursor-pointer font-semibold underline underline-offset-4">How we check dates</summary>
            <p className="py-2">{reviews} <Link className="underline" href="/bot#date-checks">Review process</Link></p>
          </details>}
        </div>
      </header>
      {initialPlaces ? <PlacesPicker cities={options.cities} filters={filters} onChange={setFilters} ready={ready}/> :
        <Link className="inline-block mt-1 py-2 text-sm font-semibold underline" href={placesPath({cities:filters.city?[filters.city]:undefined})}>Search across Colorado cities</Link>}
      <div className="mt-2 min-w-0">
        <SearchBar activeFilters={moreFilters} inputRef={inputRef} filtersOpen={showFilters} ready={ready} value={query}
          onChange={setQuery} onFilterToggle={() => setShowFilters(!showFilters)} size="lg" />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
        {weeks.length > 0 && <label className="grid min-w-0 gap-1 text-sm font-semibold">
          Summer week
          <select className="input-field h-12 min-w-0 text-base font-normal" aria-label="Summer week" disabled={!ready || pending}
            value={filters.week ?? ""} onChange={e => setFilters({ ...filters, week: e.target.value || undefined })}>
            <option value="">Any week</option>
            {weeks.map(w => <option key={w.start} value={w.start}>{w.label}</option>)}
          </select>
        </label>}
        {!initialPlaces && options.locations.length > 0 && (
          <label className="grid min-w-0 gap-1 text-sm font-semibold">
            City or neighborhood
            <select aria-label="City or neighborhood" className="input-field h-12 min-w-0 text-base font-normal" disabled={!ready}
              value={filters.city ?? filters.neighborhood ?? ""} onChange={e => {
                const place = e.target.value;
                const isCity = options.cities.includes(place);
                setFilters({...filters, city:isCity ? place : undefined, neighborhood:isCity ? undefined : place || undefined});
              }}>
              <option value="">All cities and neighborhoods</option>
              <optgroup label="Cities">
                {options.cities.map(city => <option key={city}>{city}</option>)}
              </optgroup>
              {options.locations.length > options.cities.length && <optgroup label="Neighborhoods and other locations">
                {options.locations.filter(place => !options.cities.includes(place)).map(place => <option key={place}>{place}</option>)}
              </optgroup>}
            </select>
          </label>
        )}
        {!calendar && <label className={cn("grid min-w-0 gap-1 text-sm font-semibold", !showFilters && !filters.dateView && !filters.sessionYear && "max-sm:hidden")}>
          Session dates
          <select className="input-field h-12 min-w-0 text-base font-normal" aria-label="Session dates"
            disabled={!ready} value={filters.dateView ?? (filters.sessionYear ? "year" : "")}
            onChange={e => {
              const yearOnly = e.target.value === "year";
              const dateView = yearOnly ? undefined : e.target.value as CampFilters["dateView"] || undefined;
              setFilters(f => ({ ...f, dateView, sessionYear: yearOnly || dateView === "summer" ? coverage.year : undefined,
                ...(dateView === "pending" ? { week: undefined, dayHours: undefined } : {}) }));
            }}>
            <option value="">All listings</option>
            <option value="year">Any {coverage.year} date</option>
            <option value="summer">Summer {coverage.year}</option>
            <option value="upcoming">All upcoming dates</option>
            <option value="pending">{coverage.year} schedule pending ({camps.length - coverage.listings})</option>
          </select>
        </label>}
      </div>
      <div className={cn("my-4 flex flex-wrap items-center gap-2", !showFilters && !filters.category && !filters.dayHours && "max-sm:hidden")}>
        {camps.some(c => c.schedules.length > 0) && <button disabled={!ready || pending} aria-pressed={!!filters.dayHours}
          onClick={() => setFilters(f => ({ ...f, dayHours: f.dayHours ? undefined : '09-16' }))}
          className={chip(!!filters.dayHours)}>Covers 9 AM–4 PM</button>}
        {options.categories.length > 5 && <select className="input-field h-12 min-w-0 flex-1 basis-40 text-base md:hidden" aria-label="Activity"
          disabled={!ready} value={filters.category ?? ""}
          onChange={e => setFilters({...filters, category: e.target.value as CampCategory || undefined})}>
          <option value="">Any activity</option>
          {options.categories.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>}
        {options.categories.map(([key, label]) => (
          <button key={key} disabled={!ready} aria-pressed={filters.category === key}
            onClick={() => setFilters(f => ({ ...f, category: f.category === key ? undefined : key as CampCategory }))}
            className={cn(chip(filters.category === key), options.categories.length > 5 && "hidden md:inline-flex")}>{label}</button>
        ))}
      </div>
      {filters.dayHours && <p className="my-3 text-sm">Only sessions with listed hours starting by 9 AM and ending at or after 4 PM. Check individual days and breaks. Optional care is excluded.</p>}
      <CampFiltersPanel options={options} weeks={weeks} filters={filters}
        onFiltersChange={setFilters} onClose={() => setShowFilters(false)} show={showFilters}/>
      {pending ? <p className="text-sm">Choose a camp to follow its dates. Week and hour filters need a published schedule.</p> :
        <FollowButton area={slug} name={displayName} filters={effective} options={options} restore={setFilters} hasQuery={!!query.trim()}/>}
      <section aria-busy={query !== search} className="mt-4 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 aria-live="polite" className="section-heading">
            {results.length} {results.length === 1 ? 'camp' : 'camps'}{filtered ? ' found' : ''}
          </h2>
          {filtered && results.length > 0 && <button className="text-sm underline py-2" onClick={clear}>Clear all filters</button>}
          <label className="flex min-w-0 max-w-full items-center gap-2 text-sm font-semibold">
            Sort
            <select disabled={!ready} value={sort} onChange={e => setSort(e.target.value)}
              className="input-field h-11 min-w-0 flex-1 px-2 py-2 text-sm font-normal sm:w-auto" aria-label="Sort camps">
              <option value="default">Recommended</option>
              <option value="date">Next session</option>
              <option value="opening">Registration opens</option>
              <option value="price">Lowest weekly price</option>
              <option value="name">Name (A–Z)</option>
            </select>
          </label>
        </div>
        {opening && sort !== 'opening' && <p className="mb-4 text-sm">
          <Link className="font-semibold underline" prefetch={false} href={routes.campDetail(opening.communitySlug ?? slug, opening.slug)}>{opening.name}</Link>
          {' '}opens {formatRegistrationDate(opening.registrationOpenDate!, opening.registrationOpenTime)}.{' '}
          <button disabled={!ready} className="underline" onClick={() => setSort('opening')}>Sort by registration</button>
        </p>}
        {sort === "price" && <p className="text-sm mb-4">Camps without a weekly rate appear last. Check which sessions the rate covers.</p>}
        {sort === "opening" && <p className="text-sm mb-4">Upcoming openings appear first. Times are Mountain time. Check availability with the provider.</p>}
        {!results.length ? (
          <div className="text-center py-10 space-y-3">
            <h3 className="font-display font-bold text-lg">No camps found</h3>
            {widenCity &&
              <button className="btn-primary" onClick={() => setFilters({...filters,city:undefined,cities:undefined,areas:undefined})}>Try all cities</button>}
            {widenWeek &&
              <button onClick={() => setFilters({ ...filters, week: undefined })} className="btn-primary mx-2">Try any week</button>}
            <button onClick={clear} className="btn-secondary">Clear all filters</button>
          </div>
        ) : calendar ? <>
          <WeekCalendar camps={calendarRows} selectedWeek={filters.week}/>
          {limit < results.length && <button className="btn-secondary mt-5" onClick={()=>setExpanded({key:resultKey,limit:limit+batch})}>Show more camps</button>}
        </> : <CampResults limit={limit} onMore={() => setExpanded({key:resultKey, limit:limit+batch})} rows={results} groupPending={sort === "default" && !filters.dateView && !filters.sessionYear} weeklyOnly={!!filters.maxCost || sort === 'price'}/>}
      </section>
    </div>
  );
}

// Keep a crawlable, keyboard-accessible index even before JavaScript loads.
// Searching and sorting always operate on the complete community.
const CampResults = memo(function CampResults({ rows, weeklyOnly, groupPending, limit, onMore }: {
  limit: number; onMore: () => void;
  groupPending: boolean;
  rows: { camp: BrowseCamp; dates: BrowseCamp["schedules"] }[]; weeklyOnly: boolean;
}) {
  const divider = groupPending ? rows.findIndex(({camp}) => !seasonSessions(camp).length) : -1;
  const { slug } = useCommunity();
  return <>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
      {rows.slice(0, limit).map(({camp, dates}, index) => (
        <Fragment key={camp.id}>
          {index === divider && <h3 className="col-span-full text-lg font-bold mt-3">Waiting for {SUMMER_YEAR} dates</h3>}
          <CampCard camp={camp} dates={dates} weeklyOnly={weeklyOnly}/>
        </Fragment>
      ))}
    </div>
    {rows.length > batch && <div className="text-center my-6 space-y-2">
      <p role="status" className="text-sm">Showing {Math.min(limit, rows.length)} of {rows.length} camps</p>
      {limit < rows.length && <button className="btn-secondary" onClick={onMore}>
        Show {Math.min(batch, rows.length - limit)} more camps
      </button>}
    </div>}
    {limit < rows.length && <details className="glass-panel p-4">
      <summary className="font-semibold cursor-pointer">Browse all {rows.length} names</summary>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(({camp}) => <li key={camp.id}><a className="underline block py-2" href={routes.campDetail(camp.communitySlug ?? slug, camp.slug)}>{camp.name}</a></li>)}
      </ul>
    </details>}
  </>;
});
