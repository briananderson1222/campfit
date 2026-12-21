'use client';

import { carryNearby, useLocator } from './nearby';
import { defaultRadius, nearestCommunity, zipCommunity, zipPoint } from '@/lib/geo/nearby';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useHydrated } from '@/lib/use-hydrated';
import Link from 'next/link';
import { ChevronRight, LoaderCircle, LocateFixed, Map as MapIcon, MapPin, Search } from 'lucide-react';
import { areaCards } from '@kontourai/directory';
import { type Community, SUMMER_YEAR } from '@/lib/types';
import {
  areaName, byState, communityLabel, directory, marketNames, namesCommunity, namesState, placeInState, stateOf, stateShortcut,
} from '@/lib/communities';
import { routes } from '@/lib/routes';
import { cityPath } from '@/lib/places';
import { useListHistory } from '@/lib/use-list-history';
import { useSearchInput } from '@/lib/use-search-input';
import { Foothills } from './foothills';
import { HomePersonal } from './home-personal';
import { HomePreview } from './premium/preview';
import type { AreaShortcut, SavedSearch } from '@/lib/home-personal';
import styles from './foothills.module.css';

const label = (area: Community) =>
  area.communitySlug === 'denver' ? 'Denver area' : communityLabel(area.communitySlug, area.displayName);

