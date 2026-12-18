"use client";

import { GitCompareArrows } from "lucide-react";
import { useHydrated } from "@/lib/use-hydrated";
import { useCompare } from "@/lib/compare-context";
import { cn } from "@/lib/utils";

interface CompareButtonProps {
  slug: string;
  className?: string;
  /** A round button that matches the save heart, for a card's corner. */
  iconOnly?: boolean;
}

export function CompareButton({ slug, className, iconOnly }: CompareButtonProps) {
  const { isComparing, toggleCompare, compareList } = useCompare();
  const ready = useHydrated();
  const active = isComparing(slug);
  const atMax = compareList.length >= 3 && !active;

  return (
    <button
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!atMax) toggleCompare(slug);
      }}
      aria-pressed={active}
      disabled={!ready || atMax}
      title={
        atMax
          ? "Max 3 camps can be compared at once"
          : active
            ? "Remove from comparison"
            : "Add to comparison"
      }
      aria-label={iconOnly ? "Compare" : undefined}
      className={cn(
        iconOnly
          ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border shadow-sm transition-all hover:shadow-md active:scale-95"
          : "compare-chip",
        iconOnly
          ? active
            ? "border-pine-300 bg-pine-100 text-pine-700 dark:border-pine-200/60 dark:bg-pine-300/25 dark:text-pine-100"
            : "border-cream-400/50 bg-cream-50 text-bark-400 hover:text-pine-700 dark:border-pine-200/65 dark:bg-[var(--night-input)] dark:text-cream-200"
          : active ? "compare-chip-active" : "compare-chip-inactive",
        atMax && "opacity-40 cursor-not-allowed",
        className
      )}
    >
      <GitCompareArrows className={iconOnly ? "w-5 h-5" : "w-3.5 h-3.5"} />
      {!iconOnly && (active ? "Comparing" : "Compare")}
    </button>
  );
}
