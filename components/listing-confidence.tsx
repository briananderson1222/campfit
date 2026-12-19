import Link from 'next/link';
import { CircleCheck, ListChecks, ShieldCheck, AlertTriangle } from 'lucide-react';
import { confirmSummary, familyConfidence, type CheckKey, type ConfidenceInput } from '@/lib/family-confidence';
import { isTrustDisplayEnabled } from '@/lib/trust';
import { cn } from '@/lib/utils';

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
 * What CampFit actually checked (and who checked it), and what a family still
 * needs to confirm with the provider. Opens from the listing's trust pill.
 */
export function ConfidenceNote({ camp, sessions }: { camp: ConfidenceInput; sessions?: ConfidenceInput['schedules'] }) {
  const { verified, checked, confirm } = familyConfidence(camp, sessions ? { sessions } : {});
  return (
    <div data-listing-confidence={verified ? 'verified' : 'unverified'} className="space-y-2">
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-bark-400 dark:text-cream-400">What CampFit checked</p>
        <ul className="space-y-1">
          {checked.length ? checked.map((text) => (
            <li key={text} className="flex gap-2">
              {verified
                ? <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-pine-600 dark:text-pine-300" />
                : <CircleCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" />}
              <span className="min-w-0">{text}</span>
            </li>
          )) : (
            <li className="flex gap-2">
              <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
              <span className="min-w-0">Staff haven’t verified these details yet. They come from public sources.</span>
            </li>
          )}
        </ul>
      </div>
      {confirm.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-bark-400 dark:text-cream-400">Check with the provider</p>
          <ul className="space-y-1">
            {confirm.map((item) => (
              <li key={item.key} data-confirm-item={item.key} className="flex gap-2">
                <ListChecks aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                <span className="min-w-0">
                  {item.text}
                  {item.key === 'site-down' && camp.contactPhone && (
                    <> <a href={`tel:${camp.contactPhone.replace(/[^\d+]/g, '')}`} className="font-semibold text-pine-700 underline dark:text-pine-200">{camp.contactPhone}</a></>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Link href="/bot#date-checks" prefetch={false}
        className="inline-flex min-h-11 items-center text-xs text-pine-700 underline dark:text-pine-200 sm:min-h-0">
        How CampFit checks listings
      </Link>
    </div>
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
