"use client";

import { WatchDates } from './follows';
import { SUMMER_YEAR } from '@/lib/types';
import { InviteRewards } from "@/components/invite-rewards";
import { useEffect, useState } from "react";
import { isPaidPremium, usePlanStatus } from "@/components/premium/billing";
import { MembershipSummary } from "@/components/premium/membership";
import { CheckoutReturn } from "@/components/premium/checkout-return";
import Link from "next/link";
import { SavedWeeks } from "./saved-weeks";
import type { CareQuoteListing } from "@/lib/care-quote";
import { useSaves } from "@/lib/saves-context";
import { countdown } from "@/lib/opening";
import { formatRegistrationDate, listingZone } from "@/lib/date-format";
import {
  Heart, Mail, MessagesSquare,
  Trash2, ExternalLink, MapPin, Calendar, CalendarArrowDown,
} from "lucide-react";
import {
  CATEGORY_LABELS, CATEGORY_COLORS, STATUS_CONFIG, SavedCamp, primaryCategory,
} from "@/lib/types";
import { cn, priceUnit, formatCurrency, lowestRate } from "@/lib/utils";
import { routes } from "@/lib/routes";
import type { PrepChecklist } from "@/lib/registration-prep";
import { SavedRegistrationPrep } from "./registration-prep";
import type { TimelineEvent } from "@/lib/registration-events";
import { SavedRegistrationDates } from "./registration-timeline";

interface DashboardClientProps {
  initialSaves: SavedCamp[];
  feedbackCampIds?: string[];
  /** Show the link to the household planner (CAMPFIT_HOUSEHOLD_PLANNER). */
  household?: boolean;
  /** Registration prep checklists by camp ID. Empty while the switch is off. */
  prep?: Record<string, PrepChecklist>;
  /** Registration dates by camp ID. Empty while the switch is off. */
  registrationDates?: Record<string, TimelineEvent[]>;
  /** Care quote rules by camp ID (lib/care-quote-repository.ts). Empty while the switch is off. */
  care?: Record<string, CareQuoteListing>;
  watched?: string[];
  following?: React.ReactNode;
  userEmail: string;
  isPremium: boolean;
  freeSaveLimit: number;
  /** Set when Stripe Checkout returns to Saved (?upgraded=true or ?checkout=cancelled). */
  checkout?: 'upgraded' | 'cancelled';
}

