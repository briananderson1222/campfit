"use client";

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Info, Loader2 } from 'lucide-react';
import { useLang } from '@/lib/i18n/lang-context';
import { useSaves } from '@/lib/saves-context';
import { premiumCopy } from './copy';
import {
  clearPendingSave, currentAccount, fetchPlanStatus, isPaidPremium, pendingSave, track,
  type PendingSave, type PlanStatus,
} from './billing';

type Phase = 'idle' | 'confirming' | 'slow' | 'welcome' | 'saved' | 'saveFailed' | 'cancelled';
const TRIES = 10;
const WAIT = 2000;

/**
 * After Stripe sends the parent back: wait for the server to confirm Premium,
 * then save the camp they wanted (if it was this account's), or say checkout
 * closed. Never treats the return URL alone as proof of payment.
 */
export function CheckoutReturn({ checkout, onStatus, wait = WAIT }: {
  checkout?: 'upgraded' | 'cancelled'; onStatus: (status: PlanStatus) => void; wait?: number;
}) {
  const copy = premiumCopy(useLang().lang);
  const router = useRouter();
  const { setSaved } = useSaves();
  const [phase, setPhase] = useState<Phase>('idle');
  const [pending, setPending] = useState<PendingSave | null>(null);
  const [round, setRound] = useState(0);
  // The query is cleared once handled; keep what the parent arrived with.
  const [arrival] = useState(checkout);

  // The flow reads the latest callbacks through a ref so their identity changes
  // (setSaved changes while a save is pending) never restart it.
  const latest = useRef({ setSaved, router, onStatus });
  useEffect(() => { latest.current = { setSaved, router, onStatus }; });
  // Premium is confirmed and the pending camp handled at most once per arrival.
  const confirmed = useRef(false);
  const saving = useRef(false);

  const savePending = useCallback(async (save: PendingSave) => {
    if (saving.current) return;
    saving.current = true;
    try {
      if (await latest.current.setSaved(save.campId, true)) {
        track('pending_saved');
        clearPendingSave();
        setPhase('saved');
        latest.current.router.refresh();
      } else setPhase('saveFailed');
    } finally {
      saving.current = false;
    }
  }, []);

  useEffect(() => {
    if (!arrival || confirmed.current) return;
    let stopped = false;
    const clearQuery = () => latest.current.router.replace('/dashboard', { scroll: false });
    (async () => {
      const save = pendingSave(await currentAccount());
      if (stopped || confirmed.current) return;
      setPending(save);
      if (arrival === 'cancelled') {
        confirmed.current = true;
        track('checkout_cancelled');
        setPhase('cancelled');
        clearQuery();
        return;
      }
      setPhase('confirming');
      for (let attempt = 0; attempt < TRIES; attempt++) {
        try {
          const status = await fetchPlanStatus();
          if (stopped || confirmed.current) return;
          // Only paid Premium confirms a checkout; the free preview never counts as a payment.
          if (isPaidPremium(status)) {
            confirmed.current = true;
            latest.current.onStatus(status);
            track('checkout_confirmed');
            clearQuery();
            if (save) await savePending(save);
            else { setPhase('welcome'); latest.current.router.refresh(); }
            return;
          }
        } catch { /* Try again below. */ }
        await new Promise(resolve => setTimeout(resolve, wait));
        if (stopped) return;
      }
      setPhase('slow');
    })();
    return () => { stopped = true; };
    // `round` restarts confirmation when the parent asks to check again.
  }, [arrival, round, savePending, wait]);

  if (phase === 'idle') return null;
  const done = phase === 'welcome' || phase === 'saved';
  const Icon = phase === 'confirming' ? Loader2 : done ? CheckCircle2 : Info;
  const text = {
    confirming: copy.confirming, slow: copy.slow, welcome: copy.welcome, saved: copy.pendingSaved,
    saveFailed: copy.pendingFailed, cancelled: copy.cancelled,
  }[phase];

  return (
    <div role="status" aria-live="polite"
      className={'mb-5 flex flex-wrap items-center gap-3 rounded-2xl border p-3 ' + (done
        ? 'border-pine-300 bg-pine-50 text-pine-900 dark:border-pine-700 dark:bg-pine-900/40 dark:text-pine-100'
        : 'border-cream-400 bg-cream-100 text-bark-700 dark:border-bark-600 dark:bg-bark-700/60 dark:text-cream-100')}>
      <Icon className={'w-5 h-5 shrink-0 ' + (phase === 'confirming' ? 'animate-spin' : '')} aria-hidden />
      <p className="text-sm font-semibold flex-1 min-w-[12rem]">{text}</p>
      {phase === 'slow' && <>
        <button type="button" className="btn-secondary text-sm" onClick={() => setRound(n => n + 1)}>{copy.checkAgain}</button>
        <Link href="/contact" prefetch={false} className="text-sm underline underline-offset-4 py-2">{copy.contact}</Link>
      </>}
      {phase === 'saveFailed' && pending && (
        <button type="button" className="btn-secondary text-sm" onClick={() => { setPhase('confirming'); void savePending(pending); }}>{copy.retrySave}</button>
      )}
      {(phase === 'saved' || phase === 'saveFailed' || phase === 'cancelled') && pending && pending.path !== '/dashboard' && (
        <Link href={pending.path} prefetch={false} className="text-sm underline underline-offset-4 py-2">{copy.backToCamp}</Link>
      )}
    </div>
  );
}
