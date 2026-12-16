import Link from 'next/link';
import { CircleCheck, ListChecks, ShieldCheck, AlertTriangle } from 'lucide-react';
import { confirmSummary, familyConfidence, type CheckKey, type ConfidenceInput } from '@/lib/family-confidence';
import { isTrustDisplayEnabled } from '@/lib/trust';
import { cn } from '@/lib/utils';
import { TrustBadge } from './trust-badge';

/**
 * One compact line on a browse card naming what a family should still confirm
 * with the provider, e.g. "Check with provider: dates · price · open spots".
 */
export function ConfirmLine({
  camp, sessions, omit, className,
}: {
  camp: ConfidenceInput;
  sessions: ConfidenceInput['schedules'];
  /** Items already shown elsewhere on the card, such as a pending-dates panel. */
  omit?: CheckKey[];
  className?: string;
}) {
  if (!isTrustDisplayEnabled()) return null;
  const items = confirmSummary(familyConfidence(camp, { sessions }).confirm, omit);
  if (!items.length) return null;
  return (
    <p data-confirm className={cn('flex items-start gap-1.5 text-xs text-bark-500 dark:text-cream-300', className)}>
      <ListChecks aria-hidden className="mt-px h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
      <span className="min-w-0">
        <span className="font-semibold">Check with provider:</span> {items.join(' · ')}
      </span>
    </p>
  );
}

/**
 * Detail-page summary separating what CampFit actually checked (and who
 * checked it) from what a family still needs to confirm with the provider.
 */
export function ListingConfidence({ camp, className }: { camp: ConfidenceInput; className?: string }) {
  if (!isTrustDisplayEnabled()) return null;
  const { verified, checked, confirm } = familyConfidence(camp);
  return (
    <section
      aria-labelledby="listing-confidence-heading"
      data-listing-confidence={verified ? 'verified' : 'unverified'}
      className={cn('rounded-2xl border border-cream-300/70 bg-cream-50/70 p-4 text-sm dark:border-cream-300/30 dark:bg-bark-700/40', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="listing-confidence-heading" className="font-display text-base font-bold text-bark-700 dark:text-cream-100">
          How current is this listing?
        </h2>
        <TrustBadge camp={camp} className="badge-contrast" />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-bark-400 dark:text-cream-400">
            What CampFit checked
          </h3>
          <ul className="space-y-1.5">
            {checked.length ? checked.map((text) => (
              <li key={text} className="flex gap-2 text-bark-600 dark:text-cream-200">
                {verified
                  ? <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-pine-600 dark:text-pine-300" />
                  : <CircleCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" />}
                <span className="min-w-0">{text}</span>
              </li>
            )) : (
              <li className="flex gap-2 text-bark-600 dark:text-cream-200">
                <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                <span className="min-w-0">Staff haven’t verified these details yet. They come from public sources.</span>
              </li>
            )}
          </ul>
        </div>
        {confirm.length > 0 && (
          <div className="min-w-0">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-bark-400 dark:text-cream-400">
              Check with the provider
            </h3>
            <ul className="space-y-1.5">
              {confirm.map((item) => (
                <li key={item.key} data-confirm-item={item.key} className="flex gap-2 text-bark-600 dark:text-cream-200">
                  <ListChecks aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                  <span className="min-w-0">{item.text}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <Link href="/bot#date-checks" prefetch={false}
        className="mt-3 inline-flex min-h-11 items-center text-xs text-pine-700 underline dark:text-pine-200 sm:min-h-0">
        How CampFit checks listings
      </Link>
    </section>
  );
}

/** Compact legend for the calendar's verification markers. */
export function TrustLegend({ className }: { className?: string }) {
  if (!isTrustDisplayEnabled()) return null;
  return (
    <p className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-bark-500 dark:text-cream-300', className)}>
      <span className="inline-flex items-center gap-1">
        <ShieldCheck aria-hidden className="h-3 w-3 text-pine-500" />Staff verified
      </span>
      <span className="inline-flex items-center gap-1">
        <AlertTriangle aria-hidden className="h-3 w-3 text-amber-500" />Not verified yet
      </span>
      <span>Confirm dates and open spots with each provider.</span>
    </p>
  );
}
