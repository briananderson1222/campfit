"use client";

import { campaignSource } from '@/lib/registration-campaign';
import { HomePreview } from './premium/preview';
import { aftercareEnd, pickupOptions } from '@/lib/aftercare';
import { AftercareFilter } from './aftercare-filter';
import { PlacesPicker } from './places-picker';
import { placesPath, type Places } from '@/lib/places';
import { WeekCalendar } from './week-calendar';
import { calendarCamp } from '@/lib/browse-camp';
import { DistanceChip, DistanceFields, LocateButton, locateHere, showDistance, useLocator, useNearby } from './nearby';
import { withinRadius, type Nearby } from '@/lib/geo/nearby';
import { useListHistory } from "@/lib/use-list-history";
import { useSearchOutcome } from './site-metrics';
import { ResultsFeedback } from './results-feedback';
import { sendDemand } from './insight-signals';
import { Fragment, memo, useCallback, useDeferredValue, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, Map, X } from "lucide-react";
import { DirectoryHeading, headingAction } from "./directory-heading";
import { FollowButton } from "./follows";
import { CampCard } from "./camp-card";
import { describePreferences, preferences } from "@/lib/follow-filters";
import { SearchBar, type SearchMode } from "./search-bar";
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
import { communityTimeZone, inColorado } from "@/lib/communities";
import { rememberSearch, takeRecentRestore, tabStore } from "@/lib/recent-searches";
import { createClient } from "@/lib/supabase/client";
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
  const [near, setNearby] = useNearby();
  const locator = useLocator();
  // A ZIP, a cleared distance or a restored list supersedes a pending location request.
  const { cancel } = locator;
  const setNear = useCallback((value?: Nearby) => { cancel(); setNearby(value); }, [cancel, setNearby]);
  const zipField = useId();
  const editDistance = () => { setMode("open"); showDistance(zipField); };
  const { query, setQuery, inputRef } = useSearchInput();
  const options = useMemo(() => browseOptions(camps), [camps]);
  const [mode, setMode] = useState<SearchMode>("search");
  const [filters, setFilters] = useState<CampFilters>({week:initialWeek, city:initialCity, ...initialPlaces});
  const effective = useMemo<CampFilters>(() => calendar ?
    {...filters, sessionYear:SUMMER_YEAR, dateView:'summer'} : filters,[calendar,filters]);
  const search = useDeferredValue(query);
  const [sort, setSort] = useState("default");
  const resultKey = JSON.stringify([filters, query, sort, near]);
  const [expanded, setExpanded] = useState({key:"", limit:batch});
  const limit = expanded.key === resultKey ? expanded.limit : batch;
  const [restoredSearch, setRestoredSearch] = useState("");
  // A signed-in parent's chosen filters become a recent search in this tab
  // (lib/recent-searches.ts). Typed text and distance are never included.
  const chosen = JSON.stringify(preferences(filters));
  // A home page recent link reopens its filters here, never as a follow.
  useEffect(() => {
    if (location.hash !== "#recent-search") return;
    const restored = takeRecentRestore(tabStore(), slug, options);
    if (restored) setFilters(restored);
  }, [slug, options]);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => createClient().auth.getSession().then(({ data }) => {
      if (data.session) rememberSearch(tabStore(), data.session.user.id, slug, JSON.parse(chosen));
    }, () => {}), 1500);
    return () => clearTimeout(timer);
  }, [chosen, slug, ready]);
  useListHistory("camps:"+slug+":"+SUMMER_YEAR+":"+(initialWeek ?? "")+":"+(initialCity ?? "")+(initialPlaces ? ":places" : ""),
    {filters,query,sort,mode,limit,near}, saved => {
      setNear(saved.near);
      setQuery(saved.query);
      setFilters(saved.filters);
      setSort(saved.sort);
      setMode(saved.mode ?? "search");
      setExpanded({key:JSON.stringify([saved.filters,saved.query,saved.sort,saved.near]),limit:saved.limit});
      setRestoredSearch(JSON.stringify([saved.filters,saved.query,saved.near]));
    });
  const reviews = reviewText(coverage);
  const weeks = useMemo(() => SUMMER_WEEKS.filter(week =>
    week.start === initialWeek || camps.some(camp => scheduledInWeek(camp, week))), [camps, initialWeek]);

  const pending = effective.dateView === "pending";
  const activeFilters = [filters.week, filters.city || filters.neighborhood, filters.cities, filters.areas,
    filters.ageGroup, filters.campType, filters.maxCost, filters.category,
    filters.aftercare, filters.dayHours, filters.dateView || filters.sessionYear].filter(Boolean).length;
  // The distance counts as a filter; the chip, not the summary, describes it.
  const summary = describePreferences(preferences(filters));
  const { matches: results, unknown } = useMemo(() => {
    const { matches: rows, unknown } = withinRadius(searchCamps(camps, { ...effective, query: search }), near, row => row.camp);
    if (sort === "name") rows.sort((a, b) => a.camp.name.localeCompare(b.camp.name, 'en'));
    if (sort === "date") rows.sort((a, b) =>
      (a.dates[0]?.startDate ?? "9999").localeCompare(b.dates[0]?.startDate ?? "9999"));
    if (sort === "price") rows.sort((a, b) =>
      (lowestRate(a.camp.pricing, "PER_WEEK")?.amount ?? Infinity) -
      (lowestRate(b.camp.pricing, "PER_WEEK")?.amount ?? Infinity));
    if (sort === "opening") rows.sort((a, b) =>
      (a.camp.registrationOpenDate || "9999").localeCompare(b.camp.registrationOpenDate || "9999"));
    return { matches: rows, unknown };
  }, [camps, effective, search, sort, near]);

  const inRange = useMemo(() => near ? withinRadius(camps, near, camp => camp).matches : camps, [camps, near]);
  const pickupChoices = useMemo(() => {
    // Derive the choices before applying pickup so a later choice never hides earlier ones.
    const rows = effective.aftercare
      ? searchCamps(inRange, { ...effective, query: search, aftercare: undefined })
      : results;
    return pickupOptions(rows.flatMap(row => row.dates.map(aftercareEnd)), effective.aftercare);
  }, [inRange, effective, search, results]);
  const filtered = !!near || !!query.trim() || Object.values(filters).some(v => v !== undefined);
  const calendarRows = useMemo(() => calendar
    ? results.slice(0, limit).map(({camp, dates}) => calendarCamp({...camp,schedules:dates})) : [],
    [calendar, results, limit]);
  const widenCity = !results.length && !!(filters.city || filters.cities || filters.areas) &&
    filterCamps(inRange,{...effective,city:undefined,cities:undefined,areas:undefined,query:search}).length > 0;
  const widenWeek = !results.length && !!filters.week &&
    filterCamps(inRange,{...effective,week:undefined,query:search}).length > 0;
  // Area demand for provider insights: only a week and/or activity search, never text, places or other filters.
  const demandOnly = !search.trim() && !near && Object.entries(filters).every(([key, value]) =>
    value === undefined || key === 'week' || key === 'category');
  useSearchOutcome(filtered, query !== search, JSON.stringify([filters, search, near]), results.length > 0, restoredSearch,
    widenCity ? 'search_widen_city' : widenWeek ? 'search_widen_week' : undefined,
    demandOnly && !calendar ? () => sendDemand(slug, filters.week, filters.category) : undefined);
  const opening = results.reduce<BrowseCamp | undefined>((first, {camp}) =>
    camp.registrationStatus === 'COMING_SOON' && camp.registrationOpenDate &&
    (!first?.registrationOpenDate || camp.registrationOpenDate < first.registrationOpenDate) ? camp : first, undefined);
  const clear = () => { setNear(undefined); setMode("search"); setQuery(""); setFilters({}); setExpanded({key:"",limit:batch}); };
  const chip = (active: boolean) => cn("filter-chip", active ? "filter-chip-active" : "filter-chip-inactive");
  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-1 sm:pt-4">
      <DirectoryHeading near={near} calendar={calendar} switchHref={initialPlaces ? placesPath(filters,!calendar) :
        weeks.length ? routes.communityCalendar(slug) : undefined}
        actions={!initialPlaces && inColorado(slug) && <Link className={headingAction}
          href={placesPath({cities:filters.city?[filters.city]:undefined})}>
          <Map size={18} aria-hidden/><span className="max-lg:sr-only">Multiple cities</span>
        </Link>}>
        {calendar ? <p>Summer {SUMMER_YEAR} · Check availability with the provider.</p> :
          <details className="group max-w-xl">
            <summary className="flex min-h-9 cursor-pointer items-center gap-1.5 hover:underline">
              <span>{coverage.listings} with {coverage.year} dates · {camps.length - coverage.listings} pending</span>
              <ChevronDown aria-hidden size={16} className="shrink-0 group-open:rotate-180" />
              <span className="sr-only">How we check dates</span>
            </summary>
            <p className="font-semibold">{coverageText(coverage)}</p>
            <p className="py-2">{reviews} <Link className="underline" href="/bot#date-checks">Review process</Link></p>
          </details>}
      </DirectoryHeading>
      <SearchBar activeFilters={activeFilters + (near ? 1 : 0)} inputRef={inputRef} mode={mode} setMode={setMode}
        ready={ready} value={query} onChange={setQuery} count={results.length}
        onReset={()=>{setFilters({}); setNear(undefined);}} summary={activeFilters && summary !== "All camps" ? summary : ""}
        locate={<LocateButton locator={locator} ready={ready} onLocate={() => locateHere(locator, slug, displayName, near, setNearby)} />}>
        <DistanceFields id={zipField} slug={slug} place={displayName} near={near} change={setNear} editing={cancel} ready={ready} />
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="grid grid-flow-col auto-cols-fr gap-2 empty:hidden">
            {weeks.length > 0 && <label className="grid min-w-0 gap-1 text-sm font-semibold">
              <select className="input-field h-12 min-w-0 px-2 sm:px-4 text-base font-normal" aria-label="Summer week" disabled={!ready || pending}
                value={filters.week ?? ""} onChange={e => setFilters({ ...filters, week: e.target.value || undefined })}>
                <option value="">Any week</option>
                {weeks.map(w => <option key={w.start} value={w.start}>{w.label}</option>)}
              </select>
            </label>}
            {!initialPlaces && options.locations.length > 0 && (
              <label className="grid min-w-0 gap-1 text-sm font-semibold">
                <select aria-label="City or neighborhood" className="input-field h-12 min-w-0 px-2 sm:px-4 text-base font-normal" disabled={!ready}
                  value={filters.city ?? filters.neighborhood ?? ""} onChange={e => {
                    const place = e.target.value;
                    const isCity = options.cities.includes(place);
                    setFilters({...filters, city:isCity ? place : undefined, neighborhood:isCity ? undefined : place || undefined});
                  }}>
                  <option value="">Any city</option>
                  <optgroup label="Cities">
                    {options.cities.map(city => <option key={city}>{city}</option>)}
                  </optgroup>
                  {options.locations.length > options.cities.length && <optgroup label="Neighborhoods and other locations">
                    {options.locations.filter(place => !options.cities.includes(place)).map(place => <option key={place}>{place}</option>)}
                  </optgroup>}
                </select>
              </label>
            )}
          </div>
          {!calendar && <label className="grid min-w-0 gap-1 text-sm font-semibold">
            <select className="input-field h-12 min-w-0 px-2 sm:px-4 text-base font-normal" aria-label="Session dates"
              disabled={!ready} value={filters.dateView ?? (filters.sessionYear ? "year" : "")}
              onChange={e => {
                const yearOnly = e.target.value === "year";
                const dateView = yearOnly ? undefined : e.target.value as CampFilters["dateView"] || undefined;
                setFilters(f => ({ ...f, dateView, sessionYear: yearOnly || dateView === "summer" ? coverage.year : undefined,
                  ...(dateView === "pending" ? { week: undefined, aftercare: undefined, dayHours: undefined } : {}) }));
              }}>
              <option value="">All schedules</option>
              <option value="year">Any {coverage.year} date</option>
              <option value="summer">Summer {coverage.year}</option>
              <option value="upcoming">All upcoming dates</option>
              <option value="pending">{coverage.year} schedule pending ({camps.length - coverage.listings})</option>
            </select>
          </label>}
        </div>
        {slug === 'denver' && !filters.city && !filters.neighborhood && <p className="text-sm text-bark-400">Some camps are outside the metro area.</p>}
        {initialPlaces && <PlacesPicker cities={options.cities} filters={filters} onChange={setFilters} ready={ready}/>}
        <div className="flex flex-wrap items-center gap-2">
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
        <AftercareFilter options={pickupChoices} disabled={!ready || pending} value={filters.aftercare} change={aftercare => setFilters(f => ({...f, aftercare}))} />
        {filters.dayHours && <p className="my-3 text-sm">Only sessions with listed hours starting by 9 AM and ending at or after 4 PM. Check individual days and breaks. Optional care is excluded.</p>}
        <CampFiltersPanel options={options} weeks={weeks} filters={filters} statewide={!!initialPlaces}
          onFiltersChange={setFilters}/>
      </SearchBar>
      <DistanceChip near={near} locator={locator} unknown={unknown} change={setNear} edit={editDistance} />
      {/* Count, follow and sort share one row where there is room; phones keep count and sort first. */}
      <div className="flex flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-0 mt-1 mb-2">
        <h2 aria-live="polite" className="font-display text-lg sm:text-xl font-bold whitespace-nowrap">
          {calendar && limit < results.length && <span>{limit} of </span>}
          {results.length} {results.length === 1 ? 'camp' : 'camps'}{filtered && <span className="max-lg:sr-only"> found</span>}
        </h2>
        <div className="order-last basis-full sm:order-none sm:basis-auto flex min-w-0 flex-wrap items-center gap-x-2 sm:gap-x-3">
          {ready && campaignSource(new URLSearchParams(window.location.search)) && <HomePreview />}
          {near ? <p className="text-sm">Clear distance to follow a search. Your location stays private.</p> : pending ? <p className="text-sm">Follow a camp for dates. Week and hour filters need a schedule.</p> :
            <FollowButton area={slug} name={displayName} filters={effective} options={options} restore={setFilters} hasQuery={!!query.trim()}/>}
          {filtered && results.length > 0 && <button type="button" aria-label="Clear all filters" title="Clear all filters" onClick={clear}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-bark-500 hover:bg-pine-50 dark:text-cream-300 dark:hover:bg-pine-900/40 lg:w-auto lg:px-2 lg:gap-1 lg:text-sm lg:underline">
            <X size={18} aria-hidden /><span className="max-lg:hidden">Clear all filters</span>
          </button>}
        </div>
          <label className="ml-auto flex min-w-0 items-center gap-2 text-sm font-semibold">
            <span className="max-lg:sr-only">Sort</span>
            <select disabled={!ready} value={sort} onChange={e => setSort(e.target.value)}
              className="input-field h-11 w-auto min-w-0 max-w-[11rem] px-2 py-2 text-sm font-normal" aria-label="Sort camps">
              <option value="default">{near ? 'Nearest first' : 'Recommended'}</option>
              <option value="date">Next session</option>
              <option value="opening">Registration opens</option>
              <option value="price">Lowest weekly price</option>
              <option value="name">Name (A–Z)</option>
            </select>
          </label>
      </div>
      <section aria-busy={query !== search} className="pb-12">
        {opening && !calendar && sort === 'default' && <p className="mb-3 text-sm">
          <Link className="font-semibold underline" prefetch={false} href={routes.campDetail(opening.communitySlug ?? slug, opening.slug)}>{opening.name}</Link>
          {' '}opens {formatRegistrationDate(opening.registrationOpenDate!, opening.registrationOpenTime, undefined, communityTimeZone(opening.communitySlug ?? slug))}.
        </p>}
        {sort === "price" && <p className="text-sm mb-4">Camps without a weekly rate appear last. Check which sessions the rate covers.</p>}
        {sort === "opening" && <p className="text-sm mb-4">Upcoming openings appear first. Times are {communityTimeZone(slug) === 'America/Chicago' ? 'Central time' : communityTimeZone(slug) ? 'Mountain time' : 'each camp’s local time'}. Check availability with the provider.</p>}
        {!results.length ? (
          <div className="text-center py-10 space-y-3">
            <h3 className="font-display font-bold text-lg">No camps found</h3>
            {widenCity &&
              <button className="btn-primary" onClick={() => setFilters({...filters,city:undefined,cities:undefined,areas:undefined})}>Try all cities</button>}
            {widenWeek &&
              <button onClick={() => setFilters({ ...filters, week: undefined })} className="btn-primary mx-2">Try any week</button>}
            {filters.aftercare && <button className="btn-primary my-2" onClick={()=>setFilters({...filters,aftercare:undefined})}>Remove aftercare filter</button>}
            <button onClick={clear} className="btn-secondary">Clear all filters</button>
          </div>
        ) : calendar ? <>
          <WeekCalendar near={near} camps={calendarRows} selectedWeek={filters.week}/>
          {limit < results.length && <button className="btn-secondary mt-5" onClick={()=>setExpanded({key:resultKey,limit:limit+batch})}>Show more camps</button>}
        </> : <CampResults near={near} limit={limit} onMore={() => setExpanded({key:resultKey, limit:limit+batch})} rows={results} groupPending={!near && sort === "default" && !filters.dateView && !filters.sessionYear} weeklyOnly={!!filters.maxCost || sort === 'price'}/>}
        {/* After settled search or filter results only, including none; never while typing. */}
        <ResultsFeedback active={filtered && query === search} settleKey={JSON.stringify([filters, search, near])} />
        {slug === 'denver' && !calendar && (
          <p className="mt-6 text-sm text-bark-500 dark:text-cream-300">
            Planning ahead? Read our{' '}
            <Link
              prefetch={false}
              href={routes.guides()}
              className="font-semibold text-pine-700 underline underline-offset-2 hover:text-pine-800 dark:text-pine-200 dark:hover:text-pine-100"
            >
              Denver parent guides
            </Link>{' '}
            for full-workday care and January registration openings.
          </p>
        )}
      </section>
    </div>
  );
}

// Keep a crawlable, keyboard-accessible index even before JavaScript loads.
// Searching and sorting always operate on the complete community.
const CampResults = memo(function CampResults({ near, rows, weeklyOnly, groupPending, limit, onMore }: {
  limit: number; onMore: () => void;
  near?: Nearby;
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
          <CampCard near={near} camp={camp} dates={dates} weeklyOnly={weeklyOnly}/>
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
