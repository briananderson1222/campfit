'use client';

import { LocateFixed, LoaderCircle, MapPin, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { defaultRadius, nearestCommunity, zipCommunity, zipPoint, type Nearby, type Point } from '@/lib/geo/nearby';
import { areaName, exampleZip, stateOf } from '@/lib/communities';

// Transfer a home-page search during client navigation without putting a
// location into the URL, analytics, cross-tab storage or browser history.
let pending: { near?: Nearby; path: string; expires: number } | undefined;
export function carryNearby(path: string, near?: Nearby) {
  pending = { path, near, expires: Date.now() + 15000 };
  const entry = pending;
  setTimeout(() => { if (pending === entry) pending = undefined; }, 15000);
}

export function useNearby() {
  const [near, setNear] = useState<Nearby>();
  useEffect(() => {
    const entry = pending;
    pending = undefined;
    if (entry && entry.path === location.pathname + location.search && Date.now() < entry.expires) {
      setNear(entry.near);
    }
  }, []);
  return [near, setNear] as const;
}

/** The market a directory's distance search covers: its statewide directory, or itself. */
export const directoryMarket = (slug: string) => stateOf(slug).statewide ?? slug;

/**
 * One device-location request at a time, only after an explicit tap. A newer
 * request, a typed search or a ZIP cancels an older one, so a late answer can
 * never replace what the parent did since. The position stays in memory.
 */
export function useLocator() {
  const request = useRef(0);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => { request.current++; }, []);
  const cancel = useCallback(() => {
    request.current++;
    setLocating(false);
    setError('');
  }, []);
  const locate = useCallback((found: (origin: Point) => string | void) => {
    const token = ++request.current;
    setError('');
    setLocating(true);
    const fail = (message: string) => {
      if (token !== request.current) return;
      setLocating(false);
      setError(message);
    };
    if (typeof navigator === 'undefined' || !navigator.geolocation) return fail('This browser can’t share your location. Enter a ZIP code instead.');
    try {
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        if (token !== request.current) return;
        setLocating(false);
        setError(found([coords.latitude, coords.longitude]) || '');
      }, (e) => fail(e.code === 1
        ? 'Location is off for CampFit. Enter a ZIP code instead.'
        : 'Couldn’t find your location. Enter a ZIP code instead.'),
        // Each tap asks afresh: a cached answer could be a place the parent has left.
        { timeout: 10000, maximumAge: 0 });
    } catch {
      fail('Couldn’t find your location. Enter a ZIP code instead.');
    }
  }, []);
  return { locating, error, locate, cancel };
}
export type Locator = ReturnType<typeof useLocator>;

/** Use the device location within this directory, keeping the chosen radius. */
export function locateHere(locator: Locator, slug: string, place: string, near: Nearby | undefined, change: (near: Nearby) => void) {
  locator.locate((origin) => {
    if (nearestCommunity(origin) !== directoryMarket(slug)) return `You seem to be outside ${place}. Enter a ZIP code here, or change area.`;
    change({ origin, miles: near?.miles ?? defaultRadius });
  });
}

export function LocateButton({ locator, ready, onLocate, className = '' }: {
  locator: Locator;
  ready: boolean;
  onLocate: () => void;
  className?: string;
}) {
  const Icon = locator.locating ? LoaderCircle : LocateFixed;
  return (
    <button type="button" disabled={!ready} aria-busy={locator.locating} onClick={onLocate}
      aria-label={locator.locating ? 'Finding your location' : 'Camps near my location'} title="Camps near my location"
      className={'btn-secondary min-h-12 min-w-11 sm:min-w-12 shrink-0 px-0 ' + className}>
      <Icon aria-hidden size={18} className={locator.locating ? 'motion-safe:animate-spin' : ''} />
    </button>
  );
}

/** Open Filters at the distance fields, even from far down a long list. */
export function showDistance(id: string) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const field = document.getElementById(id);
    field?.scrollIntoView({ block: 'center', behavior: 'instant' });
    field?.focus({ preventScroll: true });
  }));
}

/**
 * ZIP and radius, first in Filters. Applying a ZIP never asks for the device
 * location, and editing one cancels a pending request. A ZIP from another
 * market is refused with a hint rather than silently hiding every camp.
 */
