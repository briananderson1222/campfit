"use client";
import { useListHistory } from "@/lib/use-list-history";
import { useSearchInput } from "@/lib/use-search-input";
import Link from "next/link";
import { MapPin, Search, ArrowRight } from "lucide-react";
import { type Community, SUMMER_YEAR } from "@/lib/types";
import { areaCards } from '@kontourai/directory';
import { directory } from "@/lib/communities";
import { routes } from "@/lib/routes";

export function CityPicker({ communities }: { communities: Community[] }) {
  const { query, setQuery, inputRef } = useSearchInput();

  useListHistory("cities", {query}, saved => setQuery(saved.query));
  const term = query.trim().toLowerCase();
  const filtered = areaCards(communities.map(area => ({
    ...area,
    displayName: area.communitySlug === 'denver' ? 'Denver area' : area.displayName,
    cities: area.cities?.slice().sort((a,b) =>
      Number(directory.includes(area.communitySlug,b)) - Number(directory.includes(area.communitySlug,a))),
  })), query).map(area => ({
    ...area,
    city: area.cities?.find(city => city.toLowerCase() === term),
  })).sort((a,b) => Number(!!b.city && directory.includes(b.communitySlug,b.city)) -
                      Number(!!a.city && directory.includes(a.communitySlug,a.city)));

  const exact = filtered.find(area => area.city)?.city;
  return (
    <div className="min-h-[80vh] flex flex-col items-center justify-center px-4 py-16">
      {/* Hero */}
      <div className="text-center mb-12 animate-fade-up">
        <h1 className="font-display text-5xl sm:text-6xl font-extrabold city-picker-title tracking-tight mb-4">
          Find {directory.items} in<br />
          <span className="city-picker-title-accent">{directory.region}</span>
        </h1>
        <p className="city-picker-copy text-lg max-w-md mx-auto">
          Plan for {SUMMER_YEAR}. Compare camp dates, ages, activities and prices near you.
        </p>
      </div>

      {/* Search input */}
      <div className="w-full max-w-md mb-8 animate-fade-up stagger-1">
        <div className="relative">
          <Search className="city-picker-input-icon absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5" />
          <input
            ref={inputRef}
            aria-label="Search your city"
            type="text"
            placeholder="Search city or area..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="city-picker-input w-full pl-12 pr-4 py-4 text-lg"
          />
        </div>
      </div>

      {/* Community cards */}
      <div className="w-full max-w-2xl grid gap-3 animate-fade-up stagger-2">
        <Link prefetch={false} className="btn-primary min-h-12" href={routes.community('colorado') + (exact ? '?city=' + encodeURIComponent(exact) : '')}>
          {exact ? 'All camps in ' + exact : 'Explore all Colorado · Choose multiple cities'}
        </Link>
        {filtered.map((community) => (
          <Link
            prefetch={false}
            key={community.communitySlug}
            href={routes.community(community.communitySlug)}
            className="city-picker-card flex items-center justify-between w-full px-6 py-5 group"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="city-picker-card-icon w-10 h-10 rounded-xl flex shrink-0 items-center justify-center">
                <MapPin className="w-5 h-5" />
              </div>
              <div className="text-left min-w-0">
                <span className="city-picker-card-title block truncate font-display font-bold text-lg transition-colors">
                  {community.displayName}
                </span>
                <p className="city-picker-card-meta text-sm">{directory.countLabel(community.count)}</p>
                {!!community.cities?.length && <p className="city-picker-card-meta text-sm">
                  {community.visible.join(' · ')}{community.remaining ? ' and more' : ''}
                </p>}
              </div>
            </div>
            <ArrowRight className="city-picker-card-arrow w-5 h-5 shrink-0 group-hover:translate-x-1 transition-all" />
          </Link>
        ))}
        {filtered.length === 0 && (
          <p className="city-picker-copy text-center py-8">No cities found matching &ldquo;{query}&rdquo;</p>
        )}
      </div>
    </div>
  );
}
