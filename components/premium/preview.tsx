"use client";

/**
 * The free Premium preview: a small seasonal chip (home, Saved) and a panel on
 * /premium. The server decides the phase at request time (/api/stripe/status
 * `previewPhase`); nothing here reads the clock. No card, no checkout, and
 * paid or complimentary members never see it.
 */
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { CalendarRange, Heart, Infinity as Unlimited, LogIn, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { useLang } from '@/lib/i18n/lang-context';
import { premiumCopy } from './copy';
import { formatMoment, isPreviewMember, promotedPreview, track, usePlanStatus, type PlanStatus } from './billing';

/** Counts `preview_seen` once per tab, when the promotion is actually on screen. */
function useSeen<T extends Element>(shown: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    if (!shown || !element) return;
    if (typeof IntersectionObserver === 'undefined') { track('preview_seen', 'tab'); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { track('preview_seen', 'tab'); observer.disconnect(); }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown]);
  return ref;
}

/** One small chip: what the preview is, when, and a link to the details. Nothing when there is no preview to show. */
export function PreviewChip({ status, surface, className = '' }: { status: PlanStatus | null; surface: 'home' | 'saved'; className?: string }) {
  const copy = premiumCopy(useLang().lang);
  const phase = promotedPreview(status);
  const ref = useSeen<HTMLAnchorElement>(!!phase);
  if (!phase) return null;
  const label = isPreviewMember(status) ? copy.previewChipMember : phase === 'upcoming' ? copy.previewChipUpcoming : copy.previewChipActive;
  return (
    <Link ref={ref} href="/premium?from=preview" prefetch={false} onClick={() => track('preview_open', surface)}
      className={'inline-flex min-h-6 items-center gap-1 rounded-full bg-gradient-to-r from-amber-300 to-amber-200 px-2.5 py-0.5 text-xs font-bold text-bark-800 shadow-sm ring-1 ring-amber-400/60 hover:from-amber-200 hover:to-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 dark:from-amber-400 dark:to-amber-300 ' + className}>
      <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden />
      <span className="whitespace-nowrap">{label}</span>
    </Link>
  );
}

/** The home page's chip: reads the phase at runtime and stays out of the layout until there is one. */
export function HomePreview({ className }: { className?: string }) {
  const { status } = usePlanStatus();
  return <PreviewChip status={status} surface="home" className={className} />;
}

/**
 * /premium: what the preview gives, in icons. Members see when it ends and
 * where to use it; guests get a sign-in that brings them back here.
 */
export function PreviewPanel({ status, signedIn, household }: { status: PlanStatus | null; signedIn?: boolean; household?: boolean }) {
  const { lang } = useLang();
  const copy = premiumCopy(lang);
  const phase = promotedPreview(status);
  const ref = useSeen<HTMLElement>(!!phase);
  if (!phase) return null;
  const member = isPreviewMember(status);
  const until = member ? formatMoment(status!.endsAt, lang) : null;
  const title = member ? copy.previewTitleMember : phase === 'upcoming' ? copy.previewTitleUpcoming : copy.previewTitleActive;
  const points: Array<[typeof Sparkles, string]> = [
    [Unlimited, copy.previewUnlimited],
    ...(household ? [[CalendarRange, copy.previewHousehold] as [typeof Sparkles, string]] : []),
    [ShieldCheck, copy.previewNoCard],
    [Heart, copy.previewKeep],
  ];
  return (
    <section ref={ref} aria-labelledby="premium-preview" className="rounded-2xl border border-amber-300 bg-gradient-to-br from-amber-50 to-cream-100 p-4 sm:p-5 space-y-3 dark:border-amber-700 dark:from-amber-950/50 dark:to-bark-800">
      <h2 id="premium-preview" className="flex items-center gap-2 font-display text-lg font-bold text-bark-700 dark:text-cream-100">
        <Sparkles className="w-5 h-5 shrink-0 text-amber-500" aria-hidden />{title}
      </h2>
      {until && status?.endsAt && (
        <p className="text-sm text-bark-500 dark:text-cream-300">{copy.previewFreeUntil} <time dateTime={status.endsAt}>{until}</time></p>
      )}
      <ul className="flex flex-wrap gap-2">
        {points.map(([Icon, label]) => (
          <li key={label} className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1 text-sm font-semibold text-bark-700 ring-1 ring-amber-200 dark:bg-bark-700/70 dark:text-cream-100 dark:ring-amber-800">
            <Icon className="w-4 h-4 shrink-0 text-pine-600 dark:text-pine-300" aria-hidden />{label}
          </li>
        ))}
      </ul>
      {member ? (
        <div className="flex flex-wrap gap-2">
          {household && (
            <Link href="/dashboard/household" prefetch={false} onClick={() => track('preview_open', 'household')} className="btn-primary text-sm gap-1.5">
              <Users className="w-4 h-4" aria-hidden />{copy.openHousehold}
            </Link>
          )}
          <Link href="/dashboard" prefetch={false} className="btn-secondary text-sm gap-1.5">
            <Heart className="w-4 h-4" aria-hidden />{copy.openSaved}
          </Link>
        </div>
      ) : signedIn ? (
        <p className="text-sm font-semibold text-pine-800 dark:text-pine-200">{phase === 'upcoming' ? copy.previewReady : copy.previewAuto}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Link href={'/auth/login?next=' + encodeURIComponent('/premium?from=preview')} prefetch={false}
            onClick={() => track('preview_open', 'signin')} className="btn-primary text-sm gap-1.5">
            <LogIn className="w-4 h-4" aria-hidden />{copy.previewSignIn}
          </Link>
          <span className="text-sm text-bark-500 dark:text-cream-300">{copy.previewAuto}</span>
        </div>
      )}
    </section>
  );
}
