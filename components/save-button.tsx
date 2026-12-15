"use client";

import { useHydrated } from "@/lib/use-hydrated";
import { useSaves } from "@/lib/saves-context";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";

interface SaveButtonProps {
  campId: string;
  size?: "sm" | "md" | "lg";
  showLabel?: boolean;
}

export function SaveButton({
  campId,
  size = "md",
  showLabel = false,
}: SaveButtonProps) {
  const { isSaved, isSaving, setSaved } = useSaves();
  const ready = useHydrated();
  const saved = isSaved(campId);
  const loading = isSaving(campId);

  const sizeClasses = { sm: "w-8 h-8", md: "w-11 h-11", lg: "w-12 h-12" };
  const iconSizes = { sm: "w-4 h-4", md: "w-5 h-5", lg: "w-6 h-6" };

  return (
    <button
      aria-pressed={saved}
      onClick={() => setSaved(campId, !saved)}
      disabled={!ready || loading}
      className={cn(
        "shrink-0 rounded-full flex items-center justify-center gap-2 transition-all duration-300",
        "border shadow-sm hover:shadow-md active:scale-95",
        saved
          ? "bg-terracotta-50 border-terracotta-200 text-terracotta-600 dark:bg-[var(--night-input)] dark:text-terracotta-200 dark:border-terracotta-300"
          : "bg-cream-50 border-cream-400/50 text-bark-400 hover:text-terracotta-600 dark:bg-[var(--night-input)] dark:border-pine-200/65 dark:text-cream-200 dark:hover:text-terracotta-200 hover:border-terracotta-200",
        !showLabel && sizeClasses[size],
        showLabel && "px-5 py-2.5",
        loading && "opacity-60 cursor-not-allowed"
      )}
      title={saved ? "Remove from saved" : "Save camp"}
    >
      {loading ? (
        <div
          className={cn(
            "border-2 border-current border-t-transparent rounded-full animate-spin",
            iconSizes[size]
          )}
        />
      ) : (
        <Heart
          className={cn(
            iconSizes[size],
            "transition-all duration-300",
            saved && "fill-current",
          )}
        />
      )}
      {showLabel && (
        <span className="text-sm font-medium font-body">
          {saved ? "Saved" : "Save"}
        </span>
      )}
    </button>
  );
}
