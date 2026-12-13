"use client";

import Link from "next/link";
import { useState } from "react";
import { formatCampDate } from "@/lib/date-format";
import { sessionHours } from "@/lib/public-availability";
import { routes } from "@/lib/routes";
import { scheduledInWeek, STATUS_CONFIG, SUMMER_WEEKS, SUMMER_YEAR, type SavedCamp } from "@/lib/types";

export function SavedWeeks({ saves }: { saves: SavedCamp[] }) {
  const [selected, setSelected] = useState("");
  const weeks = SUMMER_WEEKS.map(week => {
    const matches = saves.flatMap(({ camp }) => {
      const sessions = camp.schedules
        .filter(session => scheduledInWeek({ schedules: [session] }, week))
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.label.localeCompare(b.label));
      return sessions.length ? [{ camp, sessions }] : [];
    });
    return { ...week, matches };
  }).filter(week => week.matches.length);
  const active = weeks.find(week => week.start === selected) ?? weeks[0];
  if (!active) return null;

  return (
    <section aria-labelledby="saved-weeks" className="glass-panel mb-6 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="saved-weeks" className="font-display text-lg font-bold">Summer {SUMMER_YEAR} by week</h2>
        <select
          aria-label="Week to compare"
          className="max-w-full rounded-xl border border-pine-300 bg-cream-50 px-3 py-2 text-sm dark:bg-bark-700"
          value={active.start}
          onChange={event => setSelected(event.target.value)}
        >
          {weeks.map(week => (
            <option key={week.start} value={week.start}>
              {week.label} · {week.matches.length} {week.matches.length === 1 ? "camp" : "camps"}
            </option>
          ))}
        </select>
      </div>
      <p className="my-3 text-sm text-bark-500 dark:text-cream-300">
        Your saves are private to your account. Sessions in the same week may run on different days. Check dates, hours and spots with the provider.
      </p>
      <div aria-live="polite" className="space-y-3">
        {active.matches.map(({ camp, sessions }) => (
          <div key={camp.id} className="border-t border-pine-200/50 pt-3 [overflow-wrap:anywhere]">
            <h3 className="font-semibold">{camp.name}</h3>
            <p className="text-xs text-bark-500 dark:text-cream-300">Registration · {STATUS_CONFIG[camp.registrationStatus].label}</p>
            <ul className="text-sm">
              {sessions.map(session => {
                const start = formatCampDate(session.startDate, { month: 'short', day: 'numeric' });
                const end = session.endDate && session.endDate !== session.startDate
                  ? formatCampDate(session.endDate, { month: 'short', day: 'numeric' }) : null;
                return (
                  <li key={session.id}>
                    <Link className="flex flex-wrap justify-between gap-x-3 py-2"
                      href={routes.campDetail(camp.communitySlug, camp.slug) + '#session-' + encodeURIComponent(session.id)}>
                      <span className="underline underline-offset-2">{session.label || "View session"}</span>
                      <span>{[end ? start + ' – ' + end : start, sessionHours(session)].filter(Boolean).join(' · ')}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
