'use client';

/**
 * Browser side of growth counts (lib/growth-events.ts). Sends only an
 * allowlisted event name in a request header: no body, cookies, referrer,
 * page address, invite code, price or account. First-party only; nothing goes
 * to a third party, so private pages (Saved, invites, checkout returns) can
 * count a step without exposing their address. Sends nothing for automation,
 * Do Not Track, Global Privacy Control or a declined analytics choice. The
 * server refuses DNT and GPC requests too.
 */
import { campaignVisit } from './registration-campaign';
import { useEffect } from 'react';
import type { GrowthEvent } from '@/lib/growth-events';

export type { GrowthEvent } from '@/lib/growth-events';

/** Whether this browser asked not to be counted: automation, DNT, GPC or a declined analytics choice. */
export function growthDeclined() {
  return typeof window === 'undefined' || declined();
}

function declined() {
  try {
    if (navigator.webdriver || navigator.doNotTrack === '1') return true;
    if ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl === true) return true;
  } catch {
    return true;
  }
  try {
    return JSON.parse(localStorage.getItem('cf:analytics:v2') || 'null')?.allow === false;
  } catch {
    return false;
  }
}

function post(event: GrowthEvent) {
  return fetch('/api/growth', {
    method: 'POST',
    // The private preview gates every request behind its own sign-in, so the
    // gate cookie must go along there. Never an account lookup or log.
    credentials: process.env.NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV === '1' ? 'same-origin' : 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
    headers: { 'X-CampFit-Growth': event },
  });
}

/** Count one growth step. Never throws and never waits. */
export function growth(event: GrowthEvent) {
  if (growthDeclined()) return;
  try {
    if (event === 'preview_open') campaignVisit(true, false, 'onsite');
    void post(event).catch(() => {});
  } catch {
    /* Counting is optional. */
  }
}

/**
 * Count one step and report whether the server stored it, for prompts that
 * confirm an answer. False when declined or on any failure, so a caller
 * never shows a success that did not happen.
 */
export async function sendGrowth(event: GrowthEvent): Promise<boolean> {
  if (growthDeclined()) return false;
  try {
    return (await post(event)).status === 204;
  } catch {
    return false;
  }
}

/** Count a step once when a page or panel first renders. */
export function GrowthPing({ event }: { event: GrowthEvent }) {
  useEffect(() => growth(event), [event]);
  return null;
}
