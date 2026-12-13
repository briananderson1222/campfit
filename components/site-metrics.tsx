"use client";

import { useEffect, useRef } from "react";
import { usePathname } from 'next/navigation';
import { track } from "@vercel/analytics";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { pageActivity, publicEvent, type Activity } from "@/lib/public-metrics";

function optedOut() {
  return navigator.webdriver || navigator.doNotTrack === '1' ||
    ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl === true);
}

function beforeSend<T extends { url: string }>(event: T) {
  return optedOut() ? null : publicEvent(event, window.location.origin);
}

function count(event: Activity) {
  void fetch('/api/activity', {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
    headers: { 'X-CampFit-Action': event },
  }).catch(() => {});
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
      if (action === 'provider_visit' || action === 'calendar_export' || action === 'open_filters') {
        count(action);
        track(action);
      }
    }
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [path]);

  if (!pageActivity(path)) return null;
  return <>
    <Analytics beforeSend={beforeSend} />
    <SpeedInsights beforeSend={beforeSend} />
  </>;
}
