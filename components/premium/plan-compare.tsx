"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BellRing, CalendarRange, Check, Crown, Handshake, Heart, Infinity as Unlimited, Loader2, LogIn, Mail, Minus, Search, Trash2, UserPlus, Users, type LucideIcon } from 'lucide-react';
import { useLang } from '@/lib/i18n/lang-context';
import { FREE_MAX_SAVES, premiumCopy } from './copy';
import { billingBusy, formatMoment, formatPrice, isPreviewMember, promotedPreview, startCheckout, track, type Offer, type PlanName, type PlanStatus } from './billing';
import { PreviewPanel } from './preview';
import { isRecoverable, MembershipSummary, TestModeNotice } from './membership';

/**
 * The one Free & Premium view, used on /premium and wherever a parent asks.
 * Prices, dates and renewal terms come only from the server's offers; with
 * none, it explains Free and the free ways to get more room.
 */
export type PremiumExtras = {
  /** Household planning (open weeks, pickup conflicts) is available to this viewer. */
  household?: boolean;
  /** Watching eligible full sessions in one step is available to this viewer. */
  bulkWatch?: boolean;
};

export function PlanCompare({ status, failed, reload, freeSaveLimit, signedIn, extras = {} }: {
  status: PlanStatus | null; failed: boolean; reload: () => void;
  /** The account's actual free limit; omitted for guests. */
  freeSaveLimit?: number;
  /** false for guests: they see prices and a sign-in step instead of Checkout. */
  signedIn?: boolean;
  /** Premium features, decided on the server for this viewer; absent ones are never promised. */
  extras?: PremiumExtras;
}) {
  const { lang } = useLang();
  const copy = premiumCopy(lang);
  const premium = !!status?.premium;
  const recoverable = isRecoverable(status);
  const available = !!status && !premium && !recoverable && status.offers.length > 0;
  // The free preview replaces the paid pitch: no prices for guests while Premium is free, and no "not open yet".
  const preview = promotedPreview(status);
  const mode = available && status.canCheckout ? 'buy' : available && signedIn === false && preview !== 'active' ? 'guest' : 'none';
  const offers = mode === 'none' ? [] : status!.offers;
  // One plan opens at a time; the other waits. Reset if the browser restores this page.
  const [opening, setOpening] = useState<PlanName | null>(null);
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => { if (event.persisted) setOpening(null); };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  // Each row: feature icon (decorative; the label says it), label, Free, Premium.
  const rows: Array<[LucideIcon, string, React.ReactNode, React.ReactNode]> = [
    [Search, copy.findCompare, <Yes key="f" label={copy.included} />, <Yes key="p" label={copy.included} />],
    [Mail, copy.following, <Yes key="f" label={copy.included} />, <Yes key="p" label={copy.included} />],
    [Handshake, copy.together, <Yes key="f" label={copy.included} />, <Yes key="p" label={copy.included} />],
    [Heart, copy.saves,
      <span key="f">{freeSaveLimit ? copy.freeSaves(freeSaveLimit) : copy.freeSavesRange}</span>,
      <span key="p" className="inline-flex flex-col sm:flex-row items-center gap-0.5 sm:gap-1 font-bold text-pine-700 dark:text-pine-200"><Unlimited className="w-4 h-4" aria-hidden />{copy.unlimited}</span>],
  ];
  if (extras.household) rows.push([CalendarRange, copy.household, <No key="f" label={copy.notIncluded} />, <Yes key="p" label={copy.included} />]);
  if (extras.bulkWatch) rows.push([BellRing, copy.bulkWatch, <No key="f" label={copy.notIncluded} />, <Yes key="p" label={copy.included} />]);

  return (
    <div className="space-y-5">
      <PreviewPanel status={status} signedIn={signedIn} household={extras.household} />
      <div className="glass-panel overflow-hidden">
        {/* Fixed narrow value columns keep labels whole words on phones; one table, read once. */}
        <table lang={lang} className="w-full table-fixed text-sm">
          <caption className="sr-only">{copy.title}</caption>
          <colgroup>
            <col />
            <col className="w-[4.75rem] sm:w-36" />
            <col className="w-[5.25rem] sm:w-36" />
          </colgroup>
          <thead>
            <tr className="border-b border-cream-300/60 dark:border-bark-600/60">
              <td className="p-2 sm:p-4" />
              <th scope="col" className="px-1 py-3 sm:p-4 text-center sm:text-left font-display text-sm sm:text-base">{copy.free}</th>
              <th scope="col" className="px-1 py-3 sm:p-4 text-center sm:text-left font-display text-sm sm:text-base">
                <span className="inline-flex flex-col sm:flex-row items-center gap-0.5 sm:gap-1.5"><Crown className="w-4 h-4 text-amber-500" aria-hidden />{copy.premium}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([Icon, label, free, paid]) => (
              <tr key={label} className="border-b last:border-0 border-cream-300/40 dark:border-bark-600/40">
                <th scope="row" className="py-3 pl-2 pr-1.5 sm:p-4 text-left font-medium leading-snug text-bark-500 dark:text-cream-300 break-words hyphens-auto">
                  <span className="flex items-start gap-1.5 sm:gap-2">
                    <Icon className="mt-0.5 w-4 h-4 shrink-0 text-pine-600 dark:text-pine-300" aria-hidden />
                    <span className="min-w-0">{label}</span>
                  </span>
                </th>
                <td className="px-1 py-3 sm:p-4 text-center sm:text-left text-xs sm:text-sm leading-snug break-words hyphens-auto [&_svg]:inline-block">{free}</td>
                <td className="px-1 py-3 sm:p-4 text-center sm:text-left text-xs sm:text-sm leading-snug break-words hyphens-auto [&_svg]:inline-block">{paid}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {extras.bulkWatch && <p className="text-xs text-bark-400 dark:text-cream-400">{copy.bulkWatchNote}</p>}

      {status && (premium || recoverable) && !isPreviewMember(status) && (
        <section aria-label={copy.yourPlan} className="glass-panel p-4 space-y-3">
          <MembershipSummary status={status} isPremium={premium} freeSaveLimit={freeSaveLimit ?? 0} from="page" />
          {premium && extras.household && (
            <Link href="/dashboard/household" prefetch={false} className="btn-secondary text-sm gap-1.5">
              <Users className="w-4 h-4" aria-hidden />{copy.openHousehold}
            </Link>
          )}
        </section>
      )}

      {!status && !failed && <div aria-busy className="h-28 glass-panel animate-pulse" />}
      {failed && (
        <p role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          {copy.statusError}
          <button type="button" className="btn-secondary text-sm" onClick={reload}>{copy.retry}</button>
        </p>
      )}

      {offers.length > 0 && status?.testMode && <TestModeNotice />}
      {offers.length > 0 && (
        <div className={'grid gap-4 ' + (offers.length > 1 ? 'sm:grid-cols-2' : '')}>
          {offers.map(offer => <OfferCard key={offer.plan} offer={offer} opening={opening} setOpening={setOpening} canBuy={mode === 'buy'} />)}
        </div>
      )}
      {mode === 'guest' && (
        <Link href={'/auth/login?next=' + encodeURIComponent('/premium')} prefetch={false} className="btn-primary text-sm gap-1.5 w-full sm:w-auto">
          <LogIn className="w-4 h-4" aria-hidden />{copy.signInFirst}
        </Link>
      )}
      {offers.length > 0 && <p className="text-xs text-bark-400 dark:text-cream-400">{copy.taxes}</p>}

      {status && !failed && mode === 'none' && !premium && !recoverable && !preview && <FreeAlternatives freeSaveLimit={freeSaveLimit} />}
    </div>
  );
}

function No({ label }: { label: string }) {
  return <Minus className="w-5 h-5 text-bark-300 dark:text-bark-400" aria-label={label} role="img" />;
}

function Yes({ label }: { label: string }) {
  return <Check className="w-5 h-5 text-pine-600 dark:text-pine-300" aria-label={label} role="img" />;
}

function OfferCard({ offer, opening, setOpening, canBuy }: { offer: Offer; opening: PlanName | null; setOpening: (plan: PlanName | null) => void; canBuy: boolean }) {
  const { lang } = useLang();
  const copy = premiumCopy(lang);
  const router = useRouter();
  const busy = opening === offer.plan;
  const [error, setError] = useState('');
  const name = offer.plan === 'monthly' ? copy.monthly : copy.season;
  const price = formatPrice(offer.amount, offer.currency, lang);
  const end = formatMoment(offer.endsAt, lang);
  const headline = offer.interval === 'month' ? copy.perMonth(price) : copy.forSeason(price);
  const terms = offer.interval === 'month' ? copy.monthlyTerms : end ? copy.seasonTerms(end) : copy.seasonTermsNoDate;

  async function choose(plan: PlanName) {
    if (opening || billingBusy()) return;
    setOpening(plan);
    setError('');
    track(plan === 'monthly' ? 'monthly_selected' : 'season_selected');
    const result = await startCheckout(plan);
    if (result.ok) { track('checkout_started'); return; }
    if (result.reason === 'busy') return;
    setOpening(null);
    if (result.reason === 'signin') {
      router.push('/auth/login?next=' + encodeURIComponent('/premium'));
      return;
    }
    track('checkout_error');
    setError(result.message || copy.checkoutError);
  }

  return (
    <section aria-labelledby={'offer-' + offer.plan} className="glass-panel p-5 flex flex-col gap-3">
      <h2 id={'offer-' + offer.plan} className="text-sm font-semibold uppercase tracking-wide text-bark-400 dark:text-cream-400">{name}</h2>
      <p className="font-display text-2xl font-extrabold text-bark-700 dark:text-cream-100">{headline}</p>
      <p className="text-sm text-bark-500 dark:text-cream-300 flex-1">{terms}</p>
      {canBuy && <>
        <button type="button" disabled={!!opening} aria-busy={busy} onClick={() => choose(offer.plan)}
          className="btn-primary text-sm gap-1.5 disabled:opacity-60">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Crown className="w-4 h-4" aria-hidden />}
          {busy ? copy.opening : copy.choose(name)}
        </button>
        <p aria-live="polite" className="sr-only">{busy ? copy.opening : ''}</p>
      </>}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
  );
}

/** With no offer to buy, show what helps right now and nothing that costs money. */
export function FreeAlternatives({ freeSaveLimit }: { freeSaveLimit?: number }) {
  const copy = premiumCopy(useLang().lang);
  const canInvite = freeSaveLimit === undefined || freeSaveLimit < FREE_MAX_SAVES;
  return (
    <section aria-labelledby="premium-unavailable" className="glass-panel p-5 space-y-3">
      <h2 id="premium-unavailable" className="font-display font-bold text-lg">{copy.unavailableTitle}</h2>
      <p className="text-sm text-bark-500 dark:text-cream-300">{copy.unavailable}</p>
      <div className="flex flex-wrap gap-2">
        {canInvite && <Link href="/dashboard#invite" prefetch={false} className="btn-secondary text-sm gap-1.5"><UserPlus className="w-4 h-4" aria-hidden />{copy.inviteMore}</Link>}
        <Link href="/dashboard#saved-list" prefetch={false} className="btn-secondary text-sm gap-1.5"><Trash2 className="w-4 h-4" aria-hidden />{copy.manageSaves}</Link>
      </div>
    </section>
  );
}