export function DistanceFields({ id, slug, place, near, change, editing, ready }: {
  id: string;
  slug: string;
  place: string;
  near?: Nearby;
  change: (near?: Nearby) => void;
  editing: () => void;
  ready: boolean;
}) {
  const [zip, setZip] = useState(near?.zip ?? '');
  const [miles, setMiles] = useState(near?.miles ?? defaultRadius);
  const [error, setError] = useState<React.ReactNode>('');
  const [shown, setShown] = useState(near);
  if (shown !== near) {
    setShown(near);
    setZip(near?.zip ?? '');
    setMiles(near?.miles ?? defaultRadius);
    setError('');
  }
  const example = exampleZip(slug);
  function apply(event: React.FormEvent) {
    event.preventDefault();
    const value = zip.trim();
    if (!value && near) return change({ ...near, miles });
    if (!value) return setError(`Enter a ZIP such as ${example}, or use the location button beside Filters.`);
    const origin = zipPoint(value);
    if (!origin) return setError(`Enter a five-digit ZIP such as ${example}. Some PO Box ZIPs have no mapped area.`);
    const market = zipCommunity(value);
    if (market !== directoryMarket(slug)) {
      return setError(<>{value} is in {areaName(market!)}. Enter a {place} ZIP such as {example}, or{' '}
        <Link className="underline" href="/">change area</Link>.</>);
    }
    change({ origin, zip: value, miles });
  }
  return (
    <form onSubmit={apply} autoComplete="off" aria-label="Distance" className="grid gap-1">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-24 text-sm font-semibold">ZIP code
          <input id={id} type="text" inputMode="numeric" maxLength={5} autoComplete="off" disabled={!ready}
            placeholder={near && !near.zip ? 'My location' : example} value={zip}
            aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
            onChange={(e) => { editing(); setZip(e.target.value.replace(/\D/g, '')); setError(''); }}
            className="input-field mt-1 h-11 w-full text-base" />
        </label>
        <label className="w-28 text-sm font-semibold">Distance
          <select aria-label="Distance" value={miles} disabled={!ready} className="input-field mt-1 h-11 w-full text-base"
            onChange={(e) => {
              const next = Number(e.target.value);
              setMiles(next);
              // An active distance takes a new radius at once.
              if (near && zip.trim() === (near.zip ?? '')) change({ ...near, miles: next });
            }}>
            {[2, 5, 10, 15, 25, 50, 100].map((n) => <option value={n} key={n}>{n} miles</option>)}
          </select>
        </label>
        <button className="btn-secondary min-h-11 px-3" disabled={!ready}>Apply<span className="sr-only"> distance</span></button>
      </div>
      {error && <p id={id + '-error'} role="alert" className="text-sm font-semibold">{error}</p>}
    </form>
  );
}

/** The active distance as one compact chip, plus a location error, below the search bar. */
export function DistanceChip({ near, locator, unknown, change, edit }: {
  near?: Nearby;
  locator: Locator;
  unknown: number;
  change: (near?: Nearby) => void;
  /** Open Filters at the ZIP field. */
  edit: () => void;
}) {
  if (!near && !locator.error) return null;
  return (
    <div className="my-2 text-sm">
      {near && (
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={edit} className="filter-chip filter-chip-active min-h-11 gap-1.5">
            <MapPin size={16} aria-hidden />Within {near.miles} mi of {near.zip || 'my location'}
            <span className="sr-only">. Change distance</span>
          </button>
          <button type="button" onClick={() => change()} aria-label="Clear distance" title="Clear distance"
            className="inline-flex size-11 items-center justify-center rounded-full hover:bg-pine-50 dark:hover:bg-pine-900/40">
            <X size={16} aria-hidden />
          </button>
        </div>
      )}
      {locator.error && (
        <p role="alert" className="mt-1 font-semibold">
          {locator.error}{' '}
          <button type="button" onClick={() => { locator.cancel(); edit(); }} className="min-h-11 underline">Enter a ZIP</button>
        </p>
      )}
      {near && <p role="status" className="mt-1 text-bark-500 dark:text-cream-300">
        Straight-line estimates from {near.zip ? 'the ZIP area center' : 'your location'}. Check the drive with the provider.
        {unknown > 0 && ' ' + unknown + (unknown === 1 ? ' camp hidden because its location is unknown.' : ' camps hidden because their locations are unknown.')}
      </p>}
    </div>
  );
}
