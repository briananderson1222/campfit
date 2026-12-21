"use client";

import { useState } from "react";
import Link from "next/link";
import { BellOff, BellRing, Pause, Play } from "lucide-react";
import { formatCampDate } from "@/lib/date-format";
import { useLang } from "@/lib/i18n/lang-context";
import { AVAILABILITY_COPY } from "@/lib/session-availability";
import type { WatchRow } from "@/lib/session-availability-repository";

const HEADING = { en: "Reopen alerts", es: "Avisos de reapertura" } as const;
const EMPTY = { en: "No alerts. Use “Tell me if it reopens” beside a full session.", es: "Sin avisos. Usa “Avísame si se reabre” junto a una sesión llena." } as const;
const ENDS = { en: "Ends", es: "Termina" } as const;
const button = "inline-flex min-h-11 items-center gap-1 rounded-full border border-current/25 px-3 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine-600 disabled:opacity-60";

/** One row per watched session: state, end date, pause/resume and stop. */
export function SessionWatchList({ watches }: { watches: WatchRow[] }) {
  const { lang } = useLang();
  const copy = AVAILABILITY_COPY[lang];
  const [rows, setRows] = useState(watches);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function act(session: string, action: "pause" | "resume" | "stop") {
    setBusy(session);
    setFailed(false);
    try {
      const res = await fetch("/api/availability/watches", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ session, action }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error();
      setRows((all) => body?.state === "STOPPED" ? all.filter((r) => r.session !== session)
        : all.map((r) => (r.session === session ? { ...r, state: body.state } : r)));
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="alerts-heading" className="glass-panel p-5">
      <h1 id="alerts-heading" className="mb-3 font-display text-xl font-bold text-bark-700 dark:text-cream-100">{HEADING[lang]}</h1>
      {!rows.length && <p className="text-sm text-bark-500 dark:text-cream-300">{EMPTY[lang]}</p>}
      <ul className="divide-y divide-pine-200/50 dark:divide-pine-700/50">
        {rows.map((r) => (
          <li key={r.session} className="flex flex-wrap items-center gap-2 py-3 text-sm">
            {r.state === "ACTIVE"
              ? <BellRing className="h-4 w-4 text-pine-700 dark:text-pine-200" aria-label={copy.watching} />
              : <BellOff className="h-4 w-4 text-bark-400" aria-label={copy.paused} />}
            <Link href={`/c/${r.communitySlug}/camps/${r.campSlug}#session-${r.session}`} className="min-w-0 font-semibold text-bark-700 underline-offset-2 hover:underline dark:text-cream-100">
              {r.campName} · {r.label.trim() || formatCampDate(r.startDate)}
            </Link>
            <span className="text-xs text-bark-500 dark:text-cream-300">
              {r.state === "ACTIVE" ? copy.watching : copy.paused} · {ENDS[lang]} {formatCampDate(r.expiresAt)}
            </span>
            <span className="ml-auto inline-flex gap-1.5">
              <button type="button" className={button} disabled={busy === r.session}
                onClick={() => act(r.session, r.state === "ACTIVE" ? "pause" : "resume")}
                aria-label={`${r.state === "ACTIVE" ? copy.pause : copy.resume}: ${r.campName}, ${r.label}`}>
                {r.state === "ACTIVE" ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
                {r.state === "ACTIVE" ? copy.pause : copy.resume}
              </button>
              <button type="button" className={button} disabled={busy === r.session} onClick={() => act(r.session, "stop")}
                aria-label={`${copy.stop}: ${r.campName}, ${r.label}`}>
                <BellOff className="h-3.5 w-3.5" aria-hidden /> {copy.stop}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {failed && <p role="alert" className="mt-2 text-xs font-semibold text-bark-700 dark:text-terracotta-200">{copy.failed}</p>}
    </section>
  );
}
