"use client";

import Link from "next/link";
import { formatRegistrationDate } from "@/lib/date-format";
import { scheduleSummary } from "@/lib/public-availability";
import {
  MapPin,
  Clock,
  UtensilsCrossed,
  Sunrise,
} from "lucide-react";
import {
  Camp,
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
import { TrustBadge } from "@/components/trust-badge";
import { useCommunity } from "@/lib/community-context";
import { SaveButton } from "@/components/save-button";
import { routes } from "@/lib/routes";

export function CampCard({ camp, weeklyOnly }: { camp: Camp; weeklyOnly?: boolean }) {
  const { slug: communitySlug } = useCommunity();
  const lowestPrice = lowestRate(camp.pricing, weeklyOnly ? "PER_WEEK" : undefined);
  const ageRange = getAgeRangeSummary(camp.ageGroups);
  const effectiveStatus = camp.registrationStatus;
  const status = STATUS_CONFIG[effectiveStatus];
  const campCategory = primaryCategory(camp);
  const campTypeVal = primaryCampType(camp);
  const categoryColor = CATEGORY_COLORS[campCategory];
  const weeksAvailable = SUMMER_WEEKS.filter(week => scheduledInWeek(camp, week)).length;
  const summary = scheduleSummary(camp.schedules);

  return (
    <div className="camp-card group">
      {/* Header stripe */}
      <div className="h-2 bg-gradient-to-r from-pine-500 via-pine-400 to-pine-300 opacity-80 group-hover:opacity-100 transition-opacity" />

      <div className="p-5 sm:p-6">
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
            <TrustBadge camp={camp} className="badge-contrast" />
          </div>

          <SaveButton campId={camp.id} size="sm" />
        </div>

        {/* Name — full-width link */}
        <Link prefetch={false} href={routes.campDetail(communitySlug, camp.slug)} className="block">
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
                {camp.neighborhood || camp.city}
              </span>
            )}
            {summary.hours && (
              <span className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-pine-400" />
                {summary.hours}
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

        {/* Bottom row: age/weeks + compare + price */}
        <div className="flex items-end justify-between gap-3 pt-3 border-t border-cream-300/60 dark:border-cream-300/45">
          <div className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs text-bark-300 dark:text-cream-400 uppercase tracking-wide font-semibold">
              {ageRange}
            </span>
            {campTypeVal === "SUMMER_DAY" && (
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
                <span className="font-display font-bold text-xl text-bark-700 dark:text-cream-200">
                  {formatCurrency(lowestPrice.amount)}
                </span>
                <span className="text-xs text-bark-300 dark:text-cream-400 block">
                  {priceUnit[lowestPrice.unit]}
                </span>
              </>
            ) : (
              <span className="text-sm text-bark-300 dark:text-cream-400 italic">Contact for pricing</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
