import { safeExternalHref } from "@/lib/admin/safe-url";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  MapPin,
  Clock,
  UtensilsCrossed,
  Sunrise,
  ExternalLink,
  Calendar,
  CalendarPlus,
  DollarSign,
  Users,
  ShieldCheck,
  Sunset,
} from "lucide-react";
import { getCampBySlug, getCampSlugs } from "@/lib/camp-repository";
import {
  CATEGORY_LABELS,
  CATEGORY_COLORS,
  STATUS_CONFIG,
  CAMP_TYPE_LABELS,
  CAMP_TYPE_DESCRIPTIONS,
  SUMMER_WEEKS, SUMMER_YEAR, scheduledInWeek,
  getEffectiveStatus,
  primaryCategory,
  primaryCampType,
} from "@/lib/types";
import { cn, formatCurrency } from "@/lib/utils";
import { SaveButton } from "@/components/save-button";
import { CompareButton } from "@/components/compare-button";
import { LinkifiedText } from "@/components/linkified-text";
import { TrustBadge } from "@/components/trust-badge";
import { ReportButton } from "@/components/report-button";
import { AdminCampBar } from "@/components/admin-camp-bar";
import { routes } from "@/lib/routes";
import { resolvePgConfig } from "@/lib/db-config";
import { truncateAtWord, joinMetaDescription } from "@/lib/seo/meta-description";
import { loadCampTrustDisplays } from "@/lib/admin/trust-display-read";

export const dynamic = "force-dynamic";

const BASE_URL = "https://camp.fit";

