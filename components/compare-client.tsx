"use client";

import { ListingName, ProviderName } from "./provider-name";

import { InviteParents } from "@/components/invite-parents";
import { useState, useCallback, useEffect } from "react";
import { BackToResults } from "@/components/back-to-results";
import { venueLabel } from "@/lib/venue";
import Link from "next/link";
import { lunchSummary, scheduleSummary } from "@/lib/public-availability";
import { useRouter } from "next/navigation";
import {
  X,
  Plus,
  MapPin,
  Clock,
  DollarSign,
  Users,
  CalendarDays,
  ExternalLink,
  Share2,
} from "lucide-react";
import {
  Camp,
  CATEGORY_LABELS,
  CATEGORY_COLORS,
  STATUS_CONFIG,
  CAMP_TYPE_LABELS,
  SUMMER_WEEKS, scheduledInWeek,
  primaryCategory,
  primaryCampType,
} from "@/lib/types";
import { cn, priceUnit, formatCurrency, formatAgeBand } from "@/lib/utils";
import { formatRegistrationDate, listingZone } from "@/lib/date-format";
import { useCompare } from "@/lib/compare-context";
import { useCommunity } from "@/lib/community-context";
import { TrustBadge } from "@/components/trust-badge";
import { routes } from "@/lib/routes";
import { CompareCareRows } from "@/components/care-quote";
import type { CareQuoteListing } from "@/lib/care-quote";
import type { TimelineEvent } from "@/lib/registration-events";
import { RegistrationNextDate } from "@/components/registration-timeline";

const MAX_COMPARE = 3;

interface CompareClientProps {
  initialCamps: Camp[];
  /** Registration dates by camp ID. Empty while the switch is off. */
  registrationDates?: Record<string, TimelineEvent[]>;
  /** Care quote rules by camp ID. Empty while CAMPFIT_CARE_QUOTES is off. */
  care?: Record<string, CareQuoteListing>;
  today?: string;
}

