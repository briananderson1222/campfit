import { monitorEligible, programMove, programSignals } from './program-moves';
import { movedPage, sitemapTargets } from './date-recovery';
import { fetchProgramPage } from './program-page';
import { incompleteScheduleError } from './schedule-response';
import { load } from 'cheerio';
import { corroborate, discoveryLinks } from '@kontourai/directory';
import { buildSnapshotSourceRef, fetchSource, type RenderImpl, type RobotsRules } from '@kontourai/traverse/fetch';
import { createGuardedFetch, EgressUrlPolicyError } from '@/lib/security/egress-url-policy';
import { denverDate, summerYear } from '@/lib/types';
import { stateFor, stateNameFor } from '@/lib/communities';
import { snapshotIntegrityProblem } from './snapshot-integrity';
import { browserFallback, browserOutcome, readSource, staticOutcome, type MethodRead, type ReadMethod } from './read-methods';
import { CAMPFIT_FETCH_USER_AGENT, createCampfitSnapshotStore } from './traverse-snapshot-store';

import {
  numberedWeeks,
  portals,
  ultra,
  privatePath,
  bookingPage,
  discoveryRoot,
  unrelatedSchedule,
} from './date-links';
export { discoveryRoot, bookingPage } from './date-links';

export function dateLinks(html: string, root: string, approved: string | null, visited: string[] = []) {
  const $ = load(html);
  const candidates: { href: string; rank: number }[] = [];
  const calendars = new Set<string>();
  $('a[href],iframe[src]').each((_, element) => {
    const node = $(element),
      frame = node.is('iframe');
    const url = URL.parse(node.attr(frame ? 'src' : 'href')!, root);
    if (!url) return;
    url.hash = '';
    if (ultra.test(url.href)) {
      calendars.add(url.href);
      return;
    }
    if (!/^\/[a-z0-9/_-]{1,200}$/i.test(url.pathname) || privatePath.test(url.pathname)) return;
    const booking = bookingPage(url.href);
    const label = [node.text(), node.attr('aria-label'), node.attr('title'), url.pathname].join(' ');
    if (
      unrelatedSchedule(url.pathname) ||
      /(?:^|\W)(?:gift[ _-]?cards?|gift certificates?|book a tour|buy (?:the |our )?book)\b/i.test(label)
    )
      return;
    const calendar = /(?:^|[^a-z])(?:calendars?|dates|sessions?|schedules?)(?:[^a-z]|$)/i.test(label);
    const specific = /(?:^|[^a-z])(?:camps?|summer|school[-_ ]?break|winter[-_ ]?break)(?:[^a-z]|$)/i.test(
      label,
    );
    const schedulePath =
      /(?:^|[\/_-])(?:calendar|dates|sessions?|schedules?|registration|register|enroll)(?:[\/_-]|$)/i.test(
        url.pathname,
      );
    if (!specific && !booking && !frame && !schedulePath) return;
    if (
      !calendar &&
      !/register|registration|enroll|\bbook\b|summer[-_ ]?camps?/i.test(label) &&
      !(frame && booking)
    )
      return;
    candidates.push({
      href: url.href,
      rank:
        approved === url.href ? 10 : booking ? 8 : specific && calendar ? 7 : frame ? 6 : specific ? 5 : 2,
    });
  });
  // The only permitted query is UltraCamp's exact public session-list shape.
  const links = discoveryLinks(root, candidates, { limit: 3, externalHosts: portals, visited });
  return [...calendars, ...links]
    .filter((s) => s !== root && !visited.includes(s))
    .sort((a, b) => Number(b === approved) - Number(a === approved))
    .slice(0, 3);
}

