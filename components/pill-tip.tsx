"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/**
 * A pill that explains itself: on hover or keyboard focus with a mouse, on tap
 * with a finger. The note opens in a layer of its own, so a card's rounded
 * corners never clip it, and it stays inside the screen on a phone.
 */
export function PillTip({ pill, children, className, wide }: {
  /** The pill as it already looks. */
  pill: React.ReactNode;
  /** What the pill means. */
  children: React.ReactNode;
  className?: string;
  /** For a note with a list in it. */
  wide?: boolean;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<"hover" | "tap" | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number; width: number } | null>(null);
  const leave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const measure = useCallback(() => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(wide ? 352 : 272, window.innerWidth - 32);
    const left = Math.min(Math.max(16, rect.left), window.innerWidth - width - 16);
    setPlace({ top: rect.bottom + 8, left, width });
  }, [wide]);

  useEffect(() => {
    if (!open) return;
    measure();
    const close = () => setOpen(null);
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!button.current?.contains(target) && !note.current?.contains(target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        button.current?.focus();
      }
    };
    // The note follows its pill as the page scrolls, and closes once the pill is gone from view.
    const follow = () => {
      const rect = button.current?.getBoundingClientRect();
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) close();
      else measure();
    };
    window.addEventListener("scroll", follow, { passive: true, capture: true });
    window.addEventListener("resize", follow);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("scroll", follow, { capture: true });
      window.removeEventListener("resize", follow);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, measure]);

  const fine = () => window.matchMedia?.("(hover: hover) and (pointer: fine)").matches ?? false;
  const hover = (show: boolean) => {
    clearTimeout(leave.current);
    if (!fine() || open === "tap") return;
    if (show) setOpen("hover");
    else leave.current = setTimeout(() => setOpen((now) => (now === "hover" ? null : now)), 120);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-expanded={!!open}
        aria-controls={open ? id : undefined}
        aria-describedby={open ? id : undefined}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((now) => (now === "tap" ? null : "tap"));
        }}
        onMouseEnter={() => hover(true)}
        onMouseLeave={() => hover(false)}
        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible") && fine()) setOpen((now) => now ?? "hover"); }}
        onBlur={() => setOpen((now) => (now === "hover" ? null : now))}
        className={cn("inline-flex max-w-full cursor-help rounded-full text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine-500", className)}
      >
        {pill}
      </button>
      {open && place && createPortal(
        <div
          ref={note}
          id={id}
          role={wide ? undefined : "tooltip"}
          onMouseEnter={() => hover(true)}
          onMouseLeave={() => hover(false)}
          style={{ top: place.top, left: place.left, width: place.width }}
          className="fixed z-50 rounded-2xl border border-cream-300 bg-cream-50 p-3 text-sm leading-snug text-bark-600 shadow-camp-hover dark:border-pine-700 dark:bg-bark-700 dark:text-cream-200"
        >
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}
