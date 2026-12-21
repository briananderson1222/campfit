import { campaignSource, directoryArea, signupPeriod, signupSource, type Source } from '@/lib/registration-campaign';

const key = 'cf:registration:2027';

export function clearCampaign() {
  try { localStorage.removeItem(key); } catch { /* Storage may be blocked. */ }
}

// First-party only. No identifiers, link parameters or visit history.
export function campaignVisit(allowed: boolean, signedIn: boolean, source?: Source) {
  try {
    const now = Date.now();
    const choice = JSON.parse(localStorage.getItem('cf:analytics:v2') || 'null');
    if (!allowed || choice?.allow !== true || !(choice.expires > now)) return clearCampaign();
    const current = new Date(now).toISOString();
    let marker = localStorage.getItem(key);
    if (marker && !signupSource(marker, current, now)) {
      clearCampaign();
      marker = null;
    }
    if (signedIn) {
      if (marker) {
        const sent = marker;
        void fetch('/api/registration-campaign', {
          method: 'POST', credentials: 'same-origin', keepalive: true, referrerPolicy: 'no-referrer',
          headers: { 'X-CampFit-Campaign': sent },
        }).then(response => {
          if (response.ok && localStorage.getItem(key) === sent) clearCampaign();
        }).catch(() => {});
      }
      return;
    }
    const from = source ?? campaignSource(new URLSearchParams(location.search));
    if (from && !marker && signupPeriod(current)) {
      const area = directoryArea(location.pathname);
      localStorage.setItem(key, [from, now, ...(area ? [area] : [])].join('.'));
    }
  } catch { /* Optional. Never interrupt sign-in. */ }
}
