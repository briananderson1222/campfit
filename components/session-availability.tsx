"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import {
  Bell, BellOff, BellRing, CalendarClock, CircleCheck, CircleHelp, CircleSlash, ExternalLink, Hourglass, Lock,
  Pause, Play, RefreshCw, type LucideIcon,
} from "lucide-react";
import { CAMPFIT_TIME_ZONE } from "@/lib/date-format";
import { useLang } from "@/lib/i18n/lang-context";
import {
  AVAILABILITY_COPY, availabilityOverview, checkedAgo,
  type ChipKind, type SessionAvailabilityView,
} from "@/lib/session-availability";
import { cn } from "@/lib/utils";

// Each status has an icon and a word, so it reads without color.
const CHIP: Record<ChipKind, { icon: LucideIcon; tone: string }> = {
  open: { icon: CircleCheck, tone: "bg-pine-100 text-pine-800 dark:bg-pine-900/60 dark:text-pine-100" },
  full: { icon: CircleSlash, tone: "bg-terracotta-100 text-bark-700 dark:bg-terracotta-600/30 dark:text-terracotta-100" },
  waitlist: { icon: Hourglass, tone: "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100" },
  closed: { icon: Lock, tone: "bg-bark-100 text-bark-700 dark:bg-bark-800 dark:text-cream-200" },
  soon: { icon: CalendarClock, tone: "bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100" },
  unknown: { icon: CircleHelp, tone: "bg-bark-100 text-bark-700 dark:bg-bark-800 dark:text-cream-200" },
  check: { icon: RefreshCw, tone: "bg-amber-50 text-amber-900 ring-1 ring-amber-300 dark:bg-amber-900/30 dark:text-amber-100" },
};

function Chip({ kind, label }: { kind: ChipKind; label: string }) {
  const { icon: Icon, tone } = CHIP[kind];
  return (
    <span data-availability={kind} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold", tone)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {label}
    </span>
  );
}

const linkClass = "inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-pine-700 underline-offset-2 hover:underline dark:text-pine-200 sm:min-h-8";
const buttonClass = "inline-flex min-h-11 items-center gap-1 rounded-full border border-current/25 px-2.5 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine-600 disabled:opacity-60 sm:min-h-8";

type WatchState = "ACTIVE" | "PAUSED" | null;

/**
 * One session's observed status: chip, when it was checked, the next action
 * (register, or check with the provider), and the reopen alert when offered.
 */
