'use client';

import { Search, SlidersHorizontal, X } from 'lucide-react';
import Form from 'next/form';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { areaName } from '@/lib/communities';

export function QueueFilters({
  action,
  query,
  label,
  placeholder,
  communities,
  community,
  admin,
  year,
  clearHref,
  children,
}: {
  action: string;
  query: string;
  label: string;
  placeholder: string;
  communities: string[];
  community: string;
  admin: boolean;
  year?: number;
  clearHref?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  // Keep the input mounted while results change. Never replace a newer draft
  // with the value from a slower response to the previous search.
  useEffect(() => {
    const field = input.current;
    if (field && document.activeElement !== field && !timer.current) field.value = query;
  }, [query]);
  useEffect(() => {
    function cancel() {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
    window.addEventListener('popstate', cancel);
    return () => {
      cancel();
      window.removeEventListener('popstate', cancel);
    };
  }, []);
  return (
    <Form
      action={action}
      replace
      scroll={false}
      onSubmit={() => {
        clearTimeout(timer.current);
        timer.current = undefined;
      }}
      className="flex flex-wrap items-center gap-2"
    >
      {children}
      <div className="relative min-w-0 flex-1">
        <input
          aria-label={label}
          ref={input}
          name="q"
          type="search"
          className="input-field min-h-11 pl-10 pr-2 py-2 text-base sm:text-sm"
          defaultValue={query}
          placeholder={placeholder}
          maxLength={160}
          onChange={({ currentTarget: field, nativeEvent }) => {
            clearTimeout(timer.current);
            if ((nativeEvent as InputEvent).isComposing) return;
            timer.current = setTimeout(() => {
              timer.current = undefined;
              field.form?.requestSubmit();
            }, 400);
          }}
        />
        <button
          aria-label="Search"
          type="submit"
          className="absolute left-0 top-0 grid size-11 place-items-center text-bark-500"
        >
          <Search size={16} aria-hidden />
        </button>
      </div>
      <button
        type="button"
        aria-controls={id}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        aria-label="Filters"
        className="btn-secondary min-h-11 px-3 gap-1.5 text-sm md:hidden"
      >
        <SlidersHorizontal size={16} aria-hidden />
        <span className="hidden sm:inline">Filters</span>
      </button>
      <div
        id={id}
        className={
          (expanded ? 'flex' : 'hidden') +
          ' order-last basis-full items-center gap-2 md:flex md:basis-auto md:order-none'
        }
      >
        <select
          aria-label="Community"
          className="input-field min-w-0 flex-1 min-h-11 py-2 text-base md:text-sm md:w-56 md:flex-none"
          name="community"
          key={community}
          defaultValue={community}
          onChange={(event) => event.currentTarget.form?.requestSubmit()}
        >
          <option value="">{admin ? 'All communities' : 'Assigned communities'}</option>
          {communities.map((slug) => (
            <option key={slug} value={slug}>
              {areaName(slug)}
            </option>
          ))}
        </select>
        {year && (
          <input
            aria-label="Year"
            type="number"
            name="year"
            key={year}
            min="2000"
            max="2099"
            defaultValue={year}
            className="input-field min-h-11 w-24 py-2 px-2 text-base md:text-sm"
            onChange={(event) => {
              if (event.currentTarget.validity.valid && event.currentTarget.value.length === 4)
                event.currentTarget.form?.requestSubmit();
            }}
          />
        )}
      </div>
      {clearHref && (
        <Link
          href={clearHref}
          aria-label="Clear filters"
          className="grid size-11 place-items-center text-pine-700"
        >
          <X size={18} aria-hidden />
        </Link>
      )}
      {community && !expanded && (
        <button
          type="button"
          className="basis-full text-left text-sm font-semibold text-pine-700 md:hidden"
          onClick={() => setExpanded(true)}
        >
          {areaName(community)}
        </button>
      )}
    </Form>
  );
}
