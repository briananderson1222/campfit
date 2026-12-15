'use client';

import { SlidersHorizontal, X } from 'lucide-react';
import { useState, useId, type ReactNode } from 'react';

export function RecordFilters({
  search,
  children,
  active,
  reset,
  summary,
}: {
  search: ReactNode;
  children: ReactNode;
  active: number;
  reset: () => void;
  summary: ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 xl:grid-cols-[minmax(0,1fr)_2fr] xl:gap-3">
        <div className="min-w-0">{search}</div>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
          className="btn-secondary min-h-11 px-3 gap-1.5 text-sm xl:hidden"
        >
          <SlidersHorizontal size={16} aria-hidden />
          Filters{active > 0 && ' (' + active + ')'}
        </button>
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
    </div>
  );
}
