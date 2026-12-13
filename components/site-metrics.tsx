"use client";

import { useEffect } from "react";
import { track } from "@vercel/analytics";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { publicEvent } from "@/lib/public-metrics";

function beforeSend<T extends { url: string }>(event: T) {
  return publicEvent(event, window.location.origin);
}

export function SiteMetrics() {
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (!(event.target instanceof Element) || !window.location.pathname.startsWith('/c/')) return;
      const action = event.target.closest('[data-metric]')?.getAttribute('data-metric');
      if (action === 'provider_visit' || action === 'calendar_export' || action === 'open_filters') track(action);
    }
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  return <>
    <Analytics beforeSend={beforeSend} />
    <SpeedInsights beforeSend={beforeSend} />
  </>;
}
