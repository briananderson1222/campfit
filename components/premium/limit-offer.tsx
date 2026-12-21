"use client";

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Crown, Sparkles, Trash2, UserPlus, X } from 'lucide-react';
import { useLang } from '@/lib/i18n/lang-context';
import { FREE_MAX_SAVES, premiumCopy } from './copy';
import { currentAccount, fetchPlanStatus, promotedPreview, rememberPendingSave, track } from './billing';

/**
 * Shown when a save is blocked by the Free limit. Remembers the camp for this
 * account so it can be saved after Premium is confirmed, and always offers
 * the free ways to make room. Links to paid plans only when Checkout is ready.
 */
export function SaveLimitOffer({ campId, limit, onClose }: { campId: string; limit: number; onClose: () => void }) {
  const copy = premiumCopy(useLang().lang);
  const [canBuy, setCanBuy] = useState(false);
  // The free preview is coming: say so, rather than pitch a price.
  const [upcoming, setUpcoming] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // Take focus so keyboard and screen reader users hear the choices; give it back on close.
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    heading.current?.focus();
    track('limit_reached', campId);
    const controller = new AbortController();
    currentAccount().then(account => {
      if (account) rememberPendingSave(campId, window.location.pathname + window.location.search, account);
    });
    fetchPlanStatus(controller.signal)
      .then(status => {
        setCanBuy(status.canCheckout && !status.premium && status.offers.length > 0);
        if (promotedPreview(status) === 'upcoming') { setUpcoming(true); track('preview_seen', 'tab'); }
      })
      .catch(() => {});
    return () => { controller.abort(); if (before?.isConnected) before.focus(); };
  }, [campId]);

  const canInvite = limit < FREE_MAX_SAVES;
  return (
    <section role="alert" aria-labelledby="save-limit-title"
      onKeyDown={event => { if (event.key === 'Escape') onClose(); }}
      className="save-message fixed bottom-[calc(1rem+var(--safe-bottom))] left-[calc(1rem+var(--safe-left))] right-[calc(1rem+var(--safe-right))] mx-auto max-w-md z-50 rounded-2xl bg-bark-700 text-white p-4 shadow-lg">
      <div className="flex items-start gap-3">
        <Crown className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 id="save-limit-title" ref={heading} tabIndex={-1} className="font-display font-bold outline-none">{copy.limitTitle}</h2>
          <p className="text-sm text-cream-200 mt-1">{canInvite ? copy.limitBody(limit) : copy.limitBodyMax(limit)}</p>
          {upcoming && <p className="mt-2 flex items-start gap-1.5 text-sm font-semibold text-amber-200"><Sparkles className="mt-0.5 w-4 h-4 shrink-0" aria-hidden />{copy.previewLimit}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label={copy.dismiss} className="-m-2 p-3 rounded-xl hover:bg-white/10">
          <X className="w-4 h-4" aria-hidden />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link href="/premium?from=limit" prefetch={false} onClick={() => { track('premium_from_limit'); onClose(); }}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-amber-300 px-3 text-sm font-semibold text-bark-800">
          <Crown className="w-4 h-4" aria-hidden />{canBuy ? copy.seePlans : copy.link}
        </Link>
        <Link href="/dashboard#saved-list" prefetch={false} onClick={onClose}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/30 px-3 text-sm font-semibold">
          <Trash2 className="w-4 h-4" aria-hidden />{copy.manageSaves}
        </Link>
        {canInvite && <Link href="/dashboard#invite" prefetch={false} onClick={onClose}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/30 px-3 text-sm font-semibold">
          <UserPlus className="w-4 h-4" aria-hidden />{copy.inviteMore}
        </Link>}
      </div>
    </section>
  );
}

export function RewardText() {
  return <>{premiumCopy(useLang().lang).rewarded}</>;
}
