'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Bookmark, ChevronRight, History, MapPin, Pencil, X } from 'lucide-react';
import { carryNearby } from './nearby';
import { defaultRadius, zipCommunity, zipPoint } from '@/lib/geo/nearby';
import { areaName } from '@/lib/communities';
import { routes } from '@/lib/routes';
import { browserStore, readHomeZip, removeHomeZip, saveHomeZip } from '@/lib/home-zip';
import { continueExploring, type AreaShortcut, type SavedSearch } from '@/lib/home-personal';
import { clearRecent, readRecent, tabStore, type RecentSearch } from '@/lib/recent-searches';
import { createClient } from '@/lib/supabase/client';
import type { Community } from '@/lib/types';

const heading = 'text-xs font-bold uppercase tracking-wide text-bark-500 dark:text-cream-300 mb-1.5';

// Signed-in shortcuts above the full directory. Nothing here navigates or
// filters on its own: every shortcut is a link the parent chooses.
export function HomePersonal({ account, areas, searches: followed, communities, live, markets }: {
  account: string;
  areas: AreaShortcut[];
  searches: SavedSearch[];
  communities: Community[];
  /** Directories with published listings: a statewide slug or a community slug. */
  live: string[];
  markets: string;
}) {
  const [zip, setZip] = useState<string>();
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [recent, setRecent] = useState<RecentSearch[]>([]);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    setZip(readHomeZip(browserStore(), account));
    setRecent(readRecent(tabStore(), account));
    setReady(true);
    // A page kept from before a sign-out, or one signed out or switched in
    // another tab, shows nothing personal.
    const auth = createClient().auth;
    const check = () => auth.getSession()
      .then(({ data }) => setStale(data.session?.user.id !== account), () => setStale(true));
    const { data: { subscription } } = auth.onAuthStateChange((_, session) => setStale(session?.user.id !== account));
    const visible = () => { if (document.visibilityState === 'visible') check(); };
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', visible);
    return () => {
      subscription.unsubscribe();
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [account]);
  if (stale) return null;
  const searches = continueExploring(recent, followed, communities);

  const market = zip ? zipCommunity(zip) : undefined;
  const nearPath = market && live.includes(market) ? routes.community(market) : undefined;
  const origin = zip ? zipPoint(zip) : undefined;
  function save(event: React.FormEvent) {
    event.preventDefault();
    const value = draft.trim();
    if (!saveHomeZip(browserStore(), account, value)) {
      setError(/^\d{5}$/.test(value) && zipCommunity(value) ? 'This browser could not save it.' : `Enter a five-digit ZIP in ${markets}.`);
      return;
    }
    setZip(value);
    setEditing(false);
    setDraft('');
    setError('');
  }
  function remove() {
    if (!removeHomeZip(browserStore(), account)) return setError('This browser could not remove it. Clear site data to remove it.');
    setZip(undefined);
    setEditing(false);
    setError('');
  }

  return (
    <div className="mb-3 grid gap-3">
      {areas.length > 0 && (
        <section aria-labelledby="your-areas">
          <h2 id="your-areas" className={heading}>Your areas</h2>
          <div className="flex flex-wrap gap-2">
            {areas.map((area) => (
              <Link key={area.slug} prefetch={false} href={area.href} className="city-picker-chip">
                {area.label}
                <span className="city-picker-card-meta text-xs">{area.count}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
      {ready && (
        <section aria-label="Nearby camps">
          {editing ? (
            <form onSubmit={save} className="grid gap-1.5">
              <div className="flex gap-2">
                <label className="sr-only" htmlFor="home-zip">Home ZIP code</label>
                <input id="home-zip" className="input-field h-11 min-w-0 flex-1 px-3" inputMode="numeric" maxLength={5}
                  autoComplete="off" placeholder="Home ZIP" value={draft} aria-invalid={!!error}
                  aria-describedby="home-zip-note" onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))} />
                <button className="btn-primary h-11 px-4">Save</button>
                <button type="button" className="btn-secondary h-11 px-3" onClick={() => { setEditing(false); setError(''); }}>Cancel</button>
              </div>
              <p id="home-zip-note" role={error ? 'alert' : undefined} className="text-xs text-bark-500 dark:text-cream-300">
                {error || 'Kept only in this browser for your account. CampFit never receives it.'}
              </p>
            </form>
          ) : zip ? (
            <div className="flex items-center gap-1">
              {nearPath && origin ? (
                <Link prefetch={false} href={nearPath} className="btn-secondary min-h-11 min-w-0 flex-1 justify-start gap-2 px-3"
                  aria-label={`Camps within ${defaultRadius} miles of ${zip}`}
                  onNavigate={() => carryNearby(nearPath, { origin, zip, miles: defaultRadius })}>
                  <MapPin aria-hidden className="size-4 shrink-0" />
                  <span className="truncate">Near {zip}</span>
                  <span className="city-picker-card-meta ml-auto shrink-0 text-xs">{defaultRadius} mi</span>
                </Link>
              ) : (
                <p className="min-w-0 flex-1 text-sm">{market && areaName(market)} camps near {zip} are coming soon.</p>
              )}
              <button type="button" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-pine-50 dark:hover:bg-pine-900/40"
                aria-label="Change home ZIP" title="Change home ZIP" onClick={() => { setDraft(zip); setEditing(true); }}>
                <Pencil aria-hidden className="size-4" />
              </button>
              <button type="button" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-pine-50 dark:hover:bg-pine-900/40"
                aria-label="Remove home ZIP" title="Remove home ZIP" onClick={remove}>
                <X aria-hidden className="size-4" />
              </button>
            </div>
          ) : (
            <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-pine-700 dark:text-pine-200 hover:underline"
              onClick={() => setEditing(true)}>
              <MapPin aria-hidden className="size-4" />Save a home ZIP for nearby camps
            </button>
          )}
          {!editing && error && <p role="alert" className="mt-1 text-sm">{error}</p>}
        </section>
      )}
      {searches.length > 0 && (
        <section aria-labelledby="continue-exploring">
          <h2 id="continue-exploring" className={heading}>Continue exploring</h2>
          <div className="grid gap-1.5">
            {searches.map((search) => (
              <Link key={search.href + search.label + search.recent} prefetch={false} href={search.href}
                className="city-picker-card flex min-w-0 items-center gap-2 px-3 py-2 group"
                onNavigate={() => {
                  try {
                    sessionStorage.setItem(search.recent ? 'pendingRecent' : 'pendingFollow', JSON.stringify({
                      data: { area: search.area, filters: search.filters }, expires: Date.now() + 60000,
                    }));
                  } catch { /* The link still opens the area. */ }
                }}>
                {search.recent
                  ? <History aria-label="Recent" className="size-4 shrink-0 text-pine-500" />
                  : <Bookmark aria-label="Followed" className="size-4 shrink-0 text-pine-500" />}
                <span className="min-w-0 flex-1">
                  <span className="city-picker-card-title block font-bold leading-tight">{search.name}</span>
                  <span className="city-picker-card-meta block truncate text-sm">{search.label}</span>
                </span>
                <ChevronRight aria-hidden className="city-picker-card-arrow size-4 shrink-0" />
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-4 text-sm">
            {searches.some((s) => s.recent) && (
              <button type="button" className="min-h-11 underline" onClick={() => { clearRecent(tabStore(), account); setRecent([]); }}>
                Clear recent
              </button>
            )}
            {followed.length > 0 && <Link href="/dashboard#following" className="inline-flex min-h-11 items-center underline">Manage followed</Link>}
          </div>
        </section>
      )}
    </div>
  );
}
