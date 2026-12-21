'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { listedArea, stateFor } from '@/lib/communities';
import { pageActivity } from '@/lib/public-metrics';
import { campaignVisit, clearCampaign } from './registration-campaign';
import { optedOut } from './site-metrics';

type Stream = { stream: string; version: number };
// v2: the choice now covers the public page address and campaign tags.
// An answer given under the narrower v1 wording is not carried over.
const preference = 'cf:analytics:v2';
const campaignTags = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'utm_id',
  'gclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'msclkid',
];
const lifetime = 180 * 86400;
const milestones = new Set([
  'search_results',
  'search_empty',
  'search_recovered',
  'open_session',
  'open_filters',
  'camp_saved',
  'provider_visit',
  'calendar_export',
]);
const privateDefaults = {
  ad_storage: 'denied',
  ad_user_data: 'denied',
  ad_personalization: 'denied',
  analytics_storage: 'granted',
};

function choice(config: Stream) {
  try {
    const item = JSON.parse(localStorage.getItem(preference) || 'null');
    if (item?.expires > Date.now() && item?.version === config.version && typeof item.allow === 'boolean')
      return item.allow as boolean;
  } catch {
    /* Without persistent storage the tag stays off. */
  }
  return null;
}

// The first release could initialize the CampFit stream with Google's default
// cookies before our configuration took effect. Retire those on the next visit.
function clearLegacyCookies() {
  try {
    if (!/(?:^|;\s*)_ga_B2FZ10RW3Y=/.test(document.cookie)) return;
    for (const name of ['_ga_B2FZ10RW3Y', '_ga']) {
      const expired = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
      document.cookie = expired;
      if (location.hostname === 'camp.fit') document.cookie = `${expired}; Domain=camp.fit`;
    }
  } catch {
    /* Cookies may be disabled entirely. */
  }
}

function clearCookies() {
  clearCampaign();
  try {
    for (const part of document.cookie.split(';')) {
      const name = part.trim().split('=')[0];
      if (/^cfstats_[\w-]+$/.test(name)) document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
    }
  } catch {
    /* Cookies may be disabled entirely. */
  }
}

// The linking page without its query or fragment, where other sites keep tokens.
function referrer() {
  try {
    const previous = new URL(document.referrer);
    return /^https?:$/.test(previous.protocol) && previous.origin !== location.origin
      ? (previous.origin + previous.pathname).slice(0, 300)
      : '';
  } catch {
    return '';
  }
}

// Campaign tags only. Searches, filters, ZIP codes and invite codes stay out.
function campaign() {
  const from = new URLSearchParams(location.search);
  const kept = new URLSearchParams();
  for (const tag of campaignTags) {
    const value = from.get(tag)?.trim();
    if (value) kept.set(tag, value.slice(0, 150));
  }
  const query = kept.toString();
  return query ? '?' + query : '';
}

// Unmounting the document stops automatic tag listeners when visiting a private route.
function start(config: Stream, path: string) {
  const page = pageActivity(path);
  if (!page) return;
  const permitted = () => location.pathname === path && !optedOut() && choice(config) === true;
  if (!permitted()) return;
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = 'CampFit public activity';
  frame.referrerPolicy = 'no-referrer';
  frame.src = '/audience-frame.html';
  let send: ((event: string) => void) | undefined;
  frame.onload = () => {
    if (!frame.isConnected || !permitted()) return;
    const child = frame.contentWindow as (Window & { gtag?: (...args: unknown[]) => void }) | null;
    if (!child?.gtag) return;
    const tag = child.gtag;
    // `path` already matched a public page pattern: home, an area, its
    // calendar or comparison, or a camp. Never the title, search or fragment.
    const [, , area, , camp] = path.split('/');
    const fields = {
      page_location: location.origin + path.replace(/\/$/, '') + campaign(),
      page_title: page,
      page_referrer: referrer(),
      content_group: page,
      ...(area && listedArea(area) ? { area, directory_state: stateFor(area) } : {}),
      ...(camp ? { camp } : {}),
    };
    const settings = {
      ...fields,
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_domain: 'none',
      cookie_prefix: 'cfstats',
      cookie_expires: lifetime,
      cookie_update: false,
    };
    tag('consent', 'default', privateDefaults);
    // A configured Google tag can start the destination on `js` and ignore a
    // later duplicate config. Set defaults before either initialization path.
    tag('set', settings);
    tag('js', new Date());
    tag('config', config.stream, settings);
    send = (event) => tag('event', event, { ...fields, send_to: config.stream });
    send('page_view');
    const script = child.document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + config.stream;
    child.document.head.appendChild(script);
  };
  document.body.appendChild(frame);
  function milestone(event: Event) {
    const name = (event as CustomEvent).detail;
    if (permitted() && milestones.has(name)) send?.(name);
  }
  window.addEventListener('cf:milestone', milestone);
  return () => {
    window.removeEventListener('cf:milestone', milestone);
    frame.remove();
  };
}