export async function generateMetadata(
  props: {
    params: Promise<{ community: string; slug: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  const camp = await getCampBySlug(params.slug);
  if (!camp || camp.communitySlug !== params.community) return {};

  const minPrice = camp.pricing.length
    ? Math.min(...camp.pricing.map((p) => p.amount))
    : null;
  const ageRange =
    camp.ageGroups.length
      ? (() => {
          const ages = camp.ageGroups.flatMap((ag) =>
            ag.minAge !== null && ag.maxAge !== null
              ? [ag.minAge, ag.maxAge]
              : []
          );
          return ages.length
            ? `ages ${Math.min(...ages)}–${Math.max(...ages)}`
            : null;
        })()
      : null;

  const description = joinMetaDescription([
    camp.description ? truncateAtWord(camp.description, 120) : null,
    ageRange && `For ${ageRange}.`,
    minPrice && `Starting at ${formatCurrency(minPrice)}.`,
    camp.neighborhood && `Located in ${camp.neighborhood}, ${camp.displayName}.`,
  ]);

  const canonicalUrl = `${BASE_URL}/c/${params.community}/camps/${camp.slug}`;

  return {
    title: `${camp.name} — ${camp.displayName} Kids Camp`,
    description,
    openGraph: {
      title: `${camp.name} | CampFit`,
      description,
      url: canonicalUrl,
      siteName: "CampFit",
      type: "website",
    },
    twitter: {
      card: "summary",
      title: `${camp.name} | CampFit`,
      description,
    },
    alternates: {
      canonical: canonicalUrl,
    },
  };
}

export async function generateStaticParams() {
  if (!resolvePgConfig()) return [];

  const slugs = await getCampSlugs();
  return slugs.map((c) => ({ community: c.communitySlug, slug: c.slug }));
}

export default async function CommunityDetailPage(
  props: {
    params: Promise<{ community: string; slug: string }>;
  }
) {
  const params = await props.params;
  const camp = await getCampBySlug(params.slug);

  if (!camp || camp.communitySlug !== params.community) notFound();
  const trustDisplay = await loadCampTrustDisplays(camp.id);

  const effectiveStatus = getEffectiveStatus(camp.registrationStatus, camp.registrationOpenDate, camp.registrationCloseDate ?? null);
  const status = STATUS_CONFIG[effectiveStatus];
  const website = safeExternalHref(camp.websiteUrl);
  const registrationLink = effectiveStatus === "OPEN" ? safeExternalHref(camp.applicationUrl) ?? website : website;
  const campCategory = primaryCategory(camp);
  const campTypeVal = primaryCampType(camp);
  const categoryColor = CATEGORY_COLORS[campCategory];
  const firstSchedule = camp.schedules[0];

  const weekAvailability = SUMMER_WEEKS.map((week) => ({
    ...week,
    available: scheduledInWeek(camp, week),
  }));

  const canonicalUrl = `${BASE_URL}/c/${params.community}/camps/${camp.slug}`;

  // JSON-LD structured data
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: camp.name,
    description: camp.description,
    url: canonicalUrl,
    ...(camp.address && {
      location: {
        "@type": "Place",
        name: camp.name,
        address: {
          "@type": "PostalAddress",
          streetAddress: camp.address,
          addressLocality: camp.city || camp.displayName,
          addressRegion: camp.state || undefined,
          addressCountry: "US",
        },
      },
    }),
    ...(firstSchedule && {
      startDate: firstSchedule.startDate,
      endDate: firstSchedule.endDate,
    }),
    ...(camp.pricing.length > 0 && {
      offers: camp.pricing.map((p) => ({
        "@type": "Offer",
        name: p.label,
        price: p.amount,
        priceCurrency: "USD",
        ...(effectiveStatus === "OPEN" ? { availability: "https://schema.org/InStock" }
          : effectiveStatus === "FULL" || effectiveStatus === "CLOSED" ? { availability: "https://schema.org/SoldOut" } : {}),
        ...(camp.websiteUrl && { url: camp.websiteUrl }),
      })),
    }),
    organizer: {
      "@type": "Organization",
      name: camp.name,
    },
    audience: {
      "@type": "Audience",
      audienceType: "Children",
    },
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
  };

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 py-8 sm:py-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <AdminCampBar campId={camp.id} campName={camp.name} />
      {/* Breadcrumb */}
      <Link
        href={routes.community(params.community)}
        className="inline-flex items-center gap-1.5 text-sm text-bark-300 hover:text-pine-500 transition-colors mb-6"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to camps
      </Link>
      {/* Header */}
      <div className="mb-8 animate-fade-up">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className={cn("badge", categoryColor)}>
            {CATEGORY_LABELS[campCategory]}
          </span>
          <span
            className="badge bg-clay-100 text-clay-500"
            title={CAMP_TYPE_DESCRIPTIONS[campTypeVal]}
          >
            {CAMP_TYPE_LABELS[campTypeVal]}
          </span>
          <span className={cn("badge", status.color)}>{status.label}</span>
          <TrustBadge camp={camp} display={trustDisplay.camp} />
        </div>

        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-bark-700 dark:text-cream-100 tracking-tight">
              {camp.name}
            </h1>
            {camp.websiteUrl && (
              <a
                href={camp.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-pine-500 hover:text-pine-600 mt-1 break-all"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                {camp.websiteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}
              </a>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <CompareButton slug={camp.slug} />
            <SaveButton campId={camp.id} size="lg" showLabel />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-4 text-bark-400 dark:text-cream-400">
          {camp.address && (
            <span className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-pine-400" />
              {camp.address}
            </span>
          )}
          {camp.neighborhood && !camp.address && (
            <span className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-pine-400" />
              {camp.neighborhood}, {camp.displayName}
            </span>
          )}
          {firstSchedule?.startTime && (
            <span className="flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-pine-400" />
              {firstSchedule.startTime} – {firstSchedule.endTime}
            </span>
          )}
        </div>
      </div>
      {/* Main content grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column — main content */}
        <div className="lg:col-span-2 space-y-6">
          {/* About */}
          <section className="glass-panel p-6 animate-fade-up stagger-1">
            <h2 className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-3">
              About
            </h2>
            <p className="text-bark-500 dark:text-cream-300 leading-relaxed">
              <LinkifiedText text={camp.description?.trim() || "No description yet. Check the camp website for program details."} />
            </p>
            {camp.interestingDetails && (
              <div className="mt-4 px-4 py-3 rounded-2xl bg-amber-300/10 border border-amber-300/30">
                <p className="text-sm text-amber-600 dark:text-amber-400 font-medium">
                  <LinkifiedText text={camp.interestingDetails} />
                </p>
              </div>
            )}
          </section>

          {/* Summer {SUMMER_YEAR} schedule (summer camps only) */}
          {campTypeVal === "SUMMER_DAY" && (
            <section className="glass-panel p-6 animate-fade-up stagger-2">
              <h2 className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-4 flex items-center gap-2">
                <Calendar className="w-5 h-5 text-pine-400" />
                Summer {SUMMER_YEAR} schedule
              </h2>
              {!weekAvailability.some(week => week.available) ? (
                <p className="text-sm text-bark-400 dark:text-cream-400">
                  No dates listed for summer {SUMMER_YEAR}. Check the camp website for updates.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    {weekAvailability.map((week) => (
                      <div
                        key={week.start}
                        className={cn(
                          "week-cell",
                          week.available
                            ? "week-cell-available"
                            : "week-cell-unavailable"
                        )}
                        title={
                          week.available
                            ? `Scheduled for ${week.label}`
                            : `No dates listed for ${week.label}`
                        }
                      >
                        <span className="text-[10px] leading-tight text-center">
                          {week.label.split(" ")[0]}
                          <br />
                          {week.label.split(" ")[1]?.replace("-", "\u2013") || ""}
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-bark-300 dark:text-cream-400 mt-3">
                    {weekAvailability.filter(week => week.available).length} of {SUMMER_WEEKS.length} weeks scheduled
                  </p>
                </>
              )}
            </section>
          )}

          {/* Non-summer schedules */}
          {campTypeVal !== "SUMMER_DAY" && camp.schedules.length > 0 && (
            <section className="glass-panel p-6 animate-fade-up stagger-2">
              <h2 className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-4 flex items-center gap-2">
                <Calendar className="w-5 h-5 text-pine-400" />
                Schedule
              </h2>
              <div className="space-y-2">
                {[...camp.schedules].sort((a, b) => (a.startDate ?? "").localeCompare(b.startDate ?? "")).map((s) => {
                  const hasDate = s.startDate && s.startDate !== "1970-01-01";
                  const dateRange = hasDate
                    ? (() => {
                        const fmt = (d: string) =>
                          new Date(d + "T12:00:00").toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                          });
                        return s.endDate && s.endDate !== s.startDate
                          ? `${fmt(s.startDate)} – ${fmt(s.endDate)}`
                          : fmt(s.startDate);
                      })()
                    : null;

                  return (
                  <div
                    key={s.id}
                    className="flex items-start justify-between gap-3 px-4 py-3 rounded-xl bg-pine-50 dark:bg-pine-900/30 border border-pine-200/40 dark:border-pine-700/30"
                  >
                    <div>
                      <span className="text-sm font-medium text-bark-600 dark:text-cream-300">
                        {s.label}
                      </span>
                      {dateRange ? (
                        <p className="text-xs text-pine-500 mt-0.5">{dateRange}</p>
                      ) : (
                        <p className="text-xs text-bark-300 dark:text-cream-400 mt-0.5 italic">Dates TBD — check camp website</p>
                      )}
                    </div>
                    {s.startTime && (
                      <span className="text-xs text-bark-400 dark:text-cream-400 shrink-0 mt-0.5">
                        {s.startTime} – {s.endTime}
                      </span>
                    )}
                  </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Ages & Grades */}
          {camp.ageGroups.length > 0 && (
            <section className="glass-panel p-6 animate-fade-up stagger-3">
              <h2 className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-4 flex items-center gap-2">
                <Users className="w-5 h-5 text-pine-400" />
                Ages & Grades
              </h2>
              <div className="flex flex-wrap gap-3">
                {camp.ageGroups.map((ag) => (
                  <div
                    key={ag.id}
                    className="px-4 py-3 rounded-2xl bg-pine-50 dark:bg-pine-900/30 border border-pine-200/50 dark:border-pine-700/40"
                  >
                    <span className="font-display font-semibold text-pine-600 dark:text-pine-300 text-sm">
                      {ag.label}
                    </span>
                    {ag.minAge !== null && ag.maxAge !== null && (
                      <p className="text-xs text-pine-400 dark:text-pine-300 mt-0.5">
                        Ages {ag.minAge}–{ag.maxAge}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right column — sidebar */}
        <div className="space-y-6">
          {/* Pricing */}
          {camp.pricing.length > 0 && (
            <section className="glass-panel p-6 animate-fade-up stagger-1">
              <h2 className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-4 flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-pine-400" />
                Pricing
              </h2>
              <div className="space-y-3">
                {camp.pricing.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-start justify-between p-3 rounded-xl bg-cream-200/40 dark:bg-bark-600/40"
                  >
                    <div>
                      <span className="text-sm font-medium text-bark-500 dark:text-cream-300">
                        {p.label}
                      </span>
                      {p.ageQualifier && (
                        <p className="text-xs text-bark-300 dark:text-cream-400">{p.ageQualifier}</p>
                      )}
                    </div>
                    <div className="text-right shrink-0 ml-3">
                      <span className="font-display font-bold text-bark-700 dark:text-cream-100">
                        {formatCurrency(p.amount)}
                      </span>
                      <span className="text-xs text-bark-300 dark:text-cream-400 block">
                        {p.unit === "FLAT"
                          ? "total"
                          : p.unit === "PER_CAMP"
                            ? "/session"
                            : p.unit === "PER_DAY"
                              ? "/day"
                              : "/week"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              {camp.pricing.some((p) => p.discountNotes) && (
                <div className="mt-3 text-xs text-pine-500 space-y-1">
                  {camp.pricing
                    .filter((p) => p.discountNotes)
                    .map((p) => (
                      <p key={p.id}>{p.discountNotes}</p>
                    ))}
                </div>
              )}
            </section>
          )}

          {/* Details */}
          <section className="glass-panel p-6 animate-fade-up stagger-2">
            <h2 className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-4">
              Details
            </h2>
            <div className="space-y-3">
              {camp.neighborhood && (
                <DetailRow
                  icon={<MapPin className="w-4 h-4 text-pine-400" />}
                  label="Neighborhood"
                  value={camp.neighborhood}
                />
              )}
              {firstSchedule?.startTime && (
                <DetailRow
                  icon={<Clock className="w-4 h-4 text-pine-400" />}
                  label="Hours"
                  value={`${firstSchedule.startTime} – ${firstSchedule.endTime}`}
                />
              )}
              <DetailRow
                icon={<UtensilsCrossed className="w-4 h-4 text-pine-400" />}
                label="Lunch"
                value={camp.lunchIncluded ? "Included" : "Not included"}
              />
              {firstSchedule?.earlyDropOff && (
                <DetailRow
                  icon={<Sunrise className="w-4 h-4 text-amber-400" />}
                  label="Early Drop-off"
                  value={firstSchedule.earlyDropOff}
                />
              )}
              {firstSchedule?.latePickup && (
                <DetailRow
                  icon={<Sunset className="w-4 h-4 text-terracotta-400" />}
                  label="Late Pickup"
                  value={`Until ${firstSchedule.latePickup}`}
                />
              )}
              {camp.registrationOpenDate && (
                <DetailRow
                  icon={<Calendar className="w-4 h-4 text-pine-400" />}
                  label="Registration Opens"
                  value={new Date(camp.registrationOpenDate).toLocaleDateString(
                    "en-US",
                    { month: "long", day: "numeric", year: "numeric" }
                  )}
                />
              )}
              <DetailRow
                icon={<ShieldCheck className="w-4 h-4 text-pine-400" />}
                label="Data Status"
                value={trustDisplay.camp.label}
              />
            </div>
          </section>

          {/* CTA */}
          {registrationLink && (
            <a
              href={registrationLink}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary w-full text-base py-4"
            >
              {effectiveStatus === "OPEN" ? "Register at Camp Website" : "Visit Camp Website"}
              <ExternalLink className="w-4 h-4" />
            </a>
          )}

          {/* Calendar export */}
          {camp.schedules.length > 0 && (
            <a
              href={routes.campCalendarApi(camp.slug)}
              download
              className="btn-secondary w-full text-sm py-3 flex items-center justify-center gap-2"
            >
              <CalendarPlus className="w-4 h-4" />
              Add to Calendar (.ics)
            </a>
          )}

          {/* Report */}
          <div className="flex justify-center pt-2">
            <ReportButton campId={camp.id} />
          </div>
        </div>
      </div>
    </div>
  );
}

function DetailRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 shrink-0">{icon}</div>
      <div>
        <span className="text-xs text-bark-300 dark:text-cream-400 uppercase tracking-wide font-semibold">
          {label}
        </span>
        <p className="text-sm text-bark-500 dark:text-cream-300">{value}</p>
      </div>
    </div>
  );
}