export function SessionAvailability({
  sessionId, sessionLabel, view, now, officialUrl, alerts, preview,
}: {
  sessionId: string;
  sessionLabel: string;
  view: SessionAvailabilityView;
  now: string;
  officialUrl: string | null;
  alerts: { signedIn: boolean; watch: WatchState } | null;
  preview: boolean;
}) {
  const { lang } = useLang();
  const copy = AVAILABILITY_COPY[lang];
  const pathname = usePathname();
  const [watch, setWatch] = useState<WatchState>(alerts?.watch ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const cadenceId = `availability-cadence-${sessionId}`;
  const cadence = view.checkEvery ? copy.every(view.checkEvery) : copy.exportCadence;
  // Daily or slower feeds and operator exports show a timestamp only: no alert offered.
  const offerWatch = alerts && (watch || (view.alertable && (view.kind === "full" || view.kind === "waitlist")));

  async function act(action: "watch" | "pause" | "resume" | "stop") {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch("/api/availability/watches", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ session: sessionId, action }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error();
      setWatch(body?.state === "ACTIVE" || body?.state === "PAUSED" ? body.state : null);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1" data-session-availability={sessionId}>
      <Chip kind={view.kind} label={copy[view.kind]} />
      <span className="text-xs text-bark-500 dark:text-cream-300">
        {copy.checked} <time dateTime={view.observedAt} title={new Intl.DateTimeFormat(lang, { timeZone: CAMPFIT_TIME_ZONE, dateStyle: "medium", timeStyle: "short" }).format(new Date(view.observedAt))}>{checkedAgo(view.observedAt, new Date(now), lang)}</time>
      </span>
      {officialUrl && (
        <a href={officialUrl} target="_blank" rel="noopener noreferrer" className={linkClass}
          aria-label={`${view.kind === "open" ? copy.register : copy.officialPage}: ${sessionLabel}`}>
          {view.kind === "open" ? copy.register : view.kind === "check" ? copy.check : copy.officialPage}
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      )}
      {offerWatch && (
        alerts.signedIn ? (
          <span className="inline-flex flex-wrap items-center gap-1" role="group" aria-label={`${copy.watch}: ${sessionLabel}`}>
            {!watch && (
              <button type="button" className={cn(buttonClass, "text-pine-700 dark:text-pine-200")} disabled={busy}
                aria-pressed={false} aria-describedby={cadenceId} onClick={() => act("watch")}>
                <Bell className="h-3.5 w-3.5" aria-hidden /> {copy.watch}
              </button>
            )}
            {watch === "ACTIVE" && (
              <>
                <a href="/alerts" className="inline-flex min-h-11 items-center gap-1 text-xs font-bold text-pine-700 underline-offset-2 hover:underline dark:text-pine-200 sm:min-h-8">
                  <BellRing className="h-3.5 w-3.5" aria-hidden /> {copy.watching}
                </a>
                <button type="button" className={buttonClass} disabled={busy} onClick={() => act("pause")} aria-label={`${copy.pause}: ${sessionLabel}`}>
                  <Pause className="h-3.5 w-3.5" aria-hidden /> {copy.pause}
                </button>
              </>
            )}
            {watch === "PAUSED" && (
              <>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-bark-500 dark:text-cream-300">
                  <BellOff className="h-3.5 w-3.5" aria-hidden /> {copy.paused}
                </span>
                <button type="button" className={buttonClass} disabled={busy} onClick={() => act("resume")} aria-label={`${copy.resume}: ${sessionLabel}`}>
                  <Play className="h-3.5 w-3.5" aria-hidden /> {copy.resume}
                </button>
              </>
            )}
            {watch && (
              <button type="button" className={buttonClass} disabled={busy} onClick={() => act("stop")} aria-label={`${copy.stop}: ${sessionLabel}`}>
                <BellOff className="h-3.5 w-3.5" aria-hidden /> {copy.stop}
              </button>
            )}
          </span>
        ) : (
          <a className={linkClass} aria-describedby={cadenceId}
            href={"/auth/login?next=" + encodeURIComponent(`${pathname}#session-${sessionId}`)}>
            <Bell className="h-3.5 w-3.5" aria-hidden /> {copy.signIn}
          </a>
        )
      )}
      {offerWatch && (
        <span id={cadenceId} className="w-full text-[11px] text-bark-400 dark:text-cream-400">
          {cadence} · {copy.noGuarantee}
        </span>
      )}
      {(preview || view.test) && <span className="text-[11px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-200">{copy.preview}</span>}
      {error && <span role="alert" className="w-full text-xs font-semibold text-bark-700 dark:text-terracotta-200">{copy.failed}</span>}
    </div>
  );
}

/** A small mark for cards: this listing's sessions differ (one week open, another full). */
export function MixedAvailabilityMark() {
  const { lang } = useLang();
  const copy = AVAILABILITY_COPY[lang];
  return (
    <span data-availability="mixed" title={copy.mixedHint}
      className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-900 ring-1 ring-amber-300 dark:bg-amber-900/30 dark:text-amber-100">
      <Hourglass className="h-3.5 w-3.5" aria-hidden />
      {copy.mixed}
    </span>
  );
}

/** "3 open · 2 full · 1 not tracked": the mix across a listing's sessions. */
export function AvailabilityOverview({ views }: { views: Array<SessionAvailabilityView | null> }) {
  const { lang } = useLang();
  const copy = AVAILABILITY_COPY[lang];
  const counts = availabilityOverview(views);
  const order: Array<ChipKind | "untracked"> = ["open", "waitlist", "full", "soon", "closed", "unknown", "check", "untracked"];
  return (
    <p className="mb-2 flex flex-wrap items-center gap-1.5 text-xs" aria-label={copy.overview}>
      {order.filter((k) => counts[k]).map((k) => k === "untracked"
        ? <span key={k} className="text-bark-500 dark:text-cream-300">{counts[k]} {copy.untracked}</span>
        : <Chip key={k} kind={k} label={`${counts[k]} ${copy[k].toLowerCase()}`} />)}
    </p>
  );
}

/** The status chip on its own, for lists outside the camp page. */
export { Chip as AvailabilityChip };