export function Audience() {
  const path = usePathname();
  const privacy = path === '/privacy';
  const [state, setState] = useState<{ config: Stream; allow: boolean | null; path: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!pageActivity(path) && path !== '/privacy') return;
    let active = true;
    const controller = new AbortController();

    async function refresh() {
      clearLegacyCookies();
      try {
        localStorage.removeItem('cf:analytics:v1');
      } catch {
        /* Blocked storage. */
      }
      if (optedOut()) {
        clearCookies();
        setState(null);
        return;
      }
      try {
        const response = await fetch('/api/audience', {
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        });
        const config = response.ok && (await response.json());
        if (!active) return;
        if (!config || !/^G-[A-Z0-9]{10}$/.test(config.stream) || !Number.isSafeInteger(config.version)) {
          setState(null);
          if (response.ok) clearCookies();
          return;
        }
        const allow = choice(config);
        if (!allow) clearCookies();
        setState({ config, allow, path });
      } catch {
        if (active) setState(null);
      }
    }
    function sync(event: StorageEvent) {
      if (!event.key || event.key === preference) {
        setState(null);
        void refresh();
      }
    }
    void refresh();
    window.addEventListener('storage', sync);
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener('storage', sync);
    };
  }, [path]);
  useEffect(() => {
    if (!state?.allow || state.path !== path) return;
    const stop = start(state.config, path);
    const check = () => {
      if (optedOut() || choice(state.config) !== true) {
        stop?.();
        clearCookies();
        setState(null);
      }
    };
    const timer = window.setInterval(check, 60000);
    window.addEventListener('pageshow', check);
    return () => {
      stop?.();
      window.clearInterval(timer);
      window.removeEventListener('pageshow', check);
    };
  }, [state, path]);
  if (!state || state.path !== path || (!privacy && state.allow !== null)) return null;
  function select(allow: boolean) {
    if (!state) return;
    try {
      localStorage.setItem(
        preference,
        JSON.stringify({ allow, version: state.config.version, expires: Date.now() + lifetime * 1000 }),
      );
      if (!allow) clearCookies();
      else if (pageActivity(path)) campaignVisit(!optedOut(), false);
      setState({ ...state, allow });
      setFailed(false);
    } catch {
      clearCookies();
      try {
        localStorage.removeItem(preference);
      } catch {
        /* Blocked storage. */
      }
      setState({ ...state, allow: null });
      setFailed(true);
    }
  }
  return (
    <section
      id="analytics"
      aria-label="Optional analytics"
      className="border-b border-cream-300 bg-cream-100 text-bark-700 dark:bg-bark-800 dark:text-cream-100"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 text-sm">
        <div className="min-w-60 flex-1">
          <p className="font-semibold">
            {privacy
              ? `Google Analytics is ${state.allow ? 'on' : 'off'}`
              : 'Allow optional analytics cookies?'}
          </p>
          <p>
            Google Analytics helps us understand repeat visits, which camp pages are viewed, approximate cities
            and which links bring visitors. CampFit can also match a promotion and its directory to a new account for 90 days. You can
            change your choice in{' '}
            {privacy ? (
              'this section'
            ) : (
              <Link className="underline" href="/privacy#analytics">
                Privacy settings
              </Link>
            )}
            .
          </p>
          {failed && <p role="alert">Couldn’t save this choice. Analytics will stay off.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" onClick={() => select(false)}>
            {privacy ? 'Turn off' : 'Decline'}
          </button>
          <button className="btn-secondary" onClick={() => select(true)}>
            Allow analytics
          </button>
        </div>
      </div>
    </section>
  );
}