export type Subject = { area?: string; slug?: string; provider?: string | null; name: string; city: string; address: string };
export type DatePage = {
  url: string;
  rendered?: boolean;
  final?: string;
  movedHost?: string;
  monitor?: boolean;
  moveChecked?: boolean;
  providerAges?: string;
  scheduleYear?: number;
  warnings?: string[];
  replacement?: 'provider' | 'sitemap';
  error?: string;
  ref?: string;
  hash?: string;
  at?: string;
  dates?: string[];
  season?: boolean;
  announcementYear?: number;
  reviewOnly?: boolean;
  hints?: string[];
  widgetDays?: string[];
  conflict?: boolean;
  // Saved provider page only: how it was read, for later method preference.
  readSource?: string;
  reads?: MethodRead[];
};
function same(a: unknown, b: string) {
  return !!b.trim() && typeof a === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
}
function validDay(day: unknown, year: number, today: string): day is string {
  return (
    typeof day === 'string' &&
    /^\d{4}-0[5-8]-\d\d$/.test(day) &&
    day.startsWith(year + '-') &&
    day >= today &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}

// Never execute embedded code. Only explicit, scheduled, date-only events
// can qualify. Text and calendar widget dates are reviewer leads only.
export function readDatePage(html: string, subject: Subject, now: Date) {
  const $ = load(html),
    year = summerYear(now),
    today = denverDate(now);
  const dates = new Set<string>();
  let conflict = false;
  $('script[type="application/ld+json"]').each((_, element) => {
    try {
      const data = JSON.parse($(element).text());
      const nodes = Array.isArray(data) ? data : (data?.['@graph'] ?? [data]);
      for (const e of nodes) {
        if (!String(e?.['@type']).includes('Event')) continue;
        const address = e.location?.address;
        const start = e.startDate,
          end = e.endDate;
        if (
          e['@type'] !== 'Event' ||
          !same(e.name, subject.name) ||
          !same(address?.streetAddress, subject.address) ||
          !same(address?.addressLocality, subject.city) ||
          ![stateFor(subject.area), stateNameFor(subject.area)].includes(address?.addressRegion) ||
          e.eventStatus !== 'https://schema.org/EventScheduled' ||
          e.eventSchedule ||
          e.subEvent ||
          e.previousStartDate ||
          !validDay(start, year, today) ||
          !validDay(end, year, today) ||
          end < start ||
          Date.parse(end) - Date.parse(start) > 13 * 86400000 ||
          dates.has(start + '/' + end)
        )
          conflict = true;
        else dates.add(start + '/' + end);
      }
    } catch {
      conflict = true;
    }
  });
  const widget = $('script')
    .toArray()
    .map((n) => $(n).text())
    .filter((t) => /HOLIDAY_CAMP_DAYS/.test(t))
    .join(' ');
  $('script,style,noscript,footer').remove();
  const visible = $('body').text().replace(/\s+/g, ' ');
  const text = visible + ' ' + widget;
  // An announcement may cover one track on a shared page. It can block
  // unattended publication, never suppress discovery or imply closure.
  const announcement = new RegExp(
    '(?:' + year + ' (?:summer )?(?:camp )?(?:dates|details|program information|registration and themes) coming soon' +
    '|summer camp ' + year + ' *dates (?:will be announced|TBD)' +
    '|dates *TBD.{0,40}(?:June|July|August) ' + year + ' [(]est[.][)])', 'i',
  ).test(visible);
  const visibleDates = [
    ...new Set(
      text.match(
        /\b(?:20\d\d-\d\d-\d\d|(?:May|June|July|August) +\d{1,2}(?: *[-–] *(?:(?:May|June|July|August) +)?\d{1,2})?,? +20\d\d)\b/gi,
      ) ?? [],
    ),
  ].filter((t) => t.includes(String(year)));
  const weeks = numberedWeeks(text, year);
  if (weeks) conflict = true;
  const hints = [...new Set([...(weeks?.ranges ?? []), ...visibleDates])].slice(0, weeks ? 16 : 6);
  const widgetDays = hints.filter((h) => widget.includes(h));
  const endpoints = new Set([...dates].flatMap((pair) => pair.split('/')));
  if (
    /cancelled|canceled|postponed|rescheduled|no longer offered|registration closed/i.test(text) ||
    (dates.size > 0 && visibleDates.some((d) => !endpoints.has(d))) ||
    dates.size > 16
  )
    conflict = true;
  return {
    dates: [...dates].sort().slice(0, 16),
    conflict,
    ...(weeks?.flags.length ? { warnings: weeks.flags } : {}),
    season: text.includes(String(year)),
    ...(announcement ? {announcementYear: year} : {}),
    hints,
    widgetDays,
  };
}

export function agreedDates(root: string, booking: string | null, pages: DatePage[], now: number) {
  if (
    !booking ||
    !bookingPage(booking) ||
    pages[0]?.url !== root ||
    bookingPage(root) ||
    [...portals, 'www.ultracamp.com'].some(
      (host) => new URL(root).hostname.replace(/^www\./, '') === host.replace(/^www\./, ''),
    ) ||
    new URL(root).hostname === new URL(booking).hostname ||
    !pages.some((p) => p.url === booking) ||
    pages.some(
      (p) =>
        p.reviewOnly || p.monitor || p.replacement ||
        // The browser records the requested URL but cannot attest the
        // final navigation URL. Keep rendered dates as review leads.
        p.rendered ||
        p.announcementYear === summerYear(new Date(now)) ||
        (p.final && p.final !== p.url) ||
        p.error ||
        p.conflict ||
        !p.ref ||
        !p.hash ||
        !p.at,
    )
  )
    return [];
  const endpoints = new Set(pages[0].dates?.flatMap((d) => d.split('/')));
  if (pages.some((p) => p.hints?.some((d) => !endpoints.has(d)))) return [];
  const evidence = pages.filter((p) => p.url === root || p.url === booking || p.dates?.length);
  if (
    evidence.some(
      (p) => !p.dates?.length || (p.url !== booking && new URL(p.url).origin !== new URL(root).origin),
    )
  )
    return [];
  const value = corroborate(
    root,
    evidence.map((p) => ({
      authority: p.url === booking ? 'booking' : 'provider',
      subject: root,
      value: JSON.stringify(p.dates),
      capture: p.hash!,
      observed: Date.parse(p.at!),
    })),
    { authorities: ['provider', 'booking'], now, maxAge: 3600000 },
  );
  return value ? pages[0].dates! : [];
}

const fetchPublic = createGuardedFetch({
  profile: 'discoveredLink',
  manualRedirects: true,
  maxBytes: 4000000,
});
export function dateReadError(kind?: string, status?: number) {
  if (status === 404 || status === 410) return 'missing';
  if (status === 401 || status === 403) return 'restricted';
  if (status === 429) return 'rate-limit';
  if (status === 202 || (status && status >= 500)) return 'temporary';
  // Keep the existing bounded discovery retries when Traverse supplies an
  // HTTP error instead of a snapshot for an empty or partial response.
  if (incompleteScheduleError(status)) return 'unreadable';
  return kind ?? 'unreadable';
}

async function capture(
  id: string,
  url: string,
  sitemap: boolean,
  renderImpl?: RenderImpl,
  requiresRender = false,
  store = createCampfitSnapshotStore(),
  exact = false,
  robotsCache = new Map<string, RobotsRules>(),
): Promise<Omit<DatePage, 'url'> & { html?: string; moved?: string }> {
  const robotsUrl = new URL('/robots.txt', url).href;
  let robotsRead = false;
  let moved: string | undefined;
  let failure: string | undefined;
  const acquire = sitemap ? fetchSource : fetchProgramPage;
  const { snapshot, error } = await acquire(
    { id, url, render: requiresRender, userAgent: CAMPFIT_FETCH_USER_AGENT, timeoutMs: 12000, retries: 0, respectRobots: true },
    {
      renderImpl,
      deferOnRobotsFailure: true,
      // A guarded redirect may block the other origin's robots request.
      // Never reuse that fallback when independently checking a program.
      robotsCache,
      fetch: async (input, init) => {
        const target = new URL(input);
        const site = (u: URL) => u.hostname.replace(/^www\./, '');
        if (
          input !== url &&
          ((exact && input !== robotsUrl) || site(target) !== site(new URL(url)) ||
            discoveryRoot(input) !== input ||
            (bookingPage(url) && target.pathname !== '/robots.txt'))
        ) {
          if (target.pathname !== '/robots.txt' && movedPage(url, input)) moved = input;
          failure = 'redirect';
          throw new Error('Unexpected destination');
        }
        // A robots lookup may have failed before a separate page request.
        moved = undefined;
        failure = undefined;
        try {
          if (exact && input === url && !robotsRead) {
            failure = 'robots-unavailable';
            throw new Error('Cannot confirm program page access');
          }
          const response = await fetchPublic(input, init);
          // Remember a move from the redirect itself. The next origin's
          // rules can be out of scope, so its page must never be requested
          // just to learn the destination.
          if (target.pathname !== '/robots.txt' && response.status >= 300 && response.status < 400 && response.status !== 304) {
            const location = response.headers.get('location');
            const next = location && URL.parse(location, input);
            if (next && site(next) !== site(target) && movedPage(url, next.href)) moved = next.href;
          }
          if (exact && input === robotsUrl) robotsRead = [200, 404, 410].includes(response.status);
          return response;
        } catch (e) {
          if (e instanceof EgressUrlPolicyError) {
            if (e.code === 'DNS_FAILURE') failure = 'dns';
            else if (e.code === 'RESPONSE_TOO_LARGE') failure = 'size';
            else if (e.code !== 'CONNECT_FAILED') failure = 'policy';
          }
          throw e;
        }
      },
    },
  );
  if (error?.robotsUnavailable) failure ??= 'robots-unavailable';
  if (
    !snapshot ||
    error ||
    snapshot.status !== 200 ||
    (!sitemap && snapshot.contentType !== 'html') ||
    (sitemap && (new URL(snapshot.url).origin !== new URL(url).origin || !snapshot.body)) ||
    snapshotIntegrityProblem(snapshot)
  )
    return { moved, error: failure ?? (error?.kind === 'invalid-config' && error.message.includes('renderImpl')
      ? 'browser' : dateReadError(error?.kind, error?.status ?? snapshot?.status)) };
  await store.put(snapshot);
  return {
    final: snapshot.url,
    ...(snapshot.rendered ? { rendered: true } : {}),
    html: snapshot.body,
    ref: buildSnapshotSourceRef(snapshot),
    hash: snapshot.bodyHash,
    at: snapshot.fetchedAt,
  };
}
// Reuse the same robots, origin, redirect, content and size restrictions
// for a single comparison page. Never follow booking or discovery links.
export async function captureComparison(id: string, url: string, store: ReturnType<typeof createCampfitSnapshotStore>) {
  if (!id.startsWith('comparison-') || discoveryRoot(url) !== url) return {error:'policy'};
  return capture(id,url,false,undefined,false,store);
}

export async function captureProgramFacts(id: string, url: string, store: ReturnType<typeof createCampfitSnapshotStore>) {
  if (!id.startsWith('facts-') || discoveryRoot(url) !== url || bookingPage(url)) return {error:'policy'};
  return capture(id,url,false,undefined,false,store,true);
}

export function dateReader(renderImpl?: RenderImpl, store = createCampfitSnapshotStore()) {
  const cache = new Map<string, ReturnType<typeof capture>>();
  // A source's guard can reject robots lookups on other origins.
  // Share rules between its own pages only.
  const robots = new Map<string, Map<string, RobotsRules>>();
  function read(id: string, url: string, sitemap = false, renderer?: RenderImpl, force = false) {
    const key = (sitemap ? 'xml:' : force ? 'browser:' : renderer ? 'provider:' : 'page:') + url;
    const origin = new URL(url).origin;
    const rules = robots.get(origin) ?? new Map<string, RobotsRules>();
    robots.set(origin, rules);
    const pending = cache.get(key) ?? capture(id, url, sitemap, renderer, force, store, false, rules);
    cache.set(key, pending);
    if (cache.size > 12) cache.delete(cache.keys().next().value!);
    return pending;
  }
  // `order` comes from the bound read history in the refresh plan. It only
  // changes which method tries the saved provider page first. A required
  // browser, robots and every guard on discovered links are unchanged.
  async function provider(sourceId: string, url: string, requiresRender: boolean, order?: readonly ReadMethod[]) {
    if (requiresRender || !renderImpl || order?.[0] !== 'browser') {
      const result = await read(sourceId, url, false, renderImpl, requiresRender);
      return { result, reads: requiresRender ? browserOutcome(result) : staticOutcome(result, !!renderImpl) };
    }
    const first = await read(sourceId, url, false, renderImpl, true);
    const reads = browserOutcome(first);
    if (!browserFallback(first.error)) return { result: first, reads };
    // One ordinary request, without a second browser attempt.
    const result = await read(sourceId, url);
    return { result, reads: [...reads, ...staticOutcome(result, false)] };
  }
  return async (
    id: string,
    root: string,
    booking: string | null,
    subject: Subject,
    requiresRender = false,
    order?: readonly ReadMethod[],
  ) => {
    const urls = [root],
      pages: DatePage[] = [];
    let replacement: DatePage['replacement'];
    for (const url of urls) {
      // Browser access is for the saved provider only, never a discovered link.
      const saved = url === root && !bookingPage(url);
      const sourceId = 'dates-' + id + '-' + pages.length;
      const { result, reads } = saved
        ? await provider(sourceId, url, requiresRender, order)
        : { result: await read(sourceId, url), reads: undefined };
      const { html, moved, ...meta } = result;
      const redirect = moved && url === root ? movedPage(root, moved, subject.provider) : undefined;
      pages.push({
        url,
        ...meta,
        ...(reads ? { readSource: readSource(root, requiresRender), reads } : {}),
        replacement,
        movedHost: redirect?.host,
        ...(redirect && monitorEligible(root,subject,Date.now(),redirect.host) ? { moveChecked: true } : {}),
        ...(html ? readDatePage(html, subject, new Date()) : {}),
      });
      if (replacement || bookingPage(root)) continue;
      if (url === root && moved && redirect && meta.error === 'redirect') {
        const rule = programMove(root, subject, Date.now(), { host: redirect.host, landing: moved });
        if (rule) {
          // One independently selected page. Do not follow further moves,
          // discover links, render scripts or grant any publication rights.
          const result = await capture('monitor-' + id, rule.page, false, undefined, false, store, true);
          const signals = result.html && result.final === rule.page && programSignals(rule, result.html);
          const monitor = { url: rule.page, monitor: true, reviewOnly: true };
          if (!result.html || !signals) {
            pages.push({ ...monitor, error: result.error ?? 'program-changed' });
          } else {
            pages.push({
              ...monitor,
              ref: result.ref,
              hash: result.hash,
              at: result.at,
              final: result.final,
              ...signals,
              ...readDatePage(result.html, subject, new Date()),
            });
          }
          break;
        }
      }
      if (url === root && redirect?.candidate) {
        replacement = 'provider';
        urls.push(redirect.candidate);
      }
      if (url === root && (meta.error === 'size' || meta.error === 'missing')) {
        // Keep the three-request budget, including sitemap requests. No
        // recovery probes for robots, access denials or transaction pages.
        replacement = 'sitemap';
        let map = new URL('/sitemap.xml', root).href;
        for (let i = 0; i < 2; i++) {
          const index = await read('dates-' + id + '-map' + i, map, true);
          if (!index.html) break;
          const targets = sitemapTargets(index.html, root, 2 - i);
          if (!targets.length) break;
          if (targets[0].endsWith('.xml')) {
            map = targets[0];
            continue;
          }
          urls.push(...targets);
          break;
        }
      }
      if (html && urls.length < 4 && new URL(url).origin === new URL(root).origin) {
        for (const link of dateLinks(html, meta.final ?? url, booking, urls)) {
          if (link !== meta.final && !urls.includes(link)) urls.push(link);
          if (urls.length === 4) break;
        }
      }
    }
    return pages;
  };
}
