"use client";

import { venueLabel } from "@/lib/venue";
import Link from "next/link";
import type { BrowseCamp } from "@/lib/browse-camp";
import { formatCampDate, formatRegistrationDate } from "@/lib/date-format";
import { scheduleSummary, sessionHours } from "@/lib/public-availability";
import {
  MapPin,
  UtensilsCrossed,
  Sunrise,
} from "lucide-react";
import {
  SUMMER_WEEKS, SUMMER_YEAR, scheduledInWeek,
  CATEGORY_LABELS,
  CATEGORY_COLORS,
  STATUS_CONFIG,
  CAMP_TYPE_LABELS,
  primaryCategory,
  primaryCampType,
} from "@/lib/types";
import { cn, priceUnit, formatCurrency, lowestRate, getAgeRangeSummary } from "@/lib/utils";
import { CompareButton } from "@/components/compare-button";
import { DateEvidence } from "./date-evidence";
import { seasonSessions } from "@/lib/season-coverage";
import { useCommunity } from "@/lib/community-context";
import { SaveButton } from "@/components/save-button";
import { routes } from "@/lib/routes";

export function CampCard({ camp, dates, weeklyOnly }: {
  camp: BrowseCamp; dates: BrowseCamp["schedules"]; weeklyOnly?: boolean;
}) {
  const { slug: communitySlug } = useCommunity();
  const lowestPrice = lowestRate(camp.pricing, weeklyOnly ? "PER_WEEK" : undefined);
  const ageRange = getAgeRangeSummary(camp.ageGroups);
  const pending = !seasonSessions(camp).length;
  const effectiveStatus = camp.registrationStatus;
  const status = STATUS_CONFIG[effectiveStatus];
  const campCategory = primaryCategory(camp);
  const campTypeVal = primaryCampType(camp);
  const categoryColor = CATEGORY_COLORS[campCategory];
  const weeksAvailable = SUMMER_WEEKS.filter(week => scheduledInWeek(camp, week)).length;
  const summary = scheduleSummary(dates);
  const next = dates[0];
  const detail = routes.campDetail(camp.communitySlug ?? communitySlug, camp.slug);
  const end = next?.endDate && next.endDate !== next.startDate ? next.endDate : null;
  const sameYear = end && next.startDate.slice(0, 4) === end.slice(0, 4);

  return (
    <div className="camp-card group flex flex-col min-w-0 wrap-anywhere">
      {/* Header stripe */}
      <div className="h-2 bg-gradient-to-r from-pine-500 via-pine-400 to-pine-300 opacity-80 group-hover:opacity-100 transition-opacity" />

      <div className="p-4 sm:p-5 flex flex-col flex-1">
        {/* Top row: badges + save button */}
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className={cn("badge badge-contrast", categoryColor)}>
              {CATEGORY_LABELS[campCategory]}
            </span>
            {campTypeVal !== "SUMMER_DAY" && (
              <span className="badge badge-contrast camp-type-badge bg-clay-100 text-clay-500">
                {CAMP_TYPE_LABELS[campTypeVal]}
              </span>
            )}
            <span className={cn("badge badge-contrast max-w-full whitespace-normal", status.color)}>
              {effectiveStatus === "COMING_SOON" && camp.registrationOpenDate
                ? `Opens ${formatRegistrationDate(camp.registrationOpenDate, camp.registrationOpenTime)}`
                : status.label}
            </span>
            <DateEvidence camp={camp} dates={dates} />
          </div>

          <SaveButton campId={camp.id} size="sm" />
        </div>

        {/* Name — full-width link */}
        <Link prefetch={false} href={detail} className="block">
          <h3 className="font-display font-bold text-lg text-bark-700 dark:text-cream-200 leading-snug mb-2 group-hover:text-pine-600 transition-colors">
            {camp.name}
          </h3>

          {/* Description snippet */}
          <p className="text-sm text-bark-400 dark:text-cream-400 leading-relaxed line-clamp-2 mb-4">
            {camp.description}
          </p>

          {/* Meta row */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-bark-400 dark:text-cream-400 mb-4">
            {(camp.neighborhood || camp.city) && (
              <span className="flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-pine-400" />
                {venueLabel(camp)}
              </span>
            )}
            {camp.lunchIncluded && camp.schedules.length > 0 && (
              <span className="flex items-center gap-1.5 text-pine-500">
                <UtensilsCrossed className="w-3.5 h-3.5" />
                Check lunch by session
              </span>
            )}
            {summary.earlyDropOff && (
              <span className="flex items-center gap-1.5 text-amber-500">
                <Sunrise className="w-3.5 h-3.5" />
                Early drop-off
              </span>
            )}
          </div>
        </Link>

        {pending && <Link href={detail+'#watch-dates'} prefetch={false}
          className="mb-3 rounded-xl bg-cream-100 dark:bg-pine-500/10 p-3 text-sm">
          <span className="block font-semibold">{SUMMER_YEAR} schedule pending</span>
          <span className="underline">Follow for dates</span>
        </Link>}
        {next && (
          <Link data-metric="open_session" prefetch={false} href={detail + "#session-" + encodeURIComponent(next.id)}
            className="mb-4 block rounded-xl bg-pine-50 p-3 text-sm text-pine-800 dark:bg-pine-500/15 dark:text-pine-100 hover:underline">
            <span className="block font-bold">
              {formatCampDate(next.startDate, sameYear ? {month: 'short', day: 'numeric'} : undefined)}
              {end && ' – ' + formatCampDate(end)}
            </span>
            <span className="block">{next.label}{next.label && sessionHours(next) ? ' · ' : ''}{sessionHours(next)}</span>
            {dates.length > 1 && <span className="block mt-1 text-xs">+ {dates.length - 1} more {dates.length === 2 ? 'session' : 'sessions'}</span>}
          </Link>
        )}
        {/* Bottom row: age/weeks + compare + price */}
        <div className="mt-auto flex flex-wrap items-end justify-between gap-3 pt-3 border-t border-cream-300/60 dark:border-cream-300/45">
          <div className="flex flex-col flex-1 basis-32 gap-1.5 min-w-0">
            <span className="text-xs text-bark-300 dark:text-cream-400 uppercase tracking-wide font-semibold">
              {ageRange}
            </span>
            {campTypeVal === "SUMMER_DAY" && (weeksAvailable > 0 || (!next && !pending)) && (
              <span className="text-xs text-bark-300 dark:text-cream-400">
                {weeksAvailable > 0
                  ? `${weeksAvailable} week${weeksAvailable !== 1 ? "s" : ""} in summer ${SUMMER_YEAR}`
                  : "Contact for schedule"}
              </span>
            )}
            {/* Compare button — always visible on mobile */}
            <CompareButton slug={camp.slug} className="self-start mt-0.5" />
          </div>

          <div className="text-right shrink-0">
            {lowestPrice !== null ? (
              <>
                {pending && <span className="block text-xs">Listed rate</span>}
                <span className="font-display font-bold text-xl text-bark-700 dark:text-cream-200">
                  {formatCurrency(lowestPrice.amount)}
                </span>
                <span className="text-xs text-bark-300 dark:text-cream-400 block">
                  {priceUnit[lowestPrice.unit]}
                </span>
              </>
            ) : (
              <span className="text-sm text-bark-300 dark:text-cream-400 italic">{weeklyOnly ? 'No weekly rate' : 'Contact for pricing'}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