export function DashboardClient({ initialSaves, feedbackCampIds, household, prep, registrationDates, watched, following, userEmail, isPremium, freeSaveLimit, care, checkout }: DashboardClientProps) {
  const { setSaved, isSaving } = useSaves();
  const [savedCamps, setSavedCamps] = useState<SavedCamp[]>(initialSaves);
  // A refresh after Checkout (or a saved pending camp) brings a new list from the server.
  useEffect(() => setSavedCamps(initialSaves), [initialSaves]);
  const { status, setStatus } = usePlanStatus();
  // Paid or complimentary only: preview members keep earning invite saves for after the preview.
  const premium = status ? isPaidPremium(status) : isPremium;
  const [error, setError] = useState('');
  const [updating, setUpdating] = useState<string | null>(null);

  async function setEmail(campId: string, notifyEmail: boolean) {
    setUpdating(campId);
    setError('');
    try {
      const response = await fetch('/api/saves', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campId, notifyEmail }),
      });
      if (!response.ok || !(await response.json()).success) throw new Error();
      setSavedCamps(prev => prev.map(saved => saved.campId === campId ? { ...saved, notifyEmail } : saved));
    } catch {
      setError('Could not update email alerts. Try again.');
    } finally {
      setUpdating(null);
    }
  }

  const removeCamp = async (savedId: string, campId: string) => {
    if (await setSaved(campId, false)) {
      setSavedCamps((camps) => camps.filter((c) => c.id !== savedId));
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-8 sm:py-12">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 mb-8 animate-fade-up [overflow-wrap:anywhere]">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-2xl bg-terracotta-400 flex items-center justify-center">
              <Heart className="w-5 h-5 text-white" />
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-bark-700 tracking-tight">
              Saved Camps
            </h1>
          </div>
          <div className="ml-[52px] space-y-1">
            <MembershipSummary status={status} used={savedCamps.length} freeSaveLimit={freeSaveLimit} isPremium={isPremium} />
            <p className="text-xs text-bark-400">{userEmail}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {savedCamps.some(({camp})=>camp.registrationOpenDate && ['OPEN','UNKNOWN','COMING_SOON'].includes(camp.registrationStatus)) &&
            <a href="/api/calendar/export?scope=openings" download="campfit-registration.ics" className="btn-secondary text-sm">Registration reminders (.ics)</a>}
          {savedCamps.some(({ camp }) => camp.schedules.length > 0) && (
            <a
              href="/api/calendar/export"
              download="my-campfit-camps.ics"
              className="btn-secondary text-sm gap-1.5"
              title="Export current and upcoming sessions"
            >
              <CalendarArrowDown className="w-4 h-4" />
              Export all saved sessions (.ics)
            </a>
          )}
        </div>
      </div>

      <CheckoutReturn checkout={checkout} onStatus={setStatus} />
      {error && <p role="alert" className="mb-4 text-red-600">{error}</p>}
      {savedCamps.length > 0 && <nav aria-label="Saved sections" className="flex flex-wrap gap-x-5 mb-4 text-sm font-semibold">
        <a className="underline py-3" href="#saved-weeks">Summer plan</a>
        {household && <Link className="underline py-3" href="/dashboard/household" prefetch={false}>Plan for 2+ campers</Link>}
        <a className="underline py-3" href="#saved-list">Saved camps</a>
        <a className="underline py-3" href="#following">Following</a>
      </nav>}
      {savedCamps.length > 0 && (
        <p className="mb-4 text-sm text-bark-500 dark:text-cream-300">
          Registration emails may not arrive. Check opening dates on each camp’s website.
        </p>
      )}
      {registrationDates && <SavedRegistrationDates dates={registrationDates}
        camps={savedCamps.map(({ camp }) => ({ id: camp.id, name: camp.name, href: routes.campDetail(camp.communitySlug, camp.slug) }))} />}
      <SavedWeeks saves={savedCamps} care={care} />
      {/* Saved camps list */}
      <div id="saved-list" className="scroll-mt-24 space-y-4 mb-6">
        {savedCamps.length === 0 ? (
          <div className="text-center p-6 glass-panel">
            <Heart className="w-10 h-10 mx-auto mb-3 text-bark-300 opacity-40" />
            <h3 className="font-display font-bold text-bark-500 text-lg mb-2">
              No saved camps yet
            </h3>
            <p className="text-bark-300 mb-6 text-sm">
              Browse camps and tap the heart to save ones you&apos;re interested in
            </p>
            <Link href={routes.home()} className="btn-primary">
              Browse Camps
            </Link>
          </div>
        ) : (
          savedCamps.map((saved, i) => {
            const camp = saved.camp;
            const status = STATUS_CONFIG[camp.registrationStatus];
            const categoryColor = CATEGORY_COLORS[primaryCategory(camp)];
            const lowestPrice = lowestRate(camp.pricing);

            return (
              <div
                key={saved.id}
                className="glass-panel p-5 sm:p-6 animate-fade-up"
                style={{ animationDelay: `${Math.min(i, 4) * 35}ms` }}
              >
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      <span className={cn("badge badge-contrast", categoryColor)}>
                        {CATEGORY_LABELS[primaryCategory(camp)]}
                      </span>
                      <span className={cn("badge badge-contrast", status.color)}>
                        {status.label}
                      </span>
                    </div>
                    <Link
                      href={routes.campDetail(camp.communitySlug, camp.slug)}
                      className="font-display font-bold text-lg text-bark-700 hover:text-pine-600 transition-colors"
                    >
                      {camp.name}
                    </Link>
                  </div>
                  <button
                    disabled={isSaving(saved.campId) || updating !== null}
                    onClick={() => removeCamp(saved.id, saved.campId)}
                    className="p-2 rounded-xl hover:bg-red-50 dark:hover:bg-red-950 text-bark-300 hover:text-red-700 dark:hover:text-red-200 transition-colors shrink-0"
                    title="Remove from saved"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {feedbackCampIds?.includes(camp.id) && (
                  <Link href={routes.campDetail(camp.communitySlug, camp.slug) + '#parent-feedback'} prefetch={false}
                    className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-pine-700 hover:underline dark:text-pine-200">
                    <MessagesSquare size={16} aria-hidden /> Went here? Share feedback
                  </Link>
                )}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-bark-400 mb-4">
                  {camp.neighborhood && (
                    <span className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-pine-400" />
                      {camp.neighborhood}
                    </span>
                  )}
                  {lowestPrice !== null && (
                    <span className="font-semibold text-bark-500">
                      {formatCurrency(lowestPrice.amount)}
                      {priceUnit[lowestPrice.unit]}
                    </span>
                  )}
                  {camp.registrationOpenDate && (
                    <span className="flex items-center gap-1.5 text-amber-500">
                      <Calendar className="w-3.5 h-3.5" />
                      {countdown(camp.registrationOpenDate, undefined, listingZone(camp)) ? 'Opens '+countdown(camp.registrationOpenDate, undefined, listingZone(camp)) : 'Listed opening'} ·{" "}
                      {formatRegistrationDate(camp.registrationOpenDate, camp.registrationOpenTime, undefined, listingZone(camp))}
                    </span>
                  )}
                </div>
                {prep?.[camp.id] && (
                  <div className="-mt-1 mb-4">
                    <SavedRegistrationPrep prep={prep[camp.id]} campName={camp.name} />
                  </div>
                )}

                <div className="flex items-center justify-between pt-3 border-t border-cream-300/60">
                  <label className="inline-flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={saved.notifyEmail} disabled={updating !== null || isSaving(camp.id)}
                      onChange={event => setEmail(camp.id, event.target.checked)} />
                    <Mail className="w-4 h-4" /> Registration email alerts
                  </label>
                  <div>
                    {camp.websiteUrl && (
                      <a
                        href={camp.websiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-2 rounded-lg hover:bg-cream-200 dark:hover:bg-pine-800 text-bark-300 hover:text-pine-500 transition-colors"
                        title="Visit camp website"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
                {watched?.includes(camp.id)
                  ? <a href="#following" className="btn-secondary mt-3">Following updates · Manage</a>
                  : <WatchDates updates compact area={camp.communitySlug} campId={camp.id} slug={camp.slug} year={SUMMER_YEAR}/>}
              </div>
            );
          })
        )}
      </div>
      {following}
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <InviteRewards freeSaveLimit={freeSaveLimit} isPremium={premium}
          camps={savedCamps.map(({ camp }) => ({ name: camp.name, slug: camp.slug }))} />

        <section className="glass-panel p-4 flex flex-col items-start gap-4 justify-between">
          <div className="min-w-0">
            <h2 className="font-display font-bold text-lg">Plan a week together</h2>
            <p className="text-sm mt-1">Compare summer weeks and mark sessions privately with another family.</p>
          </div>
          <Link href="/plan" className="btn-secondary">Plan together</Link>
        </section>
      </div>
    </div>
  );
}