export function CompareClient({ initialCamps, registrationDates, care, today = "" }: CompareClientProps) {
  const router = useRouter();
  const camps = initialCamps;
  const { setComparison } = useCompare();
  const [shareLink, setShareLink] = useState("");
  useEffect(() => {
    if (initialCamps.length) setComparison(initialCamps.map(c => c.slug));
    setShareLink("");
  }, [initialCamps, setComparison]);
  const [shareToast, setShareToast] = useState(false);
  const { slug: communitySlug } = useCommunity();

  const removeCamp = useCallback(
    (slug: string) => {
      const next = camps.filter((c) => c.slug !== slug);
      setComparison(next.map(c => c.slug));
      router.replace(
        next.length > 0
          ? routes.communityCompare(communitySlug, next.map((c) => c.slug))
          : routes.community(communitySlug),
        { scroll: false }
      );
    },
    [camps, router, communitySlug, setComparison]
  );

  const handleShare = async () => {
    const path = routes.communityCompare(communitySlug, camps.map(camp => camp.slug));
    const url = new URL(path, window.location.origin).href;
    setShareLink("");
    if (navigator.share) {
      try {
        await navigator.share({ title: "Compare camps on CampFit", url });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
        // Fall back when a browser exposes sharing but cannot launch the sheet.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setShareToast(true);
      setTimeout(() => setShareToast(false), 2500);
    } catch {
      setShareLink(url);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-12">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-8 animate-fade-up">
        <div>
          <BackToResults area={communitySlug} />
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-bark-700 tracking-tight">
            Compare Camps
          </h1>
          <p className="text-bark-400 mt-1">
            Side-by-side comparison · up to {MAX_COMPARE} camps
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {camps.length > 0 && <InviteParents camps={camps} />}
        {camps.length > 1 && (
          <button
            onClick={handleShare}
            className="btn-secondary text-sm gap-1.5 shrink-0 relative"
            title="Share comparison"
          >
            <Share2 className="w-4 h-4" />
            Share
            {shareToast && (
              <span role="status" className="absolute -top-8 right-0 bg-bark-700 text-white text-xs rounded-lg px-3 py-1.5 whitespace-nowrap shadow-lg">
                Link copied!
              </span>
            )}
          </button>
        )}
        </div>
      </div>

      {shareLink && <label className="block text-sm mb-4">
        Copy this comparison link
        <input className="input-field w-full" readOnly value={shareLink} onFocus={event => event.target.select()} />
      </label>}
      {camps.length > 0 && camps.length < MAX_COMPARE && (
        <div className="mb-6 p-4 rounded-2xl border-2 border-dashed border-pine-200 text-center animate-fade-up stagger-1">
          <Plus className="w-5 h-5 mx-auto mb-1.5 text-pine-400" />
          <p className="text-sm text-bark-400">
            <Link href={routes.community(communitySlug)} className="text-pine-500 underline">
              Browse camps
            </Link>{" "}and choose <strong>Compare</strong> to add another camp.
          </p>
        </div>
      )}

      {camps.length === 0 ? (
        <div className="text-center py-20 glass-panel">
          <CalendarDays className="w-10 h-10 mx-auto mb-3 text-bark-300 opacity-40" />
          <h3 className="font-display font-bold text-bark-500 text-xl mb-2">
            No camps to compare
          </h3>
          <p className="text-bark-300 mb-6">
            Browse camps and click &ldquo;Compare&rdquo; to add them here
          </p>
          <Link href={routes.community(communitySlug)} className="btn-primary">
            Browse Camps
          </Link>
        </div>
      ) : (
        <div role="region" aria-label="Camp comparison" tabIndex={0} className="overflow-x-auto -mx-4 sm:-mx-6 px-4 sm:px-6">
          <table className="w-full min-w-[600px] border-separate border-spacing-0">
            {/* Camp name headers */}
            <thead>
              <tr>
                <th className="w-36 sm:w-44 text-left pb-4 align-bottom">
                  <span className="text-xs font-semibold text-bark-300 uppercase tracking-wide">
                    Comparing
                  </span>
                </th>
                {camps.map((camp) => (
                  <th key={camp.id} className="pb-4 px-3 align-top">
                    <div className="glass-panel p-4 text-left relative group">
                      <button
                        onClick={() => removeCamp(camp.slug)}
                        className="absolute top-0 right-0 p-3.5 rounded-lg hover:bg-red-50 dark:hover:bg-bark-600 text-bark-500 dark:text-cream-200 hover:text-red-400 transition-all"
                        aria-label={`Remove ${camp.name} from comparison`}
                        title="Remove from comparison"
                      >
                        <X className="w-4 h-4" />
                      </button>
                      <div className="flex flex-wrap gap-1.5 mb-2 pr-6">
                        <span
                          className={cn(
                            "badge badge-contrast text-[10px]",
                            CATEGORY_COLORS[primaryCategory(camp)]
                          )}
                        >
                          {CATEGORY_LABELS[primaryCategory(camp)]}
                        </span>
                        <span
                          className={cn(
                            "badge badge-contrast text-[10px]",
                            STATUS_CONFIG[camp.registrationStatus].color
                          )}
                        >
                          {STATUS_CONFIG[camp.registrationStatus].label}
                        </span>
                        <TrustBadge camp={camp} className="text-[10px]" />
                      </div>
                      <Link
                        href={routes.campDetail(camp.communitySlug, camp.slug)}
                        className="font-display font-bold text-bark-700 hover:text-pine-600 transition-colors leading-tight block"
                      >
                        <ListingName camp={camp} />
                      </Link>
                      <ProviderName camp={camp} />
                      {venueLabel(camp) && (
                        <p className="text-xs text-bark-400 mt-1 flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {venueLabel(camp)}
                        </p>
                      )}
                    </div>
                  </th>
                ))}
                {/* Empty slot placeholder */}
                {camps.length < MAX_COMPARE && (
                  <th className="pb-4 px-3 align-top">
                    <div className="rounded-2xl border-2 border-dashed border-pine-200/60 p-4 h-full flex flex-col items-center justify-center min-h-[96px]">
                      <Plus className="w-5 h-5 text-pine-300" />
                      <span className="text-xs text-bark-300 mt-1">Add camp</span>
                    </div>
                  </th>
                )}
              </tr>
            </thead>

            <tbody>
              <CompareRow label="Camp Type" icon={<CalendarDays className="w-3.5 h-3.5" />}>
                {camps.map((c) => (
                  <td key={c.id} className="px-3 py-3 align-top">
                    <span className="text-sm text-bark-600">
                      {CAMP_TYPE_LABELS[c.campType] || c.campType}
                    </span>
                  </td>
                ))}
              </CompareRow>

              <CompareRow label="Ages" icon={<Users className="w-3.5 h-3.5" />}>
                {camps.map((c) => (
                  <td key={c.id} className="px-3 py-3 align-top">
                    {c.ageGroups.length ? (
                      <ul className="space-y-1 text-sm text-bark-600 dark:text-cream-200">
                        {c.ageGroups.map(group => <li key={group.id}>{formatAgeBand(group)}</li>)}
                      </ul>
                    ) : "Ages not listed"}
                  </td>
                ))}
              </CompareRow>

              <CompareRow label="Price" icon={<DollarSign className="w-3.5 h-3.5" />}>
                {camps.map((c) => (
                  <td key={c.id} className="px-3 py-3 align-top">
                    {c.pricing.length > 0 ? (
                      <div className="space-y-1">
                        {c.pricing.map((p) => (
                          <div key={p.id} className="flex items-baseline justify-between gap-2">
                            <span className="text-xs text-bark-400">{p.label}</span>
                            <span className="font-display font-bold text-bark-700 text-sm whitespace-nowrap">
                              {formatCurrency(p.amount)}
                              <span className="text-xs font-normal text-bark-300">
                                {priceUnit[p.unit]}
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-sm text-bark-300">Contact camp</span>
                    )}
                  </td>
                ))}
              </CompareRow>

              {care && <CompareCareRows camps={camps} care={care} today={today} />}

              <CompareRow label="Hours" icon={<Clock className="w-3.5 h-3.5" />}>
                {camps.map((c) => {
                  const s = scheduleSummary(c.schedules);
                  return (
                    <td key={c.id} className="px-3 py-3 align-top">
                      {s.hours ? (
                        <div>
                          <span className="text-sm text-bark-600">
                            {s.hours}
                          </span>
                          {(s.earlyDropOff || s.latePickup) && (
                            <p className="text-xs text-bark-400 mt-0.5">
                              {s.earlyDropOff && `Early drop: ${s.earlyDropOff}`}
                              {s.earlyDropOff && s.latePickup && " · "}
                              {s.latePickup && `Late pickup: ${s.latePickup}`}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-sm text-bark-300">—</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label="Lunch" icon={<span className="text-xs">🥗</span>}>
                {camps.map((c) => (
                  <td key={c.id} className="px-3 py-3 align-top">
                    <span className="text-sm text-bark-500">{lunchSummary(c)}</span>
                  </td>
                ))}
              </CompareRow>

              <CompareRow label="Weeks" icon={<CalendarDays className="w-3.5 h-3.5" />}>
                {camps.map((c) => (
                  <td key={c.id} className="px-3 py-3 align-top">
                    {c.campType === "SUMMER_DAY" ? (
                      <div>
                        <div className="flex flex-wrap gap-1 mb-1">
                          {SUMMER_WEEKS.map((week) => {
                            const available = scheduledInWeek(c, week);
                            return (
                              <div
                                key={week.start}
                                className={cn(
                                  "w-7 h-7 rounded-lg flex items-center justify-center text-[9px] font-medium",
                                  available
                                    ? "bg-pine-500 text-white"
                                    : "bg-cream-200 text-bark-400 dark:bg-bark-600 dark:text-cream-300"
                                )}
                                title={`${week.label}: ${available ? "Available" : "Not available"}`}
                              >
                                {week.label.split(" ")[1]?.split("-")[0]}
                              </div>
                            );
                          })}
                        </div>
                        <p className="text-xs text-bark-400">
                          {SUMMER_WEEKS.filter(week => scheduledInWeek(c, week)).length}/{SUMMER_WEEKS.length} weeks
                        </p>
                      </div>
                    ) : (
                      <span className="text-sm text-bark-600">
                        {c.schedules.length} session{c.schedules.length !== 1 ? "s" : ""}
                      </span>
                    )}
                  </td>
                ))}
              </CompareRow>

              <CompareRow label="Registration" icon={<CalendarDays className="w-3.5 h-3.5" />}>
                {camps.map((c) => (
                  <td key={c.id} className="px-3 py-3 align-top">
                    {/* Reviewed dates where their switch shows them, else the listing's opening. */}
                    {registrationDates?.[c.id] ? (
                      <RegistrationNextDate events={registrationDates[c.id]} />
                    ) : c.registrationOpenDate ? (
                      <span className="text-sm text-amber-600 font-medium">
                        Opens{" "}
                        {formatRegistrationDate(c.registrationOpenDate, c.registrationOpenTime, undefined, listingZone(c))}
                      </span>
                    ) : (
                      <span className="text-sm text-bark-400">—</span>
                    )}
                  </td>
                ))}
              </CompareRow>

              {/* CTA row */}
              <tr>
                <td className="pt-4 pb-2 pr-3">
                  <span className="text-xs font-semibold text-bark-300 uppercase tracking-wide">
                    Actions
                  </span>
                </td>
                {camps.map((c) => (
                  <td key={c.id} className="px-3 pt-4 pb-2 align-top">
                    <div className="flex flex-col gap-2">
                      <Link
                        href={routes.campDetail(c.communitySlug, c.slug)}
                        className="btn-secondary text-xs py-2 justify-center"
                      >
                        View Details
                      </Link>
                      {c.websiteUrl && (
                        <a
                          href={c.websiteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-primary text-xs py-2 justify-center"
                        >
                          {c.registrationStatus === "OPEN" ? "Register" : "Visit camp website"}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CompareRow({
  label,
  icon,
  children,
}: {
  label: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <tr className="border-t border-cream-300/60">
      <td className="pr-3 py-3 align-top whitespace-nowrap">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-bark-400 uppercase tracking-wide">
          <span className="text-pine-500">{icon}</span>
          {label}
        </div>
      </td>
      {children}
    </tr>
  );
}
