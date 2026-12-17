'use client';

import { carryNearby } from './nearby';
import { defaultRadius, zipPoint } from '@/lib/geo/nearby';
import Link from 'next/link';
import { ChevronRight, Map, MapPin, Search } from 'lucide-react';
import { areaCards } from '@kontourai/directory';
import { type Community, SUMMER_YEAR } from '@/lib/types';
import { directory } from '@/lib/communities';
import { routes } from '@/lib/routes';
import { placesPath } from '@/lib/places';
import { useListHistory } from '@/lib/use-list-history';
import { useSearchInput } from '@/lib/use-search-input';
import { Foothills } from './foothills';
import styles from './foothills.module.css';

export function CityPicker({ communities }: { communities: Community[] }) {
  const { query, setQuery, inputRef } = useSearchInput();
  useListHistory('cities', { query }, (saved) => setQuery(saved.query));
  const term = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const origin = zipPoint(term);
  const count = communities.reduce((sum, area) => sum + area.count, 0);
  // A venue can sit outside its directory, particularly for overnight camps.
  // Offer city results independently from the surrounding area's examples.
  const cities = term
    ? [...new Set(communities.flatMap((area) => area.cities ?? []))]
        .filter((city) => city.toLowerCase().includes(term))
        .sort(
          (a, b) =>
            Number(b.toLowerCase() === term) - Number(a.toLowerCase() === term) || a.localeCompare(b, 'en'),
        )
    : [];
  const filtered = areaCards(
    communities.map((area) => ({
      ...area,
      displayName: area.communitySlug === 'denver' ? 'Denver area' : area.displayName,
      cities: area.cities?.filter((city) => directory.includes(area.communitySlug, city)),
    })),
    term,
    3,
  );
  return (
    <div className={styles.discovery + ' ' + styles.landscape}>
      <header className={styles.banner}>
        <Foothills />
        <div className="relative">
          <p className="mb-2 text-sm font-bold text-pine-800 dark:text-pine-100">Summer {SUMMER_YEAR}</p>
          <h1 className="font-display text-4xl sm:text-6xl font-extrabold city-picker-title tracking-tight">
            Find {directory.items} in
            <br />
            <span className="city-picker-title-accent">{directory.region}</span>
          </h1>
        </div>
      </header>

      <div className={styles.body}>
        <div className="relative mb-4">
          <input
            ref={inputRef}
            aria-label="Search your city"
            type="search"
            placeholder="City, area or ZIP code" autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="city-picker-input w-full pl-12 pr-4 py-3 text-base sm:text-lg"
          />
          <Search
            aria-hidden
            className="city-picker-input-icon pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 size-5"
          />
        </div>
        {cities.length > 0 && (
          <section className="mb-4">
            <h2 className="font-display font-bold text-lg mb-2">In the city</h2>
            <div className="grid sm:grid-cols-2 gap-2">
              {cities.map((city) => (
                <Link
                  key={city}
                  prefetch={false}
                  href={placesPath({ cities: [city] })}
                  className="btn-secondary justify-start text-sm gap-2"
                >
                  <MapPin aria-hidden className="size-4 shrink-0" />
                  All camps in {city}
                  <ChevronRight aria-hidden className="size-4 ml-auto shrink-0" />
                </Link>
              ))}
            </div>
          </section>
        )}
        {origin && (
          <Link prefetch={false} className="btn-primary w-full min-h-12 gap-2" href={placesPath({})}
            onNavigate={() => carryNearby(placesPath({}), { origin, zip: term, miles: defaultRadius })}>
            <MapPin size={18} aria-hidden />Camps within {defaultRadius} miles of {term}
          </Link>
        )}
        {!origin && /^\d+$/.test(term) && <p role="status">Enter a five-digit Colorado ZIP code or search by city.</p>}
        {term && !/^\d+$/.test(term) && !filtered.length && !cities.length && (
          <p role="status" className="py-4 wrap-anywhere">
            No camps found for “{query}”. Try a nearby city.
          </p>
        )}
        {!term && (
          <Link prefetch={false} className="btn-primary w-full gap-2 px-3 sm:px-4 py-3" href={placesPath({})}>
            <Map aria-hidden className="size-5" />
            All {directory.region}
            <span className="ml-auto text-sm whitespace-nowrap">{directory.countLabel(count)}</span>
            <ChevronRight aria-hidden className="size-4" />
          </Link>
        )}
        {filtered.length > 0 && (
          <section>
            <h2 className="font-display font-bold text-lg mt-5 mb-2">Browse by area</h2>
            <div className="grid sm:grid-cols-2 gap-2">
              {filtered.map((community) => (
                <Link
                  prefetch={false}
                  key={community.communitySlug}
                  href={routes.community(community.communitySlug)}
                  className="city-picker-card flex items-center gap-2 px-4 py-3 group"
                >
                  <div className="min-w-0">
                    <span className="city-picker-card-title block font-display font-bold">
                      {community.displayName}
                    </span>
                    {community.visible.some((city) => city !== community.displayName) && (
                      <span className="city-picker-card-meta block text-sm">
                        {community.visible.join(' · ')}
                        {community.remaining ? ' …' : ''}
                      </span>
                    )}
                  </div>
                  <span className="city-picker-card-meta shrink-0 ml-auto text-sm">
                    {directory.countLabel(community.count)}
                  </span>
                  <ChevronRight
                    aria-hidden
                    className="city-picker-card-arrow size-4 shrink-0 group-hover:translate-x-1 transition-transform"
                  />
                </Link>
              ))}
            </div>
          </section>
        )}
        {term && (
          <Link className="btn-secondary w-full mt-4" prefetch={false} href={placesPath({})}>
            Explore all {directory.region}
          </Link>
        )}
      </div>
    </div>
  );
}
