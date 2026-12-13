"use client";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

function publicEvent<T extends { url: string }>(event: T) {
  const url = new URL(event.url, window.location.origin);
  if (url.pathname === "/invite" || url.pathname.startsWith("/auth/")) return null;
  return event;
}

export function SiteMetrics() {
  return <>
    <Analytics beforeSend={publicEvent} />
    <SpeedInsights beforeSend={publicEvent} />
  </>;
}
