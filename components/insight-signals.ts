/**
 * Browser side of provider insights (lib/insight-signals.ts). Sends one
 * allowlisted value set in request headers, with no body, cookies or
 * referrer. Sends nothing unless the page rendered data-insights="on"
 * (collection switched on), and nothing for automation, Do Not Track, Global
 * Privacy Control or visitors who declined optional analytics. The server
 * refuses too unless collection is on.
 */
import { insightsEnabled, listingPath } from '@/lib/insight-signals';

/** Automation, a privacy signal, or a visitor who declined optional analytics. */
export function declined() {
  if (navigator.webdriver || navigator.doNotTrack === '1') return true;
  if ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl === true) return true;
  try {
    return JSON.parse(localStorage.getItem('cf:analytics:v2') || 'null')?.allow === false;
  } catch {
    return false;
  }
}

function send(headers: Record<string, string>) {
  // Off unless the page says collection is on; then still off for any opt-out.
  if (!insightsEnabled(document.documentElement) || declined()) return;
  void fetch('/api/insights', {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
    headers,
  }).catch(() => {});
}

/** A click from a public listing page to the provider. A session counts only when the link names one. */
export function sendReferral(target: Element) {
  const page = listingPath(window.location.pathname);
  if (!page) return;
  const session = target.closest('[data-session]')?.getAttribute('data-session') ?? '';
  send({
    'X-CampFit-Insight': 'referral',
    'X-CampFit-Area': page.area,
    'X-CampFit-Listing': page.listing,
    ...(session ? { 'X-CampFit-Session': session } : {}),
  });
}

/** A settled directory search with no matches, by community, summer week and activity only. */
export function sendDemand(area: string, week?: string, activity?: string) {
  if (!week && !activity) return;
  send({
    'X-CampFit-Insight': 'demand',
    'X-CampFit-Area': area,
    ...(week ? { 'X-CampFit-Week': week } : {}),
    ...(activity ? { 'X-CampFit-Activity': activity } : {}),
  });
}
