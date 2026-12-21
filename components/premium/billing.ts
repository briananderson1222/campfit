"use client";

/**
 * Client side of Premium: read the plan status, open Checkout or billing,
 * remember the camp a parent wanted to save across Checkout, and count
 * anonymous milestones once each.
 */
import { useCallback, useEffect, useState } from 'react';
import { growth, type GrowthEvent } from '@/components/growth';
import { createClient } from '@/lib/supabase/client';

export type PlanName = 'monthly' | 'season';
export type Offer = { plan: PlanName; amount: number; currency: string; interval: 'month' | 'season'; endsAt?: string };
export type PlanStatus = {
  premium: boolean;
  /** 'preview': the free seasonal Premium preview (no card, never charged). */
  source: 'free' | 'subscription' | 'season' | 'complimentary' | 'preview';
  status: string;
  canManage: boolean;
  canCheckout: boolean;
  endsAt: string | null;
  cancelAtPeriodEnd: boolean;
  offers: Offer[];
  /** Private dev on Stripe test mode (server-decided). */
  testMode?: boolean;
  /** The free Premium preview, decided by the server for everyone: coming, on now, or not running. */
  previewPhase?: PreviewPhase;
};
export type PreviewPhase = 'upcoming' | 'active' | 'off';

/** Premium only through the free preview: no card, nothing to manage, never a payment. */
export function isPreviewMember(status: PlanStatus | null | undefined) {
  return !!status?.premium && status.source === 'preview';
}

/** Paid or complimentary Premium: the preview never covers these up. */
export function isPaidPremium(status: PlanStatus | null | undefined) {
  return !!status?.premium && status.source !== 'preview' && status.source !== 'free';
}

/** The preview phase to promote: 'upcoming' or 'active', or null when there is nothing to show. */
export function promotedPreview(status: PlanStatus | null | undefined): 'upcoming' | 'active' | null {
  if (!status || isPaidPremium(status)) return null;
  if (isPreviewMember(status)) return 'active';
  return status.previewPhase === 'upcoming' || status.previewPhase === 'active' ? status.previewPhase : null;
}

/** The Premium steps this flow counts (all listed in lib/growth-events.ts). */
export type PremiumEvent = Extract<GrowthEvent,
  | 'limit_reached' | 'premium_view' | 'premium_from_limit' | 'premium_from_saved'
  | 'monthly_selected' | 'season_selected' | 'checkout_started' | 'checkout_cancelled'
  | 'checkout_error' | 'checkout_confirmed' | 'pending_saved' | 'portal_open' | 'portal_error'
  | 'preview_seen' | 'preview_open'>;

/**
 * Count a milestone. With `once`, it counts one time per tab for that key,
 * so reloads, re-renders and repeat attempts do not inflate it.
 */
export function track(event: PremiumEvent, once?: string) {
  if (once) {
    try {
      const key = 'cf:premium:' + event + ':' + once;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch { /* Storage is optional; count anyway. */ }
  }
  try { growth(event); } catch { /* Counting never blocks a parent. */ }
}

export async function fetchPlanStatus(signal?: AbortSignal): Promise<PlanStatus> {
  const response = await fetch('/api/stripe/status', { cache: 'no-store', credentials: 'same-origin', signal });
  if (!response.ok) throw new Error('status ' + response.status);
  const data = await response.json();
  if (typeof data?.premium !== 'boolean' || !Array.isArray(data.offers)) throw new Error('bad status');
  return {
    ...data,
    previewPhase: ['upcoming', 'active', 'off'].includes(data.previewPhase) ? data.previewPhase : undefined,
    offers: data.offers.filter((offer: Offer) => (offer.plan === 'monthly' || offer.plan === 'season')
      && Number.isFinite(offer.amount) && offer.amount > 0 && typeof offer.currency === 'string' && offer.currency.length === 3),
  };
}

export function usePlanStatus(enabled = true) {
  const [status, setStatus] = useState<PlanStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setFailed(false);
    fetchPlanStatus(controller.signal)
      .then(setStatus)
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [enabled, attempt]);
  const reload = useCallback(() => setAttempt(n => n + 1), []);
  return { status, failed, reload, setStatus };
}

