"use client";

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Crown, CreditCard, FlaskConical, Heart, Loader2, Sparkles } from 'lucide-react';
import { useLang } from '@/lib/i18n/lang-context';
import type { Lang } from '@/lib/i18n/translations';
import { isRecoverableStatus } from '@/lib/billing-access';
import { premiumCopy } from './copy';
import { formatMoment, formatUtcDay, isPreviewMember, openPortal, promotedPreview, track, type PlanStatus } from './billing';
import { PreviewChip } from './preview';

/** A failed payment the member can fix by updating their card (past_due still has Premium). */
export function isPastDue(status: PlanStatus | null) {
  return !!status && status.canManage && isRecoverableStatus(status.status) && status.status !== 'paused';
}

/** A subscription without Premium right now that billing can bring back (lib/billing-access.ts). */
export function isRecoverable(status: PlanStatus | null) {
  return !!status && !status.premium && status.canManage && isRecoverableStatus(status.status);
}

/** Private dev only: billing runs on Stripe test mode, so say so where money would change hands. */
export function TestModeNotice() {
  const copy = premiumCopy(useLang().lang);
  return (
    <p role="note" className="flex items-start gap-2 rounded-xl border-2 border-dashed border-amber-400 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:border-amber-500 dark:bg-amber-950/60 dark:text-amber-100">
      <FlaskConical className="mt-0.5 w-4 h-4 shrink-0" aria-hidden />{copy.testMode}
    </p>
  );
}

/** Opens the Stripe billing portal; the label says what the parent will do there. */
export function PortalButton({ label, primary, testMode }: { label: string; primary?: boolean; testMode?: boolean }) {
  const copy = premiumCopy(useLang().lang);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" disabled={busy} aria-busy={busy} className={(primary ? 'btn-primary' : 'btn-secondary') + ' text-sm gap-1.5 disabled:opacity-60'}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          setError('');
          const result = await openPortal();
          if (result.ok) { track('portal_open'); return; }
          if (result.reason === 'busy') { setBusy(false); return; }
          track('portal_error');
          setBusy(false);
          if (result.reason === 'signin') router.push('/auth/login?next=' + encodeURIComponent(window.location.pathname));
          else setError(copy.portalError);
        }}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <CreditCard className="w-4 h-4" aria-hidden />}
        {label}
      </button>
      {error && <span role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</span>}
      {testMode && <TestModeNotice />}
    </span>
  );
}

/**
 * The date on a membership line. A subscription shows the UTC calendar day,
 * as Stripe's billing portal does, with the exact local moment as a tooltip
 * and screen-reader text. A season pass shows its exact local cutoff.
 */
function MembershipDate({ status, lang, timeZone }: { status: PlanStatus; lang: Lang; timeZone?: string }) {
  const copy = premiumCopy(lang);
  const iso = status.endsAt;
  const local = formatMoment(iso, lang, timeZone);
  if (!iso || !local) return null;
  const subscription = status.source === 'subscription';
  const label = status.source === 'preview' ? copy.previewFreeUntil : !subscription ? copy.ends : status.cancelAtPeriodEnd ? copy.subscriptionEnds : copy.renews;
  const utc = subscription ? formatUtcDay(iso, lang) : null;
  const localHint = utc ? copy.yourTime(local) : undefined;
  return (
    <span className="text-sm text-bark-400 dark:text-cream-400">
      {label} <time dateTime={iso} title={localHint}>{utc ? copy.utcDay(utc) : local}</time>
      {localHint && <span className="sr-only"> ({localHint})</span>}
    </span>
  );
}

/**
 * One line for the member's plan: complimentary, paid (renews or ends),
 * season pass, a failed payment, or Free with saves used.
 */
export function MembershipSummary({ status, used, freeSaveLimit, isPremium, from = 'saved', timeZone }: {
  status: PlanStatus | null; used?: number; freeSaveLimit: number; isPremium: boolean; from?: 'saved' | 'page';
  /** For tests; the parent's browser zone otherwise. */
  timeZone?: string;
}) {
  const { lang } = useLang();
  const copy = premiumCopy(lang);
  const premium = status ? status.premium : isPremium;

  if (isPastDue(status) || isRecoverable(status)) {
    const card = isPastDue(status);
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100">
        <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden />
        <p className="text-sm font-semibold flex-1 min-w-[12rem]">{card ? copy.pastDue : copy.recoverable}</p>
        <PortalButton primary label={card ? copy.updatePayment : copy.manageBilling} testMode={status?.testMode} />
      </div>
    );
  }

  if (premium && isPreviewMember(status)) {
    // The free preview: its own badge and end, and nothing to bill or manage.
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="badge bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100 gap-1">
          <Sparkles className="w-3.5 h-3.5" aria-hidden />{copy.previewBadge}
        </span>
        {used !== undefined && <span className="text-sm text-bark-400 dark:text-cream-400">{copy.usageUnlimited(used)}</span>}
        <MembershipDate status={status!} lang={lang} timeZone={timeZone} />
        <span className="inline-flex items-center gap-1 text-sm text-bark-400 dark:text-cream-400"><Heart className="w-3.5 h-3.5" aria-hidden />{copy.previewKeep}</span>
      </div>
    );
  }

  if (premium) {
    const complimentary = status?.source === 'complimentary';
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="badge bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100 gap-1">
          <Crown className="w-3.5 h-3.5" aria-hidden />
          {complimentary ? copy.complimentary : copy.premiumActive}
        </span>
        {used !== undefined && <span className="text-sm text-bark-400 dark:text-cream-400">{copy.usageUnlimited(used)}</span>}
        {!complimentary && status && <MembershipDate status={status} lang={lang} timeZone={timeZone} />}
        {status?.canManage && !complimentary && <PortalButton label={copy.manageBilling} testMode={status.testMode} />}
      </div>
    );
  }

  const full = used !== undefined && used >= freeSaveLimit;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {used !== undefined && (
        <div className="flex items-center gap-2 min-w-[10rem]">
          <span className="text-sm text-bark-500 dark:text-cream-300 whitespace-nowrap">{copy.usage(used, freeSaveLimit)}</span>
          <span aria-hidden className="h-2 w-24 rounded-full bg-cream-300/60 dark:bg-bark-600 overflow-hidden">
            <span className={'block h-full rounded-full ' + (full ? 'bg-terracotta-400' : 'bg-pine-500')}
              style={{ width: `${Math.min(used / Math.max(freeSaveLimit, 1), 1) * 100}%` }} />
          </span>
        </div>
      )}
      {/* After the preview: saves made during it stay, above the free limit. */}
      {used !== undefined && used > freeSaveLimit && status?.previewPhase === 'off' && (
        <p role="note" className="basis-full text-sm text-bark-500 dark:text-cream-300">{copy.previewEnded}</p>
      )}
      {from === 'saved' && promotedPreview(status) && <PreviewChip status={status} surface="saved" />}
      {from === 'saved' && !promotedPreview(status) && (
        <Link href="/premium?from=saved" prefetch={false} onClick={() => track('premium_from_saved')}
          className="inline-flex items-center gap-1 text-sm font-semibold underline underline-offset-4 py-2">
          <Crown className="w-4 h-4 text-amber-500" aria-hidden />
          {status?.canCheckout && status.offers.length > 0 ? copy.seePlans : copy.link}
        </Link>
      )}
    </div>
  );
}
