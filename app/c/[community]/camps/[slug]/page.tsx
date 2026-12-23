import { directory, stateFor } from '@/lib/communities';
import { InviteParents } from "@/components/invite-parents";
import { formatCampDate, formatRegistrationDate, listingZone, sessionDateRange } from "@/lib/date-format";
import { safeExternalHref } from "@/lib/admin/safe-url";
import type { Metadata } from "next";
import { cache } from "react";
import { publicMetadata } from "@/lib/seo/public-metadata";
import { publicDateChecks } from "@/lib/session-date-checks";
import { seasonSessions } from "@/lib/season-coverage";
import { ProviderIcon } from "@/components/provider-icon";
import { BackToResults } from "@/components/back-to-results";
import { mappableAddress, venueCity, venueLabel } from "@/lib/venue";
import Link from "next/link";
import { lunchSummary, scheduleSummary, sessionHours, sessionRateLabel } from "@/lib/public-availability";
import { sessionGroups, sessionLength } from "@/lib/session-groups";
import { sessionAgesLabel } from "@/lib/session-ages";
import { notFound, redirect } from "next/navigation";
import {
  MapPin,
  Clock,
  UtensilsCrossed,
  Sunrise,
  ExternalLink,
  Calendar,
  CalendarPlus,
  DollarSign,
  Wallet,
  Users,
  Sunset,
} from "lucide-react";
import { getCampBySlug, getCampSlugs, getProviderListings } from "@/lib/camp-repository";
import { ProviderListings } from "@/components/provider-listings";
import { PillTip } from "@/components/pill-tip";
import {
  CATEGORY_LABELS,
  CAMP_TYPE_LABELS,
  CAMP_TYPE_DESCRIPTIONS,
  SUMMER_WEEKS, SUMMER_YEAR, scheduledInWeek, denverDate,
  primaryCategory,
  primaryCampType,
  type Camp,
} from "@/lib/types";
import { cn, formatAgeBand, getAgeRangeSummary, lowestRate, priceUnit, formatCurrency } from "@/lib/utils";
import { SaveButton } from "@/components/save-button";
import { CompareButton } from "@/components/compare-button";
import { LinkifiedText } from "@/components/linkified-text";
import { TrustPill } from "@/components/date-evidence";
import { checkedDays } from "@/lib/listing-evidence";
import { ListingName, ProviderName } from "@/components/provider-name";
import { overlappingSeries } from "@/lib/session-overlap";
import { registrationSeasonLabel } from "@/lib/registration-season";
import { WatchDates } from "@/components/follows";
import { ReportButton } from "@/components/report-button";
import { AdminCampBar } from "@/components/admin-camp-bar";
import { ListingPicture } from "@/components/listing-picture";
import { routes } from "@/lib/routes";
import { resolvePgConfig } from "@/lib/db-config";
import { truncateAtWord, joinMetaDescription } from "@/lib/seo/meta-description";
import { trustStatus } from "@/lib/trust";
import { RegistrationPill } from "@/components/registration-pill";
import { dateCheckStale } from "@/lib/family-confidence";
import { RegistrationPrep } from "@/components/registration-prep";
import { prepViewer, registrationPrepFor } from "@/lib/registration-prep-repository";
import { CareQuotePanel } from "@/components/care-quote";
import { careRulesFor } from "@/lib/care-quote-repository";
import { RegistrationTimeline } from "@/components/registration-timeline";
import { registrationTimelineFor } from "@/lib/registration-events-repository";
import { shownOpening } from "@/lib/registration-events";
import { AvailabilityOverview, SessionAvailability } from "@/components/session-availability";
import { sessionAvailabilityFor } from "@/lib/session-availability-repository";
import { lazyViewer } from "@/lib/lazy-viewer";
import { familyStaffing } from "@/lib/staffing";
import { CampStaff } from "@/components/camp-staff";
import { ParentFeedback } from "@/components/parent-feedback";

export const dynamic = "force-dynamic";