/** Amount in minor units, shown in the parent's language with the offer's currency. */
export function formatPrice(amount: number, currency: string, lang: string) {
  const format = (digits?: number) => new Intl.NumberFormat(lang === 'es' ? 'es-US' : 'en-US', {
    style: 'currency', currency: currency.toUpperCase(),
    ...(digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits }),
  });
  const digits = format().resolvedOptions().maximumFractionDigits ?? 2;
  const value = amount / 10 ** digits;
  return format(Number.isInteger(value) ? 0 : digits).format(value);
}

/** An exact cutoff (one-time season pass): localized date, time and time zone, so midnight never reads as "through" that day. */
export function formatMoment(iso: string | null | undefined, lang: string, timeZone?: string) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(lang === 'es' ? 'es-US' : 'en-US', {
    month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone,
  });
}

/**
 * A subscription renewal or scheduled end: the calendar date in UTC, the day
 * Stripe's billing portal shows. A local date can fall a day earlier in the
 * Americas (2027-01-21T02:43Z is the evening of Jan 20 in Denver).
 */
export function formatUtcDay(iso: string | null | undefined, lang: string) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export type BillingResult = { ok: true } | { ok: false; reason: 'signin' | 'error' | 'busy'; message?: string };

/* One billing redirect at a time per tab, so quick clicks on two plans (or twice
 * on one) never start two Checkouts. Released on failure, on return from the
 * back/forward cache, and after a minute in case navigation never happened. */
let inFlightUntil = 0;
if (typeof window !== 'undefined') window.addEventListener('pageshow', event => { if (event.persisted) inFlightUntil = 0; });

export function billingBusy() {
  return inFlightUntil > Date.now();
}

async function openBillingUrl(path: string, body?: object): Promise<BillingResult> {
  if (billingBusy()) return { ok: false, reason: 'busy' };
  inFlightUntil = Date.now() + 60_000;
  const result = await requestBillingUrl(path, body);
  if (!result.ok) inFlightUntil = 0;
  return result;
}

async function requestBillingUrl(path: string, body?: object): Promise<BillingResult> {
  try {
    const response = await fetch(path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401) return { ok: false, reason: 'signin' };
    const data = await response.json().catch(() => ({}));
    if (!response.ok || typeof data.url !== 'string' || !(/^https:\/\//.test(data.url) || safePath(data.url) === data.url)) {
      return { ok: false, reason: 'error', message: typeof data.error === 'string' ? data.error : undefined };
    }
    window.location.assign(data.url);
    return { ok: true };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

export function startCheckout(plan: PlanName) {
  return openBillingUrl('/api/stripe/checkout', { plan });
}

export function openPortal() {
  return openBillingUrl('/api/stripe/portal');
}

/* The camp a parent tried to save when Free was full: this tab only, for a day,
 * and only for the account that tried. Another account in the tab never sees it. */
const PENDING_KEY = 'cf:premium:pending';
const DAY = 86_400_000;
export type PendingSave = { campId: string; path: string; at: number; account: string };

/** The signed-in account in this browser, read from the local session (no network). */
export async function currentAccount(): Promise<string | null> {
  try {
    const { data } = await createClient().auth.getSession();
    return data.session?.user.id ?? null;
  } catch { return null; }
}

/** Only same-site paths, so a stored value can never send a parent elsewhere. */
export function safePath(path: unknown): string {
  return typeof path === 'string' && /^\/(?![/\\])/.test(path) && !/[\r\n]/.test(path) ? path : '/dashboard';
}

export function rememberPendingSave(campId: string, path: string, account: string) {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ campId, path: safePath(path), at: Date.now(), account })); } catch { /* optional */ }
}

export function pendingSave(account: string | null): PendingSave | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null');
    if (typeof value?.campId !== 'string' || !value.campId || !(Date.now() - value.at < DAY) || typeof value.account !== 'string') {
      sessionStorage.removeItem(PENDING_KEY);
      return null;
    }
    if (!account || value.account !== account) return null;
    return { campId: value.campId, path: safePath(value.path), at: value.at, account: value.account };
  } catch { return null; }
}

export function clearPendingSave() {
  try { sessionStorage.removeItem(PENDING_KEY); } catch { /* optional */ }
}
