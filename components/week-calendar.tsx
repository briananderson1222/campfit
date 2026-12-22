"use client";

import { distanceLabel, type Nearby } from '@/lib/geo/nearby';
import { ListingName, ProviderName } from "./provider-name";

import Link from "next/link";
import type { CalendarCamp } from "@/lib/browse-camp";
import { SUMMER_WEEKS, CATEGORY_LABELS, CampCategory, primaryCategory } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useCommunity } from "@/lib/community-context";
import { TrustBadge } from "@/components/trust-badge";
import { TrustLegend } from "@/components/listing-confidence";
import { routes } from "@/lib/routes";

interface WeekCalendarProps {
  near?: Nearby;
  camps: CalendarCamp[];
  selectedWeek?: string;
}

const CATEGORY_BAR_COLORS: Record<CampCategory, string> = {
  SPORTS: "bg-terracotta-400",
  ARTS: "bg-amber-300",
  STEM: "bg-sky-400",
  NATURE: "bg-pine-500",
  ACADEMIC: "bg-bark-400",
  MUSIC: "bg-purple-500",
  THEATER: "bg-rose-500",
  COOKING: "bg-orange-400",
  MULTI_ACTIVITY: "bg-pine-300",
  OTHER: "bg-clay-300",
};

export function WeekCalendar({ near, camps, selectedWeek }: WeekCalendarProps) {
  const { slug: communitySlug } = useCommunity();

  return (
    <div className="lg:overflow-x-auto">
      {camps.length > 0 && <TrustLegend className="mb-2 lg:sticky lg:left-0" />}
      <div className="lg:min-w-[880px]">
        {/* Header row */}
        <div className="hidden lg:flex items-end gap-0 mb-2">
          <div className="w-52 shrink-0" />
          {SUMMER_WEEKS.map((week) => (
            <div
              key={week.start}
              className={cn("flex-1 text-center px-0.5", week.start === selectedWeek && "bg-pine-100 dark:bg-pine-600 rounded-t-lg")}
            >
              <span className={cn("text-xs uppercase tracking-wide leading-none",
                week.start === selectedWeek ? "font-bold text-pine-900 dark:text-cream-100" : "font-semibold text-bark-300")}>
                {week.label.split("-")[0].trim()}
              </span>
            </div>
          ))}
        </div>

        {/* Camp rows */}
        <div className="divide-y divide-pine-200/50 lg:divide-none lg:space-y-1">
          {camps.map((camp) => {
            const barColor = CATEGORY_BAR_COLORS[primaryCategory(camp)];

            return (
              <div key={camp.id} className="calendar-row flex flex-wrap items-center gap-2 py-4 lg:flex-nowrap lg:gap-0 lg:py-0">
                {/* Camp name */}
                <div className="w-full shrink-0 lg:w-52 lg:pr-3">
                  <div className="flex items-center gap-1">
                    <Link
                      prefetch={false}
                      href={routes.campDetail(camp.communitySlug ?? communitySlug, camp.slug)}
                      className="text-base lg:text-sm font-semibold text-bark-500 dark:text-cream-100 hover:text-pine-600 [overflow-wrap:anywhere] lg:truncate transition-colors"
                    >
                      <ListingName camp={camp} />
                    </Link>
                    <TrustBadge camp={camp} variant="dot" className="shrink-0" />
                  </div>
                  <ProviderName camp={camp} />
                  {near && camp.location && <p className="text-sm font-semibold">{distanceLabel(near, camp.location)}</p>}
                  <span className="text-xs text-bark-400 dark:text-cream-300">
                    {camp.city && camp.city + " · "}{CATEGORY_LABELS[primaryCategory(camp)]}
                  </span>
                </div>

                {/* Week cells */}
                {SUMMER_WEEKS.map((week,index) => {
                  const first = camp.anchors[index];
                  const pickup = camp.pickups?.find(session => session.id === first);
                  const care = pickup ? ` · ${pickup.care ? 'Aftercare' : 'Runs'} until ${pickup.until}` : '';

                  return (
                    <div
                      key={week.start}
                      className={cn("lg:block lg:flex-1 lg:px-0.5",
                        (!first || (selectedWeek && selectedWeek !== week.start)) && "hidden",
                        selectedWeek && selectedWeek !== week.start && "lg:opacity-40")}
                    >
                      {first ? (
                        <Link
                          data-metric="open_session"
                          href={routes.campDetail(camp.communitySlug ?? communitySlug, camp.slug) + "#session-" + encodeURIComponent(first)}
                          prefetch={false}
                          aria-label={`View ${camp.name} sessions for ${week.label}${care}`}
                          title={`${camp.name} — ${week.label}${care}`}
                          className="flex min-h-11 items-center gap-2 rounded-lg border border-pine-200 px-2 text-sm font-semibold hover:ring-2 focus-visible:ring-2 focus-visible:ring-pine-700 lg:border-0 lg:px-0"
                        >
                          <span aria-hidden="true" className={cn("h-2 w-2 rounded-full lg:h-11 lg:w-full lg:rounded-lg lg:opacity-80", barColor)} />
                          <span className="lg:hidden">{week.label}{care}</span>
                        </Link>
                      ) : <div className="h-8 sm:h-10 rounded-lg bg-cream-200/30" />}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
