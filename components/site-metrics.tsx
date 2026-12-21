"use client";

import { useEffect, useRef } from "react";
import { usePathname } from 'next/navigation';
import { track } from "@vercel/analytics";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { pageActivity, publicEvent, type Activity } from "@/lib/public-metrics";
import { sendReferral } from "./insight-signals";

export function optedOut() {
  return navigator.webdriver || navigator.doNotTrack === '1' ||
    ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl === true);
}

function beforeSend<T extends { url: string }>(event: T) {
  return optedOut() ? null : publicEvent(event, window.location.origin);
}

export function count(event: Activity) {
  if (optedOut() || !pageActivity(window.location.pathname)) return;
  if(event==='search_results' || event==='search_empty') {
    try {
      for(const step of ['search_save','search_provider','search_plan']) {
        if(event==='search_results') sessionStorage.setItem('cf:'+step,String(Date.now()+1800000));
        else sessionStorage.removeItem('cf:'+step);
      }
    } catch { /* Storage is optional. */ }
  }
  if(event==='camp_saved') conversion('search_save');
  if(event==='provider_visit') conversion('search_provider');
  send(event);
}

// Only the milestone name leaves the tab. No page, member, session or filter identifiers.
export function conversion(event:'search_save'|'search_provider'|'search_plan'|'match_return') {
  if(optedOut()) return;
  if(event!=='match_return') {
    try {
      const key='cf:'+event;
      const until=Number(sessionStorage.getItem(key));
      sessionStorage.removeItem(key);
      if(!(until>Date.now())) return;
    } catch { return; }
  }
  send(event);
}

function send(event:Activity) {
  window.dispatchEvent(new CustomEvent('cf:milestone',{detail:event}));
  void fetch('/api/activity', {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
    headers: { 'X-CampFit-Action': event },
  }).catch(() => {});
}

// A settled change counts once. Never send the search, filters or member ID.
export function useSearchOutcome(active: boolean, pending: boolean, key: string, matches: boolean, restored = '',
  recovery?:'search_widen_city'|'search_widen_week', onEmpty?: () => void) {
  const hadEmpty = useRef(false);
  const emptyHandler = useRef(onEmpty);
  useEffect(() => { emptyHandler.current = onEmpty; });
  const lastRestore = useRef('');
  const suppress = useRef('');
  useEffect(() => {
    if (lastRestore.current !== restored) {
      lastRestore.current = restored;
      suppress.current = restored;
    }
    if (pending || key === suppress.current) return;
    suppress.current = '';
    if (!active) {
      hadEmpty.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      count(matches ? 'search_results' : 'search_empty');
      if (matches && hadEmpty.current) count('search_recovered');
      if (!matches && recovery) count(recovery);
      if (!matches && !optedOut()) emptyHandler.current?.();
      hadEmpty.current = !matches;
    }, 900);
    return () => window.clearTimeout(timer);
  }, [active, pending, key, matches, restored, recovery]);
}

export function SiteMetrics() {
  const path = usePathname();
  const previous = useRef('');
  useEffect(() => {
    const page = pageActivity(path);
    const changed = previous.current !== path;
    previous.current = path;
    if (!page || optedOut()) return;
    if (changed) count(page);
    function onClick(event: MouseEvent) {
      if (!(event.target instanceof Element) || !window.location.pathname.startsWith('/c/')) return;
      const action = event.target.closest('[data-metric]')?.getAttribute('data-metric');
      if (action === 'provider_visit' || action === 'calendar_export' || action === 'open_filters' || action === 'open_session') {
        count(action);
        if (process.env.NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV !== '1') track(action);
      }
      if (action === 'provider_visit') sendReferral(event.target);
    }
    // React removes the filter-open marker as soon as the panel opens. Read it first.
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [path]);

  if (process.env.NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV === '1' || !pageActivity(path)) return null;
  return <>
    <Analytics beforeSend={beforeSend} />
    <SpeedInsights beforeSend={beforeSend} />
  </>;
}
