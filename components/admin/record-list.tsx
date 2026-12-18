'use client';

import Link from 'next/link';
import { ChevronRight, Search, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useListHistory } from '@/lib/use-list-history';

type Row = {
  href: string;
  name: string;
  detail: string;
  status: ReactNode;
  keywords?: string;
};

export function RecordList({
  rows,
  label,
  empty,
  placeholder,
}: {
  rows: Row[];
  label: string;
  empty: string;
  placeholder: string;
}) {
  const [query, setQuery] = useState('');
  useListHistory('admin:' + label, { query }, (saved) => setQuery(saved.query));
  const search = query.trim().toLowerCase();
  const matches = search
    ? rows.filter((row) =>
        [row.name, row.detail, row.keywords].some((value) => value?.toLowerCase().includes(search)),
      )
    : rows;
  return (
    <section className="glass-panel overflow-hidden" aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-current/15 px-4 py-3 sm:px-5">
        <h2 className="font-display font-bold text-lg tabular-nums" aria-live="polite">
          {label} · {search ? matches.length + ' of ' : ''}
          {rows.length}
        </h2>
        <div className="relative w-full sm:w-80">
          <Search size={16} aria-hidden className="absolute top-3.5 left-3 text-bark-500" />
          <input
            aria-label={'Search ' + label.toLowerCase()}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="input-field min-h-11 rounded-xl py-2 px-10 text-base sm:text-sm"
            placeholder={placeholder}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-0 top-0 grid size-11 place-items-center"
              onClick={() => setQuery('')}
            >
              <X size={16} aria-hidden />
            </button>
          )}
        </div>
      </div>
      {!matches.length && (
        <p className="p-5 text-sm">
          {!rows.length ? (
            empty
          ) : (
            <>
              No matches.{' '}
              <button className="font-semibold underline" onClick={() => setQuery('')}>
                Show all
              </button>
            </>
          )}
        </p>
      )}
      <ul className="divide-y divide-current/10">
        {matches.map((row) => (
          <li key={row.href}>
            <Link
              prefetch={false}
              href={row.href}
              className="flex items-center gap-3 px-4 py-3 sm:px-5 hover:bg-pine-100/50 dark:hover:bg-pine-400/10 focus-visible:outline-offset-[-3px]"
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 [overflow-wrap:anywhere]">
                <div className="min-w-0">
                  <p className="font-bold leading-snug">{row.name}</p>
                  <p className="text-sm text-bark-500">{row.detail}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">{row.status}</div>
              </div>
              <ChevronRight size={18} aria-hidden className="shrink-0 text-pine-600" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
