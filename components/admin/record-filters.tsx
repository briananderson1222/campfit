'use client';

import Link from 'next/link';
import styles from '../foothills.module.css';
import { Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { useState, useId, type ReactNode } from 'react';

export function RecordFilters({
  kind,
  search,
  onSearch,
  placeholder,
  children,
  active,
  reset,
  summary,
}: {
  kind: 'Camp' | 'Provider';
  search: string;
  onSearch: (query: string) => void;
  placeholder: string;
  children: ReactNode;
  active: number;
  reset: () => void;
  summary: ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <div
        className={
          styles.toolbar +
          ' grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-2 xl:grid-cols-[minmax(0,1fr)_2fr_auto] xl:gap-3'
        }
      >
        <div className="relative min-w-0">
          <label
            htmlFor={id + '-search'}
            className="sr-only xl:not-sr-only xl:mb-1 xl:block xl:text-sm xl:font-semibold text-bark-500"
          >
            Search
          </label>
          <Search
            size={16}
            aria-hidden
            className="absolute left-3 bottom-3.5 text-bark-500 pointer-events-none"
          />
          <input
            id={id + '-search'}
            type="search"
            value={search}
            onChange={(event) => {
              onSearch(event.target.value);
              if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
            }}
            placeholder={placeholder}
            className="input-field min-h-11 min-w-0 pl-9 pr-2 py-2 text-base sm:text-sm"
          />
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => {
            if (!expanded && window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
            setExpanded(!expanded);
          }}
          aria-label={active ? 'Filters (' + active + ')' : 'Filters'}
          title="Filters"
          className="btn-secondary relative size-11 px-0 gap-1.5 text-sm sm:w-auto sm:px-3 xl:hidden"
        >
          <SlidersHorizontal size={16} aria-hidden />
          <span className="hidden sm:inline">Filters{active > 0 && ' (' + active + ')'}</span>
          {active > 0 && (
            <span
              aria-hidden
              className="absolute -top-1 -right-1 grid size-5 place-items-center rounded-full bg-pine-100 text-xs text-pine-700 sm:hidden"
            >
              {active}
            </span>
          )}
        </button>
        <Link
          href={'/admin/' + kind.toLowerCase() + 's/new'}
          className="btn-primary min-h-11 gap-1 px-3 py-2 text-sm xl:order-last"
          aria-label={'New ' + kind}
        >
          <Plus size={16} aria-hidden />
          <span>
            New<span className="hidden sm:inline"> {kind.toLowerCase()}</span>
          </span>
        </Link>
        <div
          id={id}
          className={
            (expanded ? 'grid' : 'hidden') + ' col-span-full gap-3 sm:grid-cols-3 xl:col-span-1 xl:grid'
          }
        >
          {children}
        </div>
      </div>
      <div
        className={
          summary || active ? 'flex flex-wrap items-center justify-between gap-x-2 text-sm' : 'sr-only'
        }
      >
        <p role="status" className="text-bark-500">
          {summary}
        </p>
        {active > 0 && (
          <button
            className="inline-flex items-center gap-1 font-semibold text-pine-700 min-h-11"
            type="button"
            onClick={reset}
          >
            <X size={15} aria-hidden />
            Clear filters
          </button>
        )}
      </div>
    </>
  );
}