// One section per state with published listings. A state without a statewide
// directory is only ever offered community by community.
export function CityPicker({ communities, personal }: {
  communities: Community[];
  /** Signed in only. Absent, the home page is the same for everyone. */
  personal?: { account: string; areas: AreaShortcut[]; searches: SavedSearch[] };
}) {
  const { query, setQuery, inputRef } = useSearchInput();
  useListHistory('cities', { query }, (saved) => setQuery(saved.query));
  const term = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const groups = byState(communities);
  // "Austin, TX" searches Austin within Texas.
  const { place, state: within } = placeInState(term);
  const searched = within ? groups.filter((g) => g.state === within) : groups;
  const live = groups.flatMap((group) => group.areas);
  const several = groups.length > 1;
  const market = zipCommunity(term);
  const liveMarkets = groups.flatMap((g) => [...(g.state.statewide ? [g.state.statewide] : []), ...g.areas.map((a) => a.communitySlug)]);
  const markets = new Intl.ListFormat('en', { type: 'disjunction' }).format(marketNames(communities));
  const router = useRouter();
  const ready = useHydrated();
  // Only on an explicit tap: the nearest published directory, 10 miles, in memory.
  const locator = useLocator();
  const locate = () => locator.locate((origin) => {
    const found = nearestCommunity(origin);
    if (!found) return `CampFit doesn’t cover your location yet. Enter a ZIP code in ${markets}.`;
    if (!liveMarkets.includes(found)) return `${areaName(found)} camps are coming soon. Enter a ZIP code to check another area.`;
    const path = routes.community(found);
    carryNearby(path, { origin, miles: defaultRadius });
    router.push(path);
  });
  // A failed request hands the parent straight back to the ZIP search.
  useEffect(() => { if (locator.error) document.getElementById('home-search')?.focus(); }, [locator.error]);
  const origin = zipPoint(term);
  const zipPath = market && routes.community(market);
  const zipLive = !!market && (groups.some((g) => g.state.statewide === market) || live.some((a) => a.communitySlug === market));
  // A venue can sit outside its directory, particularly for overnight camps.
  // Offer city results independently from the surrounding area's examples.
  const cities = term
    ? [...new Map(searched.flatMap((g) => g.areas).flatMap((area) => (area.cities ?? [])
        .filter((city) => city.toLowerCase().includes(place))
        .map((city) => ({ path: cityPath(area.communitySlug, city), city, state: stateOf(area.communitySlug) }))
        .map((row) => [row.path, row] as const))).values()]
        .sort(({ city: a }, { city: b }) =>
          Number(b.toLowerCase() === place) - Number(a.toLowerCase() === place) || a.localeCompare(b, 'en'))
    : [];
  const cards = (area: Community, search: string) => areaCards([{
    ...area,
    displayName: label(area),
    cities: area.cities?.filter((city) => directory.includes(area.communitySlug, city)),
  }], search, 3);
  // A state ("tx", "New Mexico") or alias ("abq") lists its places outright.
  const sections = searched.map((group) => ({
    ...group,
    cards: group.areas.flatMap((area) =>
      cards(area, namesState(group.state, term) || namesCommunity(area.communitySlug, place) ? '' : place)),
  })).filter((section) => section.cards.length);
  // Offer a whole state only when the search found something there, or nothing at all.
  const found = new Set([...cities.map((c) => c.state.abbr), ...sections.map((s) => s.state.abbr),
    ...(market ? [stateOf(market).abbr] : [])]);
  const wholeStates = groups.filter((g) => g.state.statewide && (!found.size || found.has(g.state.abbr)));
  return (
    <div className={styles.discovery + ' ' + styles.landscape}>
      <header className={styles.banner}>
        <Foothills />
        <div className="relative">
          {/* The preview chip shares the eyebrow's line, so the search and states never move down. */}
          <div className={'mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 ' + styles.eyebrow}>
            <p className="text-sm font-bold text-pine-800 dark:text-pine-100">{several ? SUMMER_YEAR : 'Summer ' + SUMMER_YEAR}</p>
            <HomePreview className="-my-0.5" />
          </div>
          <h1 className={'font-display text-4xl sm:text-6xl font-extrabold city-picker-title tracking-tight ' + styles.title}>
            Find {directory.items} in{' '}
            <br />
            <span className="city-picker-title-accent">{several || !groups.length ? 'your area' : groups[0].state.name}</span>
          </h1>
        </div>
      </header>

      <div className={styles.body}>
        <div className="relative mb-3">
          <input
            id="home-search"
            ref={inputRef}
            aria-label="Search your city"
            type="search"
            placeholder={several ? 'City, state or ZIP code' : 'City, area or ZIP code'} autoComplete="off"
            value={query}
            onChange={(e) => { locator.cancel(); setQuery(e.target.value); }}
            aria-describedby={locator.error ? 'home-locate-error' : undefined}
            className="city-picker-input w-full pl-12 pr-14 py-3 text-base sm:text-lg"
          />
          <Search
            aria-hidden
            className="city-picker-input-icon pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 size-5"
          />
          <button type="button" disabled={!ready} onClick={locate} aria-busy={locator.locating}
            aria-label={locator.locating ? 'Finding your location' : 'Camps near my location'} title="Camps near my location"
            className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex size-11 items-center justify-center rounded-full text-pine-700 hover:bg-pine-50 dark:text-pine-200 dark:hover:bg-pine-900/40">
            {locator.locating
              ? <LoaderCircle aria-hidden className="size-5 motion-safe:animate-spin" />
              : <LocateFixed aria-hidden className="size-5" />}
          </button>
        </div>
        {locator.error && <p id="home-locate-error" role="alert">{locator.error}</p>}
        {!term && personal && (
          <HomePersonal {...personal} communities={communities} markets={markets} live={liveMarkets} />
        )}
        {!term && several && personal && (
          <h2 className="text-xs font-bold uppercase tracking-wide text-bark-500 dark:text-cream-300 mb-1.5">Explore other areas</h2>
        )}
        {!term && several && (
          <nav aria-label="States" className="flex flex-wrap gap-2 max-[374px]:gap-1.5 mb-2">
            {groups.map((group) => {
              const shortcut = stateShortcut(group);
              return (
                <Link key={group.state.abbr} prefetch={false} href={shortcut.href} className="city-picker-tile flex-auto max-[374px]:px-2 group">
                  <span className="city-picker-state">{group.state.abbr}</span>
                  <span className="city-picker-card-title whitespace-nowrap font-display font-bold max-[374px]:text-sm">{shortcut.name}</span>
                  <span className="city-picker-card-meta block text-xs">{directory.countLabel(group.count)}</span>
                </Link>
              );
            })}
          </nav>
        )}
        {cities.length > 0 && (
          <section className="mb-4">
            <h2 className="font-display font-bold text-lg mb-2">In the city</h2>
            <div className="grid sm:grid-cols-2 gap-2">
              {cities.map(({ path, city, state }) => (
                <Link key={path} prefetch={false} href={path} className="btn-secondary justify-start text-sm gap-2">
                  <MapPin aria-hidden className="size-4 shrink-0" />
                  All camps in {city}
                  {several && <span className="city-picker-state ml-auto">{state.abbr}</span>}
                  <ChevronRight aria-hidden className={'size-4 shrink-0' + (several ? '' : ' ml-auto')} />
                </Link>
              ))}
            </div>
          </section>
        )}
        {origin && zipPath && zipLive && (
          <Link prefetch={false} className="btn-primary w-full min-h-12 gap-2" href={zipPath}
            onNavigate={() => carryNearby(zipPath, { origin, zip: term, miles: defaultRadius })}>
            <MapPin size={18} aria-hidden />Camps within {defaultRadius} miles of {term}
          </Link>
        )}
        {market && !zipLive && <p role="status">{areaName(market)} camps are coming soon.</p>}
        {!market && /^\d+$/.test(term) && (
          <p role="status">
            Enter a five-digit ZIP code in {markets} or search by city.
          </p>
        )}
        {term && !/^\d+$/.test(term) && !sections.length && !cities.length && (
          <p role="status" className="py-4 wrap-anywhere">
            No camps found for “{query}”. Try a nearby city.
          </p>
        )}
        {sections.map(({ state, cards: found, count }) => {
          const id = 'state-' + state.abbr.toLowerCase();
          const whole = !term && state.statewide && (
            <Link prefetch={false} className="btn-primary w-full gap-2 px-3 sm:px-4 py-3 mb-2" href={routes.community(state.statewide)}>
              <MapIcon aria-hidden className="size-5" />
              All {state.name}
              <span className="ml-auto text-sm whitespace-nowrap">{directory.countLabel(count)}</span>
              <ChevronRight aria-hidden className="size-4" />
            </Link>
          );
          return (
          <section key={state.abbr} id={id} aria-labelledby={id + '-heading'} className="mt-4 scroll-mt-20">
            {!several && whole}
            <h2 id={id + '-heading'} className="font-display font-bold text-lg mb-2">
              {several || term ? state.name : 'Browse by area'}
            </h2>
            {several && whole}
            <div className={'grid gap-2 ' + (found.length > 3 ? 'grid-cols-2' : 'sm:grid-cols-2')}>
              {found.map((community) => (
                <Link
                  prefetch={false}
                  key={community.communitySlug}
                  href={routes.community(community.communitySlug)}
                  className="city-picker-card flex min-w-0 items-center gap-2 px-3 sm:px-4 py-2.5 group"
                >
                  <div className="min-w-0 flex-1">
                    <span className="city-picker-card-title block font-display font-bold leading-tight">
                      {community.displayName}
                    </span>
                    <span className="city-picker-card-meta block truncate text-sm">
                      {[directory.countLabel(community.count),
                        ...community.visible.filter((city) => city !== community.displayName.replace(/,.*$/, ''))].join(' · ')}
                      {community.remaining ? ' …' : ''}
                    </span>
                  </div>
                  <ChevronRight
                    aria-hidden
                    className="city-picker-card-arrow size-4 shrink-0 max-sm:hidden group-hover:translate-x-1 transition-transform"
                  />
                </Link>
              ))}
            </div>
          </section>
          );
        })}
        {term && wholeStates.map(({ state }) => (
          <Link key={state.abbr} className="btn-secondary w-full mt-4" prefetch={false} href={routes.community(state.statewide!)}>
            Explore all {state.name}
          </Link>
        ))}
      </div>
    </div>
  );
}
