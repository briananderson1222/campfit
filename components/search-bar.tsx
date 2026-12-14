"use client";

import type { Ref } from "react";
import { Search, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";

interface SearchBarProps {
  inputRef: Ref<HTMLInputElement>;
  ready: boolean;
  filtersOpen: boolean;
  value: string;
  onChange: (value: string) => void;
  onFilterToggle?: () => void;
  placeholder?: string;
  size?: "lg" | "md";
}

export function SearchBar({
  inputRef,
  ready,
  filtersOpen,
  value,
  onChange,
  onFilterToggle,
  placeholder = "Camp, session or city",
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
            "absolute left-4 text-bark-300 group-focus-within:text-pine-500 transition-colors",
            size === "lg" ? "w-5 h-5" : "w-4 h-4"
          )}
        />
        <input
          ref={inputRef}
          type="text"
          aria-label="Search camps"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={cn(
            "input-field min-w-0 pr-2",
            size === "lg"
              ? "pl-12 py-4 text-base rounded-3xl shadow-camp"
              : "pl-10 py-3 text-sm"
          )}
        />
        {onFilterToggle && (
          <button
            disabled={!ready}
            data-metric={filtersOpen ? undefined : "open_filters"}
            aria-expanded={filtersOpen}
            aria-label="Toggle filters"
            onClick={onFilterToggle}
            className={cn(
              "btn-secondary min-h-11 shrink-0 inline-flex gap-2 items-center text-sm",
              filtersOpen && "ring-2 ring-pine-500"
            )}
            title="Toggle filters"
          >
            <SlidersHorizontal className="w-4 h-4" /> Filters
          </button>
        )}
      </div>
    </div>
  );
}
