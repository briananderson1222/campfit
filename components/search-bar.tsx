'use client';

import { useId, useRef, type ReactNode, type Ref } from 'react';
import { ChevronDown, Search, SlidersHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import styles from './search-bar.module.css';

export type SearchMode = 'search' | 'open' | 'compact';

interface SearchBarProps {
  inputRef: Ref<HTMLInputElement>;
  ready: boolean;
  activeFilters: number;
  summary: string;
  mode: SearchMode;
  setMode: (mode: SearchMode) => void;
  value: string;
  onChange: (value: string) => void;
  calendar?: boolean;
  count: number;
  onReset: () => void;
  /** A one-tap control beside Filters, shown in every mode. */
  locate?: ReactNode;
  children: ReactNode;
}

export function SearchBar({
  inputRef,
  ready,
  activeFilters,
  summary,
  mode,
  setMode,
  value,
  onChange,
  calendar,
  count,
  onReset,
  locate,
  children,
}: SearchBarProps) {
  const id = useId();
  const start = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const open = mode === 'open';
  const compact = mode === 'compact';
  const description = [value.trim(), summary].filter(Boolean).join(' · ');

  function changeMode(next: SearchMode) {
    setMode(next);
    // The toolbar can be pinned many screens below its original position.
    // Bring the fields or first match back into reach without moving the
    // viewport when the controls already fit under the site navigation.
    requestAnimationFrame(() => {
      const anchor = start.current;
      if (!anchor) return;
      const offset = anchor.getBoundingClientRect().top - parseFloat(getComputedStyle(anchor).scrollMarginTop);
      if (offset < 0) window.scrollBy({ top: offset, behavior: 'instant' });
      toggle.current?.focus({ preventScroll: true });
    });
  }

  function escape(event: React.KeyboardEvent) {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || compact) return;
    event.preventDefault();
    changeMode('compact');
  }

  return (
    <>
      <div ref={start} className={styles.anchor} />
      <div className={styles.toolbar} onKeyDown={escape}>
        <div className="relative flex gap-2 max-[360px]:gap-1.5 items-center">
          {/* Keep the same input through hydration and every disclosure change. */}
          <div hidden={compact} className="relative min-w-0 flex-1">
            <Search
              aria-hidden
              className="absolute left-3 top-1/2 -translate-y-1/2 size-5 pointer-events-none text-bark-400"
            />
            <input
              ref={inputRef}
              type="search"
              value={value}
              placeholder="Search camps"
              aria-label={calendar ? 'Find a camp on the calendar' : 'Search camps'}
              title={
                calendar ? 'Search by camp, provider or city' : 'Search by camp, provider, session or city'
              }
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) changeMode('compact');
              }}
              className="input-field h-12 min-w-0 pl-10 pr-2 text-base"
            />
          </div>
          {locate}
          <button
            ref={toggle}
            type="button"
            disabled={!ready}
            data-metric={open ? undefined : 'open_filters'}
            aria-expanded={open}
            aria-controls={id}
            aria-label={
              compact
                ? 'Edit search and filters'
                : calendar
                  ? open
                    ? 'Hide filters'
                    : 'More filters'
                  : 'Toggle filters'
            }
            aria-describedby={compact ? id + '-selection' : undefined}
            title="Toggle filters"
            onClick={() => changeMode(open ? 'compact' : 'open')}
            className={cn(
              'btn-secondary min-h-12 min-w-0 px-3 gap-2 text-sm',
              compact ? 'w-full justify-start' : 'shrink-0',
              open && 'ring-2 ring-pine-500 dark:ring-pine-200',
            )}
          >
            {compact ? (
              <>
                <Search aria-hidden size={18} className="shrink-0" />
                <span id={id + '-selection'} className="truncate mr-auto">
                  {description || 'Search and filters'}
                </span>
              </>
            ) : (
              <SlidersHorizontal aria-hidden size={16} className="shrink-0" />
            )}
            {(!compact || description) && (
              // Under 360px the icon and count stand in for the word, leaving the search field room.
              <span className="shrink-0">
                <span className={compact ? undefined : 'max-[360px]:sr-only'}>Filters</span>
                {!!activeFilters && ' (' + activeFilters + ')'}
              </span>
            )}
            <ChevronDown
              aria-hidden
              size={16}
              className={cn('shrink-0 motion-safe:transition-transform', !compact && 'max-[360px]:hidden', open && 'rotate-180')}
            />
          </button>
        </div>
      </div>
      <div id={id} hidden={!open} onKeyDown={escape} className="glass-panel p-3 sm:p-5 space-y-3 mb-3">
        <div className="flex items-center justify-between gap-2 min-h-11">
          <h2 className="font-bold">
            {count} {count === 1 ? 'match' : 'matches'}{' '}
            {activeFilters > 0 && <span className="text-sm font-normal">({activeFilters} active)</span>}
          </h2>
          {!!activeFilters && (
            <button type="button" className="underline min-h-11 text-sm" onClick={onReset}>
              Clear all
            </button>
          )}
        </div>
        {children}
        <button
          type="button"
          className="btn-primary min-h-11 w-full sm:w-auto"
          onClick={() => changeMode('compact')}
        >
          {count ? 'Show ' + count + (count === 1 ? ' camp' : ' camps') : 'See results'}
        </button>
      </div>
      {mode === 'search' && summary && <p className="text-sm font-semibold wrap-anywhere">{summary}</p>}
    </>
  );
}
