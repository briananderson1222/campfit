'use client';

import Link from 'next/link';
import { ChevronRight, Clock, Search, X } from 'lucide-react';
import { useState } from 'react';
import type { listingSummary } from '@/lib/admin/source-decisions';
import { useListHistory } from '@/lib/use-list-history';

type Check = ReturnType<typeof listingSummary>;

export function CheckList({ checks }: { checks: Check[] }) {
  const [query, setQuery] = useState('');
  useListHistory('admin:listing-checks', { query }, (saved) => setQuery(saved.query));
  const search = query.trim().toLowerCase();
  const matches = search
    ? checks.filter((row) =>
        [row.name, row.place, row.reason, row.area].some((value) => value.toLowerCase().includes(search)),
      )
    : checks;
  return (
    <section className="glass-panel overflow-hidden" aria-label="Camps to check">
      <div className="flex items-center gap-2 flex-wrap justify-between px-4 py-3 sm:px-5 border-b border-current/15">
        <h2 className="font-display font-bold text-lg tabular-nums" aria-live="polite">
          {search ? matches.length + ' of ' + checks.length : checks.length}{' '}
          {checks.length === 1 ? 'camp' : 'camps'} to check
        </h2>
        <div className="relative w-full sm:w-72">
          <Search size={16} aria-hidden className="absolute top-3.5 left-3 text-bark-500" />
          <span id="check-search-hint" className="sr-only">Search by camp, provider, city or issue</span>
          <input
            aria-label="Search source checks"
            aria-describedby="check-search-hint"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="input-field min-h-11 rounded-xl py-2 px-10 text-base sm:text-sm"
            placeholder="Search checks"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-0 top-0 grid size-11 place-items-center"
              onClick={() => setQuery('')}
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>
      {!matches.length && (
        <p className="p-5 text-sm">
          No matching camps.{' '}
          <button className="font-semibold underline" onClick={() => setQuery('')}>
            Show all checks
          </button>
        </p>
      )}
      <ol className="divide-y divide-current/10">
        {matches.map(({ id, name, place, reason, due }) => (
          <li key={id}>
            <Link
              prefetch={false}
              href={'/admin/crawl-failures?campId=' + encodeURIComponent(id)}
              className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 px-4 sm:px-5 py-3 hover:bg-pine-100/50 dark:hover:bg-pine-400/10 focus-visible:outline-offset-[-3px]"
            >
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="font-bold leading-snug">{name}</p>
                <p className="text-sm text-bark-500">{place}</p>
              </div>
              <span className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                {due && (
                  <>
                    <Clock size={14} aria-hidden />
                    Due ·{' '}
                  </>
                )}
                {reason}
              </span>
              <ChevronRight
                size={18}
                aria-hidden
                className="col-start-2 row-start-1 row-span-2 sm:row-span-1 sm:col-start-3 text-pine-600"
              />
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
