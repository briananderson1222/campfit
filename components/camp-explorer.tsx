"use client";

import { useSearchOutcome } from './site-metrics';
import { memo, useDeferredValue, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { FollowButton } from "./follows";
import { CampCard } from "./camp-card";
import { SearchBar } from "./search-bar";
import { CampFiltersPanel } from "./camp-filters";
import type { BrowseCamp } from "@/lib/browse-camp";
import { coverageText, reviewText, type seasonCoverage } from "@/lib/season-coverage";
import { SUMMER_WEEKS, scheduledInWeek, type CampCategory, type CampFilters } from "@/lib/types";
import { formatRegistrationDate } from "@/lib/date-format";
import { cn, lowestRate } from "@/lib/utils";
import { browseOptions, filterCamps, searchCamps } from "@/lib/camp-search";
import { useSearchInput } from "@/lib/use-search-input";
import { useHydrated } from "@/lib/use-hydrated";
import { useCommunity } from "@/lib/community-context";
import { applyDefaultRanking } from "@/lib/trust";
import { routes } from "@/lib/routes";

interface CampExplorerProps {
  initialWeek?: string;
  camps: BrowseCamp[];
  coverage: ReturnType<typeof seasonCoverage>;
}

const batch = 18;

export function CampExplorer({ camps, coverage, initialWeek }: CampExplorerProps) {
  const { slug, displayName } = useCommunity();
  const ready = useHydrated();
  const { query, setQuery, inputRef } = useSearchInput();
  const options = useMemo(() => browseOptions(camps), [camps]);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<CampFilters>({week:initialWeek});
  const search = useDeferredValue(query);
  const [sort, setSort] = useState("default");
  const reviews = reviewText(coverage);
  const weeks = useMemo(() => SUMMER_WEEKS.filter(week =>
    week.start === initialWeek || camps.some(camp => scheduledInWeek(camp, week))), [camps, initialWeek]);

  const ranked = useMemo(() => applyDefaultRanking(camps), [camps]);
  const results = useMemo(() => {
    const rows = searchCamps(ranked, { ...filters, query: search });
    if (sort === "name") rows.sort((a, b) => a.camp.name.localeCompare(b.camp.name, 'en'));
    if (sort === "date") rows.sort((a, b) =>
      (a.dates[0]?.startDate ?? "9999").localeCompare(b.dates[0]?.startDate ?? "9999"));
    if (sort === "price") rows.sort((a, b) =>
      (lowestRate(a.camp.pricing, "PER_WEEK")?.amount ?? Infinity) -
      (lowestRate(b.camp.pricing, "PER_WEEK")?.amount ?? Infinity));
    if (sort === "opening") rows.sort((a, b) =>
      (a.camp.registrationOpenDate || "9999").localeCompare(b.camp.registrationOpenDate || "9999"));
    return rows;
  }, [ranked, filters, search, sort]);

  const filtered = !!query.trim() || Object.values(filters).some(v => v !== undefined);
  useSearchOutcome(filtered, query !== search, JSON.stringify([filters, search]), results.length > 0);
  const opening = results.reduce<BrowseCamp | undefined>((first, {camp}) =>
    camp.registrationStatus === 'COMING_SOON' && camp.registrationOpenDate &&
    (!first?.registrationOpenDate || camp.registrationOpenDate < first.registrationOpenDate) ? camp : first, undefined);
  const clear = () => { setQuery(""); setFilters({}); };
  const chip = (active: boolean) => cn("filter-chip", active ? "filter-chip-active" : "filter-chip-inactive");
  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 py-6 sm:py-10">
      <header className="space-y-3">
        <div className="flex items-center justify-between gap-3 text-sm font-semibold">
          <Link href="/" className="underline underline-offset-4">Change area</Link>
          {weeks.length > 0 && <Link href={routes.communityCalendar(slug)} className="inline-flex gap-2 items-center py-2 underline underline-offset-4">
            <CalendarDays aria-hidden className="w-4 h-4"/> Summer calendar
          </Link>}
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-bark-700 dark:text-cream-100">
          Find camps in {displayName}
        </h1>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-bark-500 dark:text-cream-300">
          <p>{coverageText(coverage)}</p>
          {reviews && <details className="max-w-xl">
            <summary className="cursor-pointer font-semibold underline underline-offset-4">How we check dates</summary>
            <p className="py-2">{reviews} <Link className="underline" href="/bot#date-checks">Review process</Link></p>
          </details>}
        </div>
      </header>
      <div className="mt-5 grid gap-3 items-center md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <SearchBar inputRef={inputRef} filtersOpen={showFilters} ready={ready} value={query}
            onChange={setQuery} onFilterToggle={() => setShowFilters(!showFilters)} size="lg" />
        </div>
        {weeks.length > 0 && <label className="flex flex-1 sm:flex-none gap-3 items-center text-sm font-semibold">
          Summer week
          <select className="input-field min-h-11 flex-1 sm:w-auto" aria-label="Summer week" disabled={!ready}
            value={filters.week ?? ""} onChange={e => setFilters({ ...filters, week: e.target.value || undefined })}>
            <option value="">Any week</option>
            {weeks.map(w => <option key={w.start} value={w.start}>{w.label}</option>)}
          </select>
        </label>}
      </div>
      <div className="flex flex-wrap gap-2 my-4">
        {coverage.listings > 0 && coverage.listings < camps.length && (
          <button disabled={!ready} aria-pressed={filters.sessionYear === coverage.year}
            onClick={() => setFilters(f => ({ ...f, sessionYear: f.sessionYear ? undefined : coverage.year }))}
            className={chip(!!filters.sessionYear)}>Has {coverage.year} dates</button>
        )}
        {camps.some(c => c.schedules.length > 0) && <button disabled={!ready} aria-pressed={!!filters.dayHours}
          onClick={() => setFilters(f => ({ ...f, dayHours: f.dayHours ? undefined : '09-16' }))}
          className={chip(!!filters.dayHours)}>Covers 9 AM–4 PM</button>}
        {options.categories.length > 5 && <select className="input-field min-h-11 md:hidden" aria-label="Activity"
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
      <FollowButton area={slug} name={displayName} filters={filters} options={options} restore={setFilters} hasQuery={!!query.trim()}/>
      <section aria-busy={query !== search} className="mt-6 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 aria-live="polite" className="section-heading">
            {results.length} {results.length === 1 ? 'camp' : 'camps'}{filtered ? ' found' : ''}
          </h2>
          {filtered && results.length > 0 && <button className="text-sm underline py-2" onClick={clear}>Clear all filters</button>}
          <label className="flex gap-2 items-center font-semibold text-sm">
            Sort
            <select disabled={!ready} value={sort} onChange={e => setSort(e.target.value)}
              className="input-field min-h-11 w-auto" aria-label="Sort camps">
              <option value="default">Recommended</option>
              <option value="date">Next session</option>
              <option value="opening">Registration opens</option>
              <option value="price">Lowest weekly price</option>
              <option value="name">Name (A–Z)</option>
            </select>
          </label>
        </div>
        {opening && sort !== 'opening' && <p className="mb-4 text-sm">
          <Link className="font-semibold underline" prefetch={false} href={routes.campDetail(slug, opening.slug)}>{opening.name}</Link>
          {' '}opens {formatRegistrationDate(opening.registrationOpenDate!, opening.registrationOpenTime)}.{' '}
          <button disabled={!ready} className="underline" onClick={() => setSort('opening')}>Sort by registration</button>
        </p>}
        {results.length > 0 && <p className="mb-3 text-sm">Ages and prices can vary by session. Check the camp’s details before registering.</p>}
        {sort === "price" && <p className="text-sm mb-4">Camps without a weekly rate appear last. Check which sessions the rate covers.</p>}
        {sort === "opening" && <p className="text-sm mb-4">Upcoming openings appear first. Times are Mountain time. Check availability with the provider.</p>}
        {!results.length ? (
          <div className="text-center py-10 space-y-3">
            <h3 className="font-display font-bold text-lg">No camps found</h3>
            {filters.week && filterCamps(camps, { ...filters, week: undefined, query: search }).length > 0 &&
              <button onClick={() => setFilters({ ...filters, week: undefined })} className="btn-primary mx-2">Try any week</button>}
            <button onClick={clear} className="btn-secondary">Clear all filters</button>
          </div>
        ) : <CampResults key={JSON.stringify([filters, search, sort])} rows={results} weeklyOnly={!!filters.maxCost || sort === 'price'}/>}
      </section>
    </div>
  );
}

// Keep a crawlable, keyboard-accessible index even before JavaScript loads.
// Searching and sorting always operate on the complete community.
const CampResults = memo(function CampResults({ rows, weeklyOnly }: {
  rows: { camp: BrowseCamp; dates: BrowseCamp["schedules"] }[]; weeklyOnly: boolean;
}) {
  const [limit, setLimit] = useState(batch);
  const { slug } = useCommunity();
  return <>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
      {rows.slice(0, limit).map(({camp, dates}) => (
        <CampCard key={camp.id} camp={camp} dates={dates} weeklyOnly={weeklyOnly}/>
      ))}
    </div>
    {rows.length > batch && <div className="text-center my-6 space-y-2">
      <p role="status" className="text-sm">Showing {Math.min(limit, rows.length)} of {rows.length} camps</p>
      {limit < rows.length && <button className="btn-secondary" onClick={() => setLimit(limit + batch)}>
        Show {Math.min(batch, rows.length - limit)} more camps
      </button>}
    </div>}
    {limit < rows.length && <details className="glass-panel p-4">
      <summary className="font-semibold cursor-pointer">Browse all {rows.length} names</summary>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(({camp}) => <li key={camp.id}><a className="underline block py-2" href={routes.campDetail(slug, camp.slug)}>{camp.name}</a></li>)}
      </ul>
    </details>}
  </>;
});
