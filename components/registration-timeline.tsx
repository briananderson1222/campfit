"use client";

import { useState, type ComponentType } from "react";
import Link from "next/link";
import {
  Bell, BellRing, CalendarArrowDown, ChevronDown, CalendarDays, CircleCheck, Dices, DoorClosed, DoorOpen, ExternalLink, HandCoins, Loader2, Ticket, TriangleAlert,
} from "lucide-react";
import { safeExternalHref } from "@/lib/admin/safe-url";
import { useLang } from "@/lib/i18n/lang-context";
import {
  compareEvents, EVENT_COPY, eventCountdown, eventPhase, eventTitle, formatEventDay, formatEventTime, nextEvent, splitTimeline,
  type EventKind, type EventLang, type TimelineEvent,
} from "@/lib/registration-events";
import { useHydrated } from "@/lib/use-hydrated";
import { cn } from "@/lib/utils";

/**
 * Registration dates for families: a compact, date-ordered list with the
 * next action marked. Status is always in words and icons, never color
 * alone. Times are the provider's own wall time and zone.
 */

const KIND_ICON: Record<EventKind, ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
  OPENING: DoorOpen, CLOSING: DoorClosed, AID_DEADLINE: HandCoins, LOTTERY_APPLICATION: Ticket, LOTTERY_RESULT: Dices,
};

const chip = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold";

function useCopy() {
  const { lang } = useLang();
  const l: EventLang = lang === "es" ? "es" : "en";
  return { lang: l, copy: EVENT_COPY[l] };
}

/** A family's reminder for one event, saved on the server. */
function RemindButton({ event, label }: { event: TimelineEvent; label: string }) {
  const { copy } = useCopy();
  const hydrated = useHydrated();
  const [on, setOn] = useState(Boolean(event.remind));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = async () => {
    const next = !on;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/registration-reminders", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventId: event.id, on: next }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(body?.error || copy.remindFailed);
      setOn(Boolean(body.on));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : copy.remindFailed);
    } finally {
      setBusy(false);
    }
  };
  const Icon = busy ? Loader2 : on ? BellRing : Bell;
  return (
    <span className="flex shrink-0 flex-col items-end">
      <button
        type="button"
        onClick={toggle}
        disabled={!hydrated || busy}
        aria-pressed={on}
        aria-label={copy.remindLabel(label)}
        className={cn(
          "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine-500 disabled:opacity-60",
          on ? "bg-pine-100 text-pine-800 dark:bg-pine-900/60 dark:text-pine-100" : "text-bark-500 hover:bg-cream-200/70 dark:text-cream-300 dark:hover:bg-bark-600/50",
        )}
      >
        <Icon className={cn("h-4 w-4", busy && "animate-spin")} aria-hidden />
        <span className="hidden sm:inline">{on ? copy.reminding : copy.remind}</span>
      </button>
      <span role="status" className="max-w-48 text-right text-xs text-red-700 dark:text-red-300">{error}</span>
    </span>
  );
}

function EventRow({ event, isNext, campName, showCamp }: {
  event: TimelineEvent; isNext: boolean; campName?: string; showCamp?: { name: string; href: string };
}) {
  const { lang, copy } = useCopy();
  const phase = eventPhase(event);
  const passed = phase === "passed";
  const Icon = passed ? CircleCheck : KIND_ICON[event.kind];
  const time = formatEventTime(event, lang);
  const title = eventTitle(event, lang);
  const official = safeExternalHref(event.officialUrl);
  const scope = event.sessions
    ? event.sessions.length === 1 ? event.sessions[0].label : copy.sessions(event.sessions.length)
    : null;
  return (
    <li className={cn("flex items-start gap-3 rounded-xl px-2 py-2", isNext && "bg-amber-300/15 dark:bg-amber-900/20")}>
      <span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
        passed ? "bg-cream-200 text-bark-400 dark:bg-bark-600 dark:text-cream-300"
          : isNext ? "bg-amber-400 text-white dark:bg-amber-500" : "bg-pine-100 text-pine-700 dark:bg-pine-900/60 dark:text-pine-100")}>
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold [overflow-wrap:anywhere]",
          passed ? "text-bark-400 dark:text-cream-400" : "text-bark-700 dark:text-cream-100")}>
          <span>{title}</span>
          {isNext && <span className={cn(chip, "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100")}>{copy.next} · {eventCountdown(event, lang)}</span>}
          {!event.confirmed && (
            <span className={cn(chip, "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100")} title={copy.unconfirmedNote}>
              <TriangleAlert className="h-3 w-3" aria-hidden /><span>{copy.unconfirmed}</span>
              <span className="sr-only">. {copy.unconfirmedNote}</span>
            </span>
          )}
          {event.preview && <span className={cn(chip, "bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100")}>{copy.preview}</span>}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-bark-500 dark:text-cream-300">
          <time dateTime={event.startsAt ?? event.localDate} className={cn(passed && "line-through decoration-1")}>
            {formatEventDay(event.localDate, lang)}{time ? ` · ${time}` : ""}
          </time>
          {passed && <span>{event.kind === "OPENING" ? copy.arrived : copy.passed}</span>}
          {scope && <span title={event.sessions?.map((s) => s.label).join(", ")}>{scope}</span>}
          {showCamp && <Link href={showCamp.href} className="font-semibold text-pine-700 underline-offset-2 hover:underline dark:text-pine-200">{showCamp.name}</Link>}
          {official && !passed && (
            <a href={official} target="_blank" rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center gap-1 font-semibold text-pine-700 underline-offset-2 hover:underline dark:text-pine-200">
              {copy.provider}<ExternalLink className="h-3 w-3" aria-hidden />
              <span className="sr-only"> ({campName ?? showCamp?.name})</span>
            </a>
          )}
        </p>
      </div>
      {event.remind !== undefined && !passed && <RemindButton event={event} label={`${title}, ${showCamp?.name ?? campName ?? ""}`} />}
    </li>
  );
}