// The session list shows every day the provider runs, including ones its
// calendar is not offering. Everything else on the page plans around the rest.
const loadEverySession = cache((slug: string) => getCampBySlug(slug, true));
const loadCamp = async (slug: string) => {
  const camp = await loadEverySession(slug);
  return camp && { ...camp, schedules: camp.schedules.filter((s) => s.booking?.bookable !== false) };
};
const BASE_URL = directory.origin;

export async function generateMetadata(
  props: {
    params: Promise<{ community: string; slug: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  const camp = await loadCamp(params.slug);
  if (!camp || camp.communitySlug !== params.community) return {};

  const minPrice = lowestRate(camp.pricing);
  const ageRange = camp.ageGroups.length ? getAgeRangeSummary(camp.ageGroups) : null;

  const count = seasonSessions(camp).length;
  const title = count && !camp.name.includes(String(SUMMER_YEAR)) ? `${camp.name} ${SUMMER_YEAR}` : camp.name;
  const description = joinMetaDescription([
    count > 0 && `${count} ${count === 1 ? "session" : "sessions"} in ${SUMMER_YEAR}.`,
    camp.description ? truncateAtWord(camp.description, 120) : null,
    ageRange && `${ageRange}.`,
    minPrice && `Starting at ${formatCurrency(minPrice.amount)}${priceUnit[minPrice.unit]}.`,
    venueLabel(camp) && `Location: ${venueLabel(camp)}.`,
  ]);

  const canonicalUrl = routes.campDetail(params.community, camp.slug);

  return publicMetadata(canonicalUrl, `${title} — ${camp.displayName} Kids Camp`,
    truncateAtWord(description || `Find program details for ${camp.name} and check the provider’s current schedule.`, 160));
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
  const camp = await loadCamp(params.slug);

  if (!camp || camp.communitySlug !== params.community) notFound();
  if (camp.slug !== params.slug) redirect(`/c/${camp.communitySlug}/camps/${camp.slug}`);
  const everySession = (await loadEverySession(params.slug))?.schedules ?? camp.schedules;
  const trust = trustStatus(camp);
  // Pilot reads (registration prep, care quotes, registration dates, observed
  // session status) read nothing while their switches are off, and share one
  // viewer lookup for this request, made only if one of them needs it.
  const viewer = lazyViewer(() => prepViewer());
  const [siblings, prepByCamp, careByCamp, datesByCamp, availability] = await Promise.all([
    getProviderListings(camp),
    registrationPrepFor([camp.id], viewer),
    careRulesFor([camp.id], viewer),
    registrationTimelineFor([camp], viewer),
    sessionAvailabilityFor(camp, everySession.map(s => s.id), viewer),
  ]);
  const prep = prepByCamp[camp.id];
  const care = careByCamp[camp.id];
  const registrationDates = datesByCamp[camp.id];
  // With a timeline, every other opening mention follows it (the listing's own fields otherwise).
  const opening = shownOpening(camp, registrationDates);
  const enrollUrl = safeExternalHref(camp.applicationUrl) ?? safeExternalHref(camp.websiteUrl) ?? null;
  // Include the sessions the calendar is not offering: their dates were read too.
  const checks = await publicDateChecks([{ ...camp, schedules: everySession }]);
  const dateChecks = checkedDays(camp, checks);
  const overlaps = overlappingSeries(everySession);
  // A session's own rates go on its row. One rate for the whole camp goes on
  // every row; several are listed once under the sessions, as are extras.
  const sharedRates = camp.pricing.filter(p => !p.scheduleId);
  const linkedRates = camp.pricing.some(p => p.scheduleId && everySession.some(s => s.id === p.scheduleId));
  const ratesFor = (id: string) => {
    // Full price first, then member and other discounts, as providers list them.
    const own = camp.pricing.filter(p => p.scheduleId === id).sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
    return own.length || linkedRates || sharedRates.length !== 1 ? own : sharedRates;
  };
  const someChecked = Object.keys(dateChecks).length > 0;

  const season = camp.schedules.filter(s => s.startDate.startsWith(SUMMER_YEAR+'-'))
    .sort((a,b) => a.startDate.localeCompare(b.startDate));
  const pendingDates = season.length === 0;
  const today = denverDate();
  // A school-break listing can have bookable days before the season year starts.
  const nextSession = [...camp.schedules].sort((a,b) => a.startDate.localeCompare(b.startDate)).find(s => s.startDate >= today)
    ?? season.find(s => s.startDate >= today);
  const effectiveStatus = camp.registrationStatus;
  const listedOpening = !registrationDates && camp.registrationOpenDate && camp.registrationOpenDate >= today && effectiveStatus !== "OPEN"
    ? formatRegistrationDate(camp.registrationOpenDate, camp.registrationOpenTime, { month: "long", day: "numeric", year: "numeric" }, listingZone(camp))
    : null;
  const website = safeExternalHref(camp.websiteUrl);
  const registrationLink = effectiveStatus === "OPEN" ? safeExternalHref(camp.applicationUrl) ?? website : website;
  const campCategory = primaryCategory(camp);
  const campTypeVal = primaryCampType(camp);
  const summary = scheduleSummary(camp.schedules);

  const weekAvailability = SUMMER_WEEKS.map((week) => ({
    ...week,
    available: scheduledInWeek(camp, week),
  }));

  const canonicalUrl = `${BASE_URL}/c/${params.community}/camps/${camp.slug}`;

  // Dates belong to sessions. Rates and registration status belong to the
  // listing and cannot tell search engines what one session costs or if it has seats.
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": camp.schedules.map(session => {
      const url = `${canonicalUrl}#session-${encodeURIComponent(session.id)}`;
      const label = session.label.trim();
      return {
        "@type": "Event",
        "@id": url,
        url,
        name: [camp.name, label !== camp.name && label, sessionHours(session)].filter(Boolean).join(" · "),
        startDate: session.startDate,
        endDate: session.endDate || session.startDate,
        ...(camp.address && {
          location: {
            "@type": "Place",
            address: {
              "@type": "PostalAddress",
              streetAddress: mappableAddress(camp.address) || undefined,
              addressLocality: venueCity(camp) || undefined,
              addressRegion: camp.state || stateFor(camp.communitySlug),
              addressCountry: "US",
            },
          },
        }),
        ...(camp.organizationName && {
          organizer: { "@type": "Organization", name: camp.organizationName },
        }),
        eventStatus: "https://schema.org/EventScheduled",
      };
    }),
  };

  return (
    <div className="mx-auto max-w-4xl xl:max-w-6xl px-4 sm:px-6 py-8 sm:py-12">
      {camp.schedules.length > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
        />
      )}
      <AdminCampBar campId={camp.id} campName={camp.name} />
      {/* Breadcrumb */}
      <BackToResults area={params.community} />
      <ListingPicture campId={camp.id} variant="hero" className="-mx-4 mb-6 sm:mx-0" />
      {/* Header: what the camp is, who runs it, where, and how to sign up. */}
      <header className="mb-6 animate-fade-up">
        <p className="text-sm font-semibold mb-1 text-pine-700 dark:text-pine-200" title={CAMP_TYPE_DESCRIPTIONS[campTypeVal]}>
          {CATEGORY_LABELS[campCategory]} · {CAMP_TYPE_LABELS[campTypeVal]}
        </p>
        <div className="flex items-start gap-3">
          <ProviderIcon src={camp.providerIcon} size={48} />
          <div className="min-w-0">
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-bark-700 dark:text-cream-100 tracking-tight">
              <ListingName camp={camp} />
            </h1>
            <ProviderName camp={camp} />
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 text-sm text-bark-500 dark:text-cream-300">
          {(camp.address || venueLabel(camp)) && (
            <span className="inline-flex min-h-11 items-start gap-1.5 py-2.5 sm:min-h-8 sm:py-1.5">
              <MapPin className="mt-0.5 w-4 h-4 shrink-0 text-pine-500" aria-hidden />
              <span className="min-w-0">
                {camp.address || venueLabel(camp)}
                {camp.address && !mappableAddress(camp.address) && venueLabel(camp) && ' · ' + venueLabel(camp)}
                {camp.address && venueCity(camp) && /\d/.test(camp.address) && <>{" · "}<a className="whitespace-nowrap underline" target="_blank" rel="noreferrer"
                  href={'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' +
                    encodeURIComponent([camp.address,venueCity(camp),camp.state || stateFor(camp.communitySlug)].join(', '))}>Check drive time ↗</a></>}
              </span>
            </span>
          )}
          {summary.hours && (
            <span className="inline-flex min-h-11 items-center gap-1.5 sm:min-h-8">
              <Clock className="w-4 h-4 shrink-0 text-pine-500" aria-hidden />
              {summary.hours}
            </span>
          )}
          {website && (
            <a
              data-metric="provider_visit" href={website}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 text-pine-700 hover:underline dark:text-pine-200 sm:min-h-8"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden />
              Provider website
            </a>
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-2 items-center">
          <RegistrationPill camp={{ ...camp, ...opening }} />
          <TrustPill camp={{...camp, dateChecks}} dates={camp.schedules} />
          {camp.pageDownSince && (
            <PillTip pill={
              <span data-site-down className="badge badge-contrast max-w-full whitespace-normal bg-amber-50 text-amber-800">
                Camp website not loading
              </span>
            }>
              <p className="font-semibold text-bark-700 dark:text-cream-100">The camp’s website isn’t loading</p>
              <p className="mt-1">
                CampFit couldn’t open it on its last checks, starting {formatCampDate(denverDate(new Date(camp.pageDownSince)), { month: "short", day: "numeric" })}.
                The details here are what CampFit last confirmed, but they may have changed.
                {camp.contactPhone ? <> Call the camp at <a href={`tel:${camp.contactPhone.replace(/[^\d+]/g, "")}`} className="font-semibold underline">{camp.contactPhone}</a> to confirm.</> : " Contact the camp to confirm."}
              </p>
            </PillTip>
          )}
        </div>
        <WatchDates updates={!pendingDates} sessionCount={season.length}
          nextDates={nextSession && sessionDateRange(nextSession.startDate, nextSession.endDate)} area={camp.communitySlug} campId={camp.id} slug={camp.slug} year={SUMMER_YEAR}/>
        {/* Pilot panels sit above Sessions: a shortcut keeps the sessions one tap away. Absent with every pilot off. */}
        {everySession.length > 0 && (registrationDates || prep || care || availability) && (
          <a href="#session-heading" className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-pine-700 underline-offset-2 hover:underline dark:text-pine-200">
            <span aria-hidden>↓</span>{availability ? "Jump to sessions and availability" : "Jump to sessions"}
          </a>
        )}
        {/* On a phone the sidebar comes last, so its sign-up link is here instead. */}
        {registrationLink && (
          <a
            data-metric="provider_visit" href={registrationLink}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-primary mt-3 w-full text-base py-3.5 lg:hidden"
          >
            {effectiveStatus === "OPEN" ? "Register at Camp Website" : "Visit Camp Website"}
            <ExternalLink className="w-4 h-4" aria-hidden />
          </a>
        )}
        <div className="mt-3 grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:flex-wrap [&>button]:min-h-11 [&>button]:rounded-2xl max-sm:[&>button]:px-2">
          <SaveButton campId={camp.id} size="lg" showLabel />
          <CompareButton slug={camp.slug} className="justify-center text-sm" />
          <InviteParents shortOnPhone camps={[{ name: camp.name, slug: camp.slug }]} />
        </div>
      </header>
      {/* Main content grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column — main content */}
        <div className="lg:col-span-2 space-y-6">
          {registrationDates && <RegistrationTimeline events={registrationDates} campName={camp.name} />}
          {prep && <RegistrationPrep prep={prep} campName={camp.name} opening={listedOpening} />}
          {care && camp.schedules.length > 0 && <CareQuotePanel campId={camp.id} sessions={camp.schedules} pricing={camp.pricing} listing={care} today={today} />}
          {everySession.length > 0 && (
            <section className="glass-panel p-6" aria-labelledby="session-heading">
              <h2 id="session-heading" className="scroll-mt-28 font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-2">
                Sessions
              </h2>
              {availability && <AvailabilityOverview views={everySession.map(s => availability.views[s.id] ?? null)} />}
              {/* What was verified is on the header's Verified pill; say here only what a family must still check. */}
              {(!trust.verified || everySession.some(s => s.booking)) && (
                <p className="mb-2 text-sm text-bark-500 dark:text-cream-300">
                  {!trust.verified && "Check with the provider for available spots in each session."}
                  {everySession.some(s => s.booking) && " “Bookable” means the provider’s calendar offered the session when CampFit last read it. It can fill at any time."}
                </p>
              )}
              {sessionGroups(everySession, camp.name).map((group) => (
                <div key={group.program ?? ""}>
                  {group.program && (
                    <h3 className="mt-4 border-b border-pine-200/70 pb-1.5 text-xs font-bold uppercase tracking-wide text-pine-700 dark:border-pine-700/60 dark:text-pine-200">
                      {group.program}
                    </h3>
                  )}
                  <ul className="divide-y divide-pine-200/50 dark:divide-pine-700/50">
                    {group.sessions.map(({ session, label: shortLabel }) => {
                      const { startDate, endDate, earlyDropOff, latePickup } = session;
                      const offered = session.booking?.bookable !== false;
                      const dates = endDate && endDate !== startDate
                        ? `${formatCampDate(startDate, { month: "short", day: "numeric", ...(startDate.slice(0, 4) !== endDate.slice(0, 4) && { year: "numeric" }) })} – ${formatCampDate(endDate)}`
                        : formatCampDate(startDate);
                      const observed = checks.get(session.id);
                      const hours = sessionHours(session);
                      const label = session.label.trim() || camp.name;
                      const length = sessionLength(startDate, endDate, campTypeVal === "SLEEPAWAY");
                      const ages = sessionAgesLabel(session);
                      const rates = ratesFor(session.id);
                      return (
                        <li key={session.id} id={`session-${session.id}`} className="scroll-mt-24 target:bg-pine-100 dark:target:bg-pine-900 py-3 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-sm">
                          <div className="min-w-0 break-words">
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="font-semibold text-bark-700 dark:text-cream-100">{shortLabel.trim() || camp.name}</span>
                              {ages && <span className="inline-flex rounded-full bg-pine-50 px-2 py-0.5 text-xs font-semibold text-pine-700 dark:bg-pine-900/40 dark:text-pine-200">{ages}</span>}
                            </p>
                            <p className="text-bark-500 dark:text-cream-300">
                              {[dates, length, hours].filter(Boolean).map((part, i) => (
                                <span key={i}>{i > 0 && " · "}<span className="whitespace-nowrap">{part}</span></span>
                              ))}
                            </p>
                            {availability?.views[session.id] && (
                              <SessionAvailability sessionId={session.id} sessionLabel={`${label}, ${dates}`}
                                view={availability.views[session.id]} now={availability.now} officialUrl={enrollUrl}
                                preview={availability.preview}
                                alerts={availability.alerts && { signedIn: availability.alerts.signedIn, watch: availability.alerts.watches[session.id] ?? null }} />
                            )}
                            {offered && (
                              <div className="mt-1 flex">
                                <a
                                  data-metric="calendar_export" href={`${routes.campCalendarApi(camp.slug)}?session=${encodeURIComponent(session.id)}`}
                                  download
                                  aria-label={`Add ${label}, ${dates}${hours && `, ${hours}`} to calendar`}
                                  className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-pine-700 underline-offset-2 hover:underline dark:text-pine-200 sm:min-h-8"
                                  title="Downloads a calendar file (.ics) for this session"
                                >
                                  <CalendarPlus className="h-4 w-4" aria-hidden />
                                  Add to calendar <span className="font-normal text-bark-400 dark:text-cream-400">.ics</span>
                                </a>
                              </div>
                            )}
                            {session.booking && (
                              <p className={session.booking.bookable
                                ? "font-semibold text-pine-700 dark:text-pine-200"
                                : "font-semibold text-bark-500 dark:text-cream-300"}>
                                {session.booking.bookable ? "Bookable" : "Not bookable"} on the provider’s calendar as of{" "}
                                <time dateTime={session.booking.observed}>{formatCampDate(session.booking.observed)}</time>
                              </p>
                            )}
                            {observed ? (
                              <p className="mt-1 text-xs text-bark-500 dark:text-cream-300">
                                Dates checked automatically on <time dateTime={observed}>{formatCampDate(observed)}</time>
                                {dateCheckStale([observed]) && <span className="font-semibold text-amber-800 dark:text-amber-200"> · over a month ago</span>}
                                {" · "}<Link href="/bot#date-checks" className="underline">What this covers</Link>
                              </p>
                            ) : someChecked && !trust.verified && (
                              <p className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-200">Dates not checked yet</p>
                            )}
                            {overlaps.has(session.id) && (
                              <p className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-200">
                                These dates overlap {overlaps.get(session.id)} on the provider’s site. One of them may be a mistake there. Confirm with the provider.
                              </p>
                            )}
                            {earlyDropOff && <p>Early drop-off at {earlyDropOff}</p>}
                            {latePickup && <p>Late pickup until {latePickup}</p>}
                          </div>
                          <div className="flex flex-wrap items-start gap-x-5 gap-y-2 sm:flex-nowrap sm:justify-end sm:text-right">
                            {rates.map(p => (
                              <p key={p.id} className="leading-tight">
                                <span className="font-display text-base font-bold text-bark-700 dark:text-cream-100">{formatCurrency(p.amount)}</span>
                                <span className="text-xs text-bark-400 dark:text-cream-400">{priceUnit[p.unit]}</span>
                                {[p.scheduleId ? sessionRateLabel(session, p.label) : null, p.ageQualifier, p.discountNotes].filter(Boolean).map((text, i) => (
                                  <span key={i} className="block max-w-44 text-xs text-bark-500 dark:text-cream-300">{text}</span>
                                ))}
                              </p>
                            ))}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
              {sharedRates.length > 1 || (sharedRates.length === 1 && linkedRates) ? (
                <div className="mt-3 border-t border-pine-200/50 pt-3 dark:border-pine-700/50">
                  <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-bark-700 dark:text-cream-100">
                    <DollarSign className="h-4 w-4 text-pine-400" aria-hidden />
                    {linkedRates ? "Other prices" : "Prices"}
                  </h3>
                  <PriceList rates={sharedRates} />
                </div>
              ) : null}
              <PaymentTerms terms={camp.paymentTerms} />
            </section>
          )}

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
          {campTypeVal === "SUMMER_DAY" && weekAvailability.some(week => week.available) && (
            <section className="glass-panel p-6 animate-fade-up stagger-2">
              <h2 className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-4 flex items-center gap-2">
                <Calendar className="w-5 h-5 text-pine-400" />
                Summer {SUMMER_YEAR} schedule
              </h2>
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
                    <span className="text-[10px] leading-tight text-center text-balance">
                      {week.label.split(" ")[0]}
                      <br />
                      {week.label.split(" ").slice(1).join(" ").replace("-", "–")}
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-xs text-bark-300 dark:text-cream-400 mt-3">
                {weekAvailability.filter(week => week.available).length} of {SUMMER_WEEKS.length} weeks scheduled
              </p>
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
                      {formatAgeBand(ag)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {siblings && <ProviderListings camp={camp} provider={siblings.provider} listings={siblings.listings} />}
        </div>

        {/* Right column — sidebar */}
        <div className="space-y-6 lg:sticky lg:top-24 lg:self-start">
          {/* CTA */}
          {registrationLink && (
            <a
              data-metric="provider_visit" href={registrationLink}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary hidden w-full text-base py-4 lg:flex"
            >
              {effectiveStatus === "OPEN" ? "Register at Camp Website" : "Visit Camp Website"}
              <ExternalLink className="w-4 h-4" />
            </a>
          )}

          {/* Calendar export */}
          {camp.schedules.length > 0 && (
            <a
              data-metric="calendar_export" href={routes.campCalendarApi(camp.slug)}
              download
              className="btn-secondary w-full text-sm py-3 flex items-center justify-center gap-2"
            >
              <CalendarPlus className="w-4 h-4" />
              {camp.schedules.length > 1 ? "Download all sessions (.ics)" : "Add to Calendar (.ics)"}
            </a>
          )}

          {/* Pricing, when there are no sessions to put it on */}
          {everySession.length === 0 && (sharedRates.length > 0 || camp.paymentTerms) && (
            <section className="glass-panel p-6 animate-fade-up stagger-1">
              <h2 className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-4 flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-pine-400" />
                Pricing
              </h2>
              <PriceList rates={sharedRates} />
              <PaymentTerms terms={camp.paymentTerms} />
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
              {summary.hours && (
                <DetailRow
                  icon={<Clock className="w-4 h-4 text-pine-400" />}
                  label="Hours"
                  value={summary.hours}
                />
              )}
              <DetailRow
                icon={<UtensilsCrossed className="w-4 h-4 text-pine-400" />}
                label="Lunch"
                value={lunchSummary(camp)}
              />
              {summary.earlyDropOff && (
                <DetailRow
                  icon={<Sunrise className="w-4 h-4 text-amber-400" />}
                  label="Early Drop-off"
                  value={summary.earlyDropOff}
                />
              )}
              {summary.latePickup && (
                <DetailRow
                  icon={<Sunset className="w-4 h-4 text-terracotta-400" />}
                  label="Late Pickup"
                  value={`Until ${summary.latePickup}`}
                />
              )}
              {!registrationDates && camp.registrationOpenDate && (
                <DetailRow
                  icon={<Calendar className="w-4 h-4 text-pine-400" />}
                  label={camp.registrationSeason
                    ? registrationSeasonLabel(camp.registrationSeason, camp) + " registration opens"
                    : "Registration Opens"}
                  value={formatRegistrationDate(camp.registrationOpenDate, camp.registrationOpenTime, { month: "long", day: "numeric", year: "numeric" }, listingZone(camp))}
                />
              )}
            </div>
          </section>

          {/* Only the family view: program lines and staffing, never a person's name. */}
          <CampStaff staffing={familyStaffing(camp)} />

          {/* Families see a summary once five accounts have answered. */}
          <ParentFeedback slug={camp.slug} area={camp.communitySlug} />

          {website && <Link prefetch={false} className="text-sm block text-center underline py-2" href={'/provider/'+encodeURIComponent(camp.id)}>Manage this listing</Link>}
          {/* Report */}
          <div className="flex justify-center pt-2">
            <ReportButton campId={camp.id} campName={camp.name} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** The deposit and when the balance is due, as the provider states them. */
function PaymentTerms({ terms }: { terms?: string | null }) {
  if (!terms?.trim()) return null;
  return (
    <p className="mt-3 flex items-start gap-2 border-t border-pine-200/50 pt-3 text-sm text-bark-500 dark:border-pine-700/50 dark:text-cream-300">
      <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-pine-400" aria-hidden />
      <span><span className="font-semibold text-bark-700 dark:text-cream-100">Payment: </span>{terms.trim()}</span>
    </p>
  );
}

function PriceList({ rates }: { rates: Camp["pricing"] }) {
  return (
    <div className="space-y-3">
      {rates.map((p) => (
        <div key={p.id} className="flex items-start justify-between p-3 rounded-xl bg-cream-200/40 dark:bg-bark-600/40">
          <div className="min-w-0">
            <span className="text-sm font-medium text-bark-500 dark:text-cream-300">{p.label}</span>
            {p.ageQualifier && <p className="text-xs text-bark-300 dark:text-cream-400">{p.ageQualifier}</p>}
            {p.discountNotes && <p className="text-xs text-pine-600 dark:text-pine-300">{p.discountNotes}</p>}
          </div>
          <div className="text-right shrink-0 ml-3">
            <span className="font-display font-bold text-bark-700 dark:text-cream-100">{formatCurrency(p.amount)}</span>
            <span className="text-xs text-bark-300 dark:text-cream-400 block">{priceUnit[p.unit]}</span>
          </div>
        </div>
      ))}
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
