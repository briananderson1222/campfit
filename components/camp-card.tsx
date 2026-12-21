"use client";

import { distanceLabel, type Nearby } from '@/lib/geo/nearby';
import { ListingName, ProviderName } from "./provider-name";

import { venueLabel } from "@/lib/venue";
import Link from "next/link";
import type { BrowseCamp } from "@/lib/browse-camp";
import { sessionDateRange } from "@/lib/date-format";
import { aftercareEnd } from '@/lib/aftercare';
import { scheduleSummary, sessionHours } from "@/lib/public-availability";
import {
  MapPin,
  UtensilsCrossed,
  Sunrise,
} from "lucide-react";
import {
  SUMMER_WEEKS, SUMMER_YEAR, scheduledInWeek,
  CATEGORY_LABELS,
  CAMP_TYPE_LABELS,
  primaryCategory,
  primaryCampType,
} from "@/lib/types";
import { priceUnit, formatCurrency, lowestRate, getAgeRangeSummary } from "@/lib/utils";
import { CompareButton } from "@/components/compare-button";
import { DateEvidence } from "./date-evidence";
import { RegistrationPill } from "./registration-pill";
import { ConfirmLine } from "./listing-confidence";
import { seasonSessions } from "@/lib/season-coverage";
import { useCommunity } from "@/lib/community-context";
import { SaveButton } from "@/components/save-button";
import { ProviderIcon } from "@/components/provider-icon";
import { routes } from "@/lib/routes";
import { ListingPicture } from "@/components/listing-picture";
import { MixedAvailabilityMark } from "@/components/session-availability";

export function CampCard({ near, camp, dates, weeklyOnly }: {
  near?: Nearby;
  camp: BrowseCamp; dates: BrowseCamp["schedules"]; weeklyOnly?: boolean;
}) {
  const { slug: communitySlug } = useCommunity();
  const lowestPrice = lowestRate(camp.pricing, weeklyOnly ? "PER_WEEK" : undefined);
  const ageRange = getAgeRangeSummary(camp.ageGroups);
  const pending = !seasonSessions(camp).length;
  const campCategory = primaryCategory(camp);
  const campTypeVal = primaryCampType(camp);
  const weeksAvailable = SUMMER_WEEKS.filter(week => scheduledInWeek({ schedules: dates }, week)).length;
  const summary = scheduleSummary(dates);
  const next = dates[0];
  const pickup = next && aftercareEnd(next);
  const detail = routes.campDetail(camp.communitySlug ?? communitySlug, camp.slug);

  return (
    <div className="camp-card group flex flex-col min-w-0 wrap-anywhere">
      <Link prefetch={false} href={detail} tabIndex={-1} aria-hidden className="block">
        <ListingPicture campId={camp.id} variant="card" />
      </Link>
      <div className="p-4 sm:p-5 flex flex-col flex-1">
        {/* Save and compare sit in the corner, so neither needs a row of its own. */}
        <div className="absolute right-3 top-3 z-10 flex flex-col gap-2">
          <SaveButton campId={camp.id} size="md" />
          <CompareButton slug={camp.slug} iconOnly />
        </div>
        <Link prefetch={false} href={detail} className="block">
          <div className="flex items-start gap-3 pr-12">
            <ProviderIcon src={camp.providerIcon} />
            <h3 className="min-w-0 font-display font-bold text-xl text-bark-700 dark:text-cream-200 leading-snug group-hover:text-pine-600 dark:group-hover:text-pine-200 transition-colors">
              <ListingName camp={camp} />
            </h3>
          </div>
          <div className="pr-12 mb-2"><ProviderName camp={camp} /></div>
          <div className="grid gap-1 text-sm text-bark-500 dark:text-cream-300 mb-3">
            {venueLabel(camp) && <span className="inline-flex items-center gap-1">
              <MapPin aria-hidden size={15} className="shrink-0 text-pine-600"/>{venueLabel(camp)}
            </span>}
            {near && camp.location && <span className="font-semibold text-pine-700 dark:text-pine-200">{distanceLabel(near, camp.location)}</span>}
            <span>{CATEGORY_LABELS[campCategory]} · {CAMP_TYPE_LABELS[campTypeVal]}</span>
          </div>
        </Link>
        <div className="flex flex-wrap items-center gap-2 mb-3 pr-12">
          <RegistrationPill camp={camp} />
          {camp.availabilityMixed && <MixedAvailabilityMark />}
          <DateEvidence camp={camp} dates={dates} />
        </div>
        {/* The card already says when dates, ages, price or registration are missing. */}
        <ConfirmLine camp={camp} sessions={dates} className="-mt-1 mb-3"
          omit={["dates-pending", "ages", "price", "registration"]} />

        {pending && <Link href={detail+'#watch-dates'} prefetch={false}
          className="mb-3 rounded-xl bg-cream-100 dark:bg-pine-500/10 p-3 text-sm">
          <span className="block font-semibold">{SUMMER_YEAR} schedule pending</span>
          <span className="underline">Follow for dates</span>
        </Link>}
        {next && (
          <Link data-metric="open_session" prefetch={false} href={detail + "#session-" + encodeURIComponent(next.id)}
            className="mb-3 block rounded-xl bg-pine-50 p-3 text-sm text-pine-800 dark:bg-pine-500/15 dark:text-pine-100 hover:underline">
            <span className="block font-bold">
              {sessionDateRange(next.startDate, next.endDate || next.startDate)}
            </span>
            <span className="block">{[next.label !== camp.name && next.label, sessionHours(next)].filter(Boolean).join(' · ')}</span>
            {pickup && <span className="block font-semibold">Aftercare until {pickup}</span>}
            {dates.length > 1 && <span className="block mt-1 text-xs">+ {dates.length - 1} more {dates.length === 2 ? 'session' : 'sessions'}</span>}
          </Link>
        )}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex flex-col flex-1 basis-28 min-w-0">
            <span className="text-sm font-semibold">{ageRange}</span>
            {campTypeVal === "SUMMER_DAY" && (weeksAvailable > 0 || (!next && !pending)) && (
              <span className="text-xs text-bark-300 dark:text-cream-400">
                {weeksAvailable > 0
                  ? `${weeksAvailable} week${weeksAvailable !== 1 ? "s" : ""} in summer ${SUMMER_YEAR}`
                  : "Contact for schedule"}
              </span>
            )}
          </div>
          <div className="text-right max-w-full">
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
        {(summary.earlyDropOff || (camp.lunchIncluded && camp.schedules.length > 0)) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-3 pt-2 border-t border-cream-300/60 dark:border-cream-300/45 text-xs">
            {summary.earlyDropOff && <span className="inline-flex min-h-8 gap-1 items-center"><Sunrise size={15} aria-hidden/>Early drop-off</span>}
            {camp.lunchIncluded && camp.schedules.length > 0 && <span className="inline-flex min-h-8 gap-1 items-center"><UtensilsCrossed size={15} aria-hidden/>Check lunch by session</span>}
          </div>
        )}
      </div>
    </div>
  );
}
