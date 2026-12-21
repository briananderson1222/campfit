'use client';

import { Bell, CalendarDays, ChevronRight } from 'lucide-react';
import { conversion } from './site-metrics';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { placesPath } from '@/lib/places';
import { routes } from '@/lib/routes';
import type { browseOptions } from '@/lib/camp-search';
import { AGE_RANGES, type CampFilters } from '@/lib/types';
import { parsePreferences, describePreferences, preferences } from '@/lib/follow-filters';
import type { getFollows } from '@/lib/follow-repository';
import { useHydrated } from '@/lib/use-hydrated';

type Feed = Awaited<ReturnType<typeof getFollows>>;

function matchPath(camp: Feed[number]['items'][number], area:string) {
  const session = camp.newIds?.find(id=>id.startsWith('session:'))?.slice(8);
  return routes.campDetail(camp.communitySlug ?? area,camp.slug) + (session ? '#session-'+encodeURIComponent(session) : '');
}

async function change(method: 'POST' | 'PATCH' | 'DELETE', data: unknown): Promise<'login' | { success: true; follow?: Feed[number] }> {
  const response = await fetch('/api/follows', {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  if (response.status === 401) return 'login';
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success) {
    throw new Error(response.status === 409 ? 'You can follow 20 searches. Remove one in Saved first.' :
      'Could not update this search. Refresh and try again.');
  }
  return result;
}

export function FollowButton({ area, name, filters, hasQuery, options, restore }: {
  area: string; name: string; filters: CampFilters; hasQuery: boolean;
  options: ReturnType<typeof browseOptions>;
  restore: (filters: CampFilters) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const hydrated = useHydrated();
  const router = useRouter();
  const [returned, setReturned] = useState(false);
  useEffect(() => {
    if (location.hash !== '#follow' && location.hash !== '#saved-search') return;
    try {
      const pending = sessionStorage.getItem('pendingFollow');
      if (!pending) return;
      sessionStorage.removeItem('pendingFollow');
      const { data, expires } = JSON.parse(pending);
      if (data.area !== area || expires < Date.now()) return;
      const parsed = parsePreferences(data.filters, options);
      if (!parsed) return;
      const { grade, ...rest } = parsed;
      const restored = { ...rest, ageGroup: AGE_RANGES.find(a => a.minGrade === grade) };
      restore(restored);
      if (location.hash === '#saved-search') setSaved(JSON.stringify({area,filters:preferences(restored)}));
      else setReturned(true);
    } catch { /* Storage is optional. Let the parent select filters manually. */ }
  }, [area, options, restore]);
  const selection = preferences(filters);
  const label = describePreferences(selection);
  const key = JSON.stringify({ area, filters: selection });
  async function save() {
    setPending(true);
    setError('');
    try {
      if (await change('POST', { area, filters: selection }) === 'login') {
        // Keep the choice in this tab for up to 15 minutes. Require an
        // explicit confirmation after sign-in, including on shared devices.
        try {
          sessionStorage.setItem('pendingFollow', JSON.stringify({ data: JSON.parse(key), expires: Date.now() + 900000 }));
        } catch { /* The login link still returns to this area. */ }
        router.push('/auth/login?next=' + encodeURIComponent(routes.community(area) + '#follow'));
        return;
      }
      setReturned(false);
      setSaved(key);
      // A refresh here can remount the directory and drop the success link.
      // Read Saved from the server on navigation, bypassing prefetched results.
    } catch (e) {
      setError(e instanceof Error && e.message.startsWith('You can follow') ? e.message : 'Could not follow this search. Refresh and try again.');
    } finally { setPending(false); }
  }

  return <div id="follow" className="flex scroll-mt-28 flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-1 text-sm">
    {saved === key ? <a className="btn-secondary" href="/dashboard">Following · View in Saved</a> :
      <button type="button" className="inline-flex items-center gap-2 min-h-11 font-bold text-pine-700 dark:text-pine-200 hover:underline" onClick={save} disabled={!hydrated || pending}>
        <Bell size={16} aria-hidden/>
        {/* Narrow screens show the verb; the rest stays in the button's name. */}
        {pending ? 'Saving…' : returned ? 'Confirm follow' : <>Follow<span className="max-sm:sr-only">{label === 'All camps' ? ' ' + name : ' these filters'}</span></>}
      </button>}
    <div>
      {(returned || saved === key) && label !== 'All camps' && <span className="font-semibold">{label} </span>}
      <span className="max-md:hidden">New matches in <Link className="underline" href="/dashboard">Saved</Link>.</span>
      {hasQuery && <p className="max-sm:text-xs">Search text is excluded.</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  </div>;
}

export function FollowedSearches({ follows, digest }: { follows: Feed; digest?: React.ReactNode }) {
  const router = useRouter();
  const hydrated = useHydrated();
  // A new dashboard payload supersedes edits to the previous snapshot.
  const [edits, setEdits] = useState<{ source: Feed; rows: Feed }>();
  const rows = edits?.source === follows ? edits.rows : follows;
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function update(row: Feed[number], method: 'DELETE' | 'PATCH') {
    setError('');
    setPending(true);
    try {
      const ids = method === 'PATCH' ? row.items.slice(0, row.count).flatMap(c => c.newIds ?? [c.id]) : undefined;
      const result = await change(method, { id: row.id, ids });
      if (result === 'login') return router.push('/auth/login?next=/dashboard');
      if (method === 'DELETE') {
        setEdits({ source: follows, rows: rows.filter(item => item.id !== row.id) });
        if (row.items.some(item=>item.updates)) router.refresh();
      } else {
        const updated = result.follow;
        if (updated?.id !== row.id) throw new Error('Missing updated search');
        setEdits({ source: follows, rows: rows.map(item => item.id === row.id ? updated : item) });
      }
    } catch { setError('Could not update your searches. Refresh and try again.'); }
    finally { setPending(false); }
  }

  return <section id="following" aria-label="Following" className="scroll-mt-24 glass-panel mb-6 p-5 text-sm">
    <h2 className="font-display text-xl font-bold">Following</h2>
    <p className="my-2">Follow <Link className="underline" href="/">a place or search</Link> for new matches. Follow a camp for schedule and registration updates.</p>
    {rows.length ? digest : <p id="weekly">Weekly email is optional once you follow a search.</p>}
    {error && <p role="alert">{error}</p>}
    {rows.map(row => <div key={row.id} className="border-t border-cream-300 py-3">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h3><Link className="font-bold underline" href={row.search ? placesPath(row.search)+'#saved-search' : routes.community(row.area)}
          onNavigate={()=>{
            if (!row.search) return;
            try {
              sessionStorage.setItem('pendingFollow',JSON.stringify({
                data:{area:row.area,filters:row.search},expires:Date.now()+60000,
              }));
            } catch { /* The link retains the selected places. */ }
          }}>{row.name}</Link> · {row.label}</h3>
        <button className="underline p-2" disabled={!hydrated || pending} onClick={() => update(row, 'DELETE')}>Unfollow</button>
      </div>
      <details open={row.count > 0}>
        <summary className="cursor-pointer font-semibold py-2" aria-live="polite">{row.count} new · {row.items.length} matching {row.items.length === 1 ? 'camp' : 'camps'}</summary>
        <ul>{row.items.map((camp, i) => <li key={camp.id} className="py-2">
          {i < row.count && <strong>{camp.updates ? 'Updated' : 'New'} · </strong>}
          <Link prefetch={false} className="underline" onClick={()=>{if(i<row.count) conversion("match_return");}} href={matchPath(camp,row.area)}>{camp.name}</Link>
          {!!camp.updates?.length && <p>{camp.updates.join(' · ')}</p>}
          {i + 1 === row.count && <div className="mt-2">
            <button disabled={!hydrated || pending} className="btn-secondary" onClick={() => update(row, 'PATCH')}>Mark matches as seen</button>
          </div>}
        </li>)}</ul>
      </details>
    </div>)}
  </section>;
}

// After login the parent returns to this control for a deliberate second click.
export function WatchDates({
  area,
  campId,
  slug,
  year,
  sessionCount,
  nextDates,
  updates = false,
  compact = false,
}: {
  sessionCount?: number;
  nextDates?: string;
  updates?: boolean;
  compact?: boolean;
  area: string;
  campId: string;
  slug: string;
  year: number;
}) {
  const router = useRouter();
  const ready = useHydrated();
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [error, setError] = useState('');
  async function watch() {
    setError('');
    setState('busy');
    try {
      const result = await change('POST', {
        area,
        filters: { campId, sessionYear: year, ...(updates ? { updates: true } : {}) },
      });
      if (result === 'login') {
        setState('idle');
        router.push('/auth/login?next=' + encodeURIComponent(routes.campDetail(area, slug) + '#watch-dates'));
        return;
      }
      setState('saved');
      if (compact) router.refresh();
    } catch (e) {
      setError(
        e instanceof Error && e.message.startsWith('You can follow')
          ? e.message
          : 'Could not follow dates. Refresh and try again.',
      );
      setState('idle');
    }
  }
  return (
    <section
      id={compact ? undefined : 'watch-dates'}
      aria-label="Schedule updates"
      className={
        compact ? 'mt-3 text-sm' : 'scroll-mt-28 mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl bg-pine-50 px-4 py-3 text-sm dark:bg-pine-500/10'
      }
    >
      {!compact && (
        <div className="flex min-w-0 items-start gap-2.5">
          <CalendarDays aria-hidden className="mt-0.5 shrink-0 text-pine-600 dark:text-pine-300" size={20} />
          <p className="min-w-0">
            <span className="font-display font-bold">
              {updates
                ? year + ' · ' + sessionCount + (sessionCount === 1 ? ' listed session' : ' listed sessions')
                : year + ' schedule pending'}
            </span>
            {nextDates && <span className="text-bark-600 dark:text-cream-300"> · Next {nextDates}</span>}
            {!updates && <span className="block text-xs text-bark-500 dark:text-cream-400">Get the dates in Saved when they’re posted. It doesn’t use a save slot.</span>}
          </p>
        </div>
      )}
      <div className={compact ? 'flex flex-wrap items-center gap-x-5 gap-y-2' : 'flex flex-wrap items-center gap-x-4 gap-y-1 max-sm:w-full'}>
        {!compact && updates && (
          <a
            className="max-sm:hidden inline-flex items-center gap-1 min-h-11 font-semibold text-pine-700 hover:underline dark:text-pine-200"
            href="#session-heading"
          >
            View sessions <ChevronRight aria-hidden size={16} />
          </a>
        )}
        {state === 'saved' ? (
          <a className="btn-secondary" href="/dashboard#following">
            {updates ? 'Following updates' : 'Following dates'} · View in Saved
          </a>
        ) : (
          <button
            className={compact ? 'btn-secondary' : 'btn-secondary max-sm:w-full'}
            disabled={!ready || state === 'busy'}
            onClick={watch}
          >
            {!compact && <Bell aria-hidden size={16} className="shrink-0" />}
            {state === 'busy'
              ? 'Saving…'
              : updates
                ? 'Follow schedule and registration'
                : 'Notify me when dates are published'}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