/** The nearest dates, and the rest behind a native disclosure so long seasons never push the page down. */
function EventList({ events, next, campName, camps }: {
  events: TimelineEvent[]; next: TimelineEvent | null; campName?: string; camps?: Map<string, { name: string; href: string }>;
}) {
  const { copy } = useCopy();
  const { shown, more } = splitTimeline(events);
  const row = (event: TimelineEvent) => (
    <EventRow key={event.id} event={event} isNext={event === next} campName={campName} showCamp={camps?.get(event.campId)} />
  );
  return (
    <>
      <ol className="space-y-0.5">{shown.map(row)}</ol>
      {more.length > 0 && (
        <details className="group mt-1">
          <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-pine-700 hover:bg-cream-200/70 dark:text-pine-200 dark:hover:bg-bark-600/50">
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
            {copy.more(more.length)}
          </summary>
          <ol className="space-y-0.5">{more.map(row)}</ol>
        </details>
      )}
    </>
  );
}

/** Camp detail: the listing's current season, nearest dates first. */
export function RegistrationTimeline({ events, campName }: { events: TimelineEvent[]; campName: string }) {
  const { copy } = useCopy();
  if (!events.length) return null;
  const next = nextEvent(events);
  return (
    <section className="glass-panel p-5 sm:p-6" aria-labelledby="registration-dates-heading">
      <h2 id="registration-dates-heading" className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-bark-700 dark:text-cream-100">
        <CalendarDays className="h-5 w-5 text-pine-500" aria-hidden />
        {copy.heading}
      </h2>
      <EventList events={events} next={next} campName={campName} />
    </section>
  );
}

/** Saved: upcoming dates across saved camps, date order, with the next action first. */
export function SavedRegistrationDates({ dates, camps }: {
  dates: Record<string, TimelineEvent[]>;
  camps: { id: string; name: string; href: string }[];
}) {
  const { copy } = useCopy();
  const names = new Map(camps.map((c) => [c.id, c]));
  const upcoming = Object.values(dates).flat().filter((e) => names.has(e.campId) && eventPhase(e) !== "passed").sort(compareEvents);
  if (!upcoming.length) return null;
  const next = upcoming[0];
  return (
    <section id="registration-dates" className="glass-panel mb-6 scroll-mt-24 p-5" aria-labelledby="saved-registration-dates">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 id="saved-registration-dates" className="flex items-center gap-2 font-display text-lg font-bold text-bark-700 dark:text-cream-100">
          <CalendarDays className="h-5 w-5 text-pine-500" aria-hidden />
          {copy.heading}
        </h2>
        <a href="/api/calendar/export?scope=openings" download="campfit-registration.ics" title={copy.calendarNote}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-pine-700 hover:bg-cream-200/70 dark:text-pine-200 dark:hover:bg-bark-600/50">
          <CalendarArrowDown className="h-4 w-4" aria-hidden />{copy.calendar}
          <span className="sr-only">. {copy.calendarNote}</span>
        </a>
      </div>
      <EventList events={upcoming} next={next} camps={names} />
    </section>
  );
}

/** Compare: the next date in one line, and how many more follow. */
export function RegistrationNextDate({ events }: { events: TimelineEvent[] | undefined }) {
  const { lang, copy } = useCopy();
  const ahead = (events ?? []).filter((e) => eventPhase(e) !== "passed");
  if (!ahead.length) return <span className="text-sm text-bark-300">{copy.noneAhead}</span>;
  const [next, ...rest] = ahead;
  const Icon = KIND_ICON[next.kind];
  const time = formatEventTime(next, lang);
  return (
    <div className="text-sm">
      <p className="flex items-center gap-1.5 font-semibold text-bark-700 dark:text-cream-100">
        <Icon className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden />
        {eventTitle(next, lang)}
      </p>
      <p className="text-xs text-bark-500 dark:text-cream-300">
        <time dateTime={next.startsAt ?? next.localDate}>{formatEventDay(next.localDate, lang)}{time ? ` · ${time}` : ""}</time>
        {!next.confirmed && <> · <TriangleAlert className="inline h-3 w-3" aria-hidden /> {copy.unconfirmed}</>}
        {rest.length > 0 && <> · +{rest.length}</>}
      </p>
    </div>
  );
}
