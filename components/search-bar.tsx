"use client";

import type { Ref } from "react";
import { Search, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";

interface SearchBarProps {
  inputRef: Ref<HTMLInputElement>;
  ready: boolean;
  activeFilters: number;
  filtersOpen: boolean;
  value: string;
  onChange: (value: string) => void;
  onFilterToggle?: () => void;
  placeholder?: string;
  calendar?: boolean;
  size?: "lg" | "md";
}

export function SearchBar({
  inputRef,
  ready,
  activeFilters,
  filtersOpen,
  value,
  onChange,
  onFilterToggle,
  calendar,
  placeholder = "Search camps",
  size = "md",
}: SearchBarProps) {
  return (
    <div className="relative group min-w-0">
      <div
        className={cn(
          "absolute inset-0 rounded-2xl bg-pine-400/10 blur-xl opacity-0 group-focus-within:opacity-100 transition-opacity duration-300",
          size === "lg" && "rounded-3xl"
        )}
      />
      <div className="relative flex items-center gap-2">
        <Search
          className={cn(
            "absolute pointer-events-none left-4 text-bark-300 group-focus-within:text-pine-500 transition-colors",
            size === "lg" ? "w-5 h-5" : "w-4 h-4"
          )}
        />
        <input
          ref={inputRef}
          type="search"
          aria-label={calendar ? "Find a camp on the calendar" : "Search camps"}
          title={calendar ? "Search by camp, provider or city" : "Search by camp, provider, session or city"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={cn(
            "input-field min-w-0 pr-2",
            size === "lg"
              ? "pl-11 h-12 text-base shadow-camp"
              : "pl-10 py-3 text-sm"
          )}
        />
        {onFilterToggle && (
          <button
            disabled={!ready}
            data-metric={filtersOpen ? undefined : "open_filters"}
            aria-expanded={filtersOpen}
            aria-controls={calendar ? "calendar-options" : undefined}
            aria-label={calendar ? (filtersOpen ? "Hide filters" : "More filters") : "Toggle filters"}
            onClick={onFilterToggle}
            className={cn(
              "btn-secondary h-12 px-3 sm:px-5 shrink-0 inline-flex gap-2 items-center text-sm",
              filtersOpen && "ring-2 ring-pine-500 dark:ring-pine-200"
            )}
            title="Toggle filters"
          >
            <SlidersHorizontal className="w-4 h-4" /> Filters{activeFilters ? ` (${activeFilters})` : ""}
          </button>
        )}
      </div>
    </div>
  );
}
