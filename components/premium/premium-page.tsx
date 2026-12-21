"use client";

import Link from 'next/link';
import { useEffect } from 'react';
import { Crown, FileText, MessageCircle, Shield } from 'lucide-react';
import { useLang } from '@/lib/i18n/lang-context';
import { premiumCopy } from './copy';
import { track, usePlanStatus } from './billing';
import { PlanCompare, type PremiumExtras } from './plan-compare';

export function PremiumPage({ signedIn, freeSaveLimit, extras }: { signedIn: boolean; freeSaveLimit?: number; extras?: PremiumExtras }) {
  const copy = premiumCopy(useLang().lang);
  const { status, failed, reload } = usePlanStatus();
  useEffect(() => { track('premium_view', 'page'); }, []);
  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-10 sm:py-14 space-y-6">
      <header className="space-y-2">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-2xl bg-amber-400 flex items-center justify-center shrink-0">
            <Crown className="w-5 h-5 text-white" aria-hidden />
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-bark-700 dark:text-cream-100 tracking-tight">{copy.title}</h1>
        </div>
        <p className="text-bark-500 dark:text-cream-300">{copy.intro}</p>
      </header>
      <PlanCompare status={status} failed={failed} reload={reload} signedIn={signedIn} freeSaveLimit={freeSaveLimit} extras={extras} />
      <p className="flex flex-wrap gap-x-4 text-sm">
        <Link href="/terms#premium" prefetch={false} className="inline-flex items-center gap-1 underline underline-offset-4 py-2"><FileText className="w-3.5 h-3.5 shrink-0" aria-hidden />{copy.terms}</Link>
        <Link href="/privacy" prefetch={false} className="inline-flex items-center gap-1 underline underline-offset-4 py-2"><Shield className="w-3.5 h-3.5 shrink-0" aria-hidden />{copy.privacy}</Link>
        <Link href="/contact" prefetch={false} className="inline-flex items-center gap-1 underline underline-offset-4 py-2"><MessageCircle className="w-3.5 h-3.5 shrink-0" aria-hidden />{copy.contact}</Link>
      </p>
    </div>
  );
}
