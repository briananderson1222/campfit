import { transactionPath } from '@kontourai/directory';
import type { DatePage } from './date-discovery';

export const portals = [
  'www.hisawyer.com',
  'www.activityhero.com',
  'anc.apm.activecommunities.com',
  'app.iclasspro.com',
  'registration.campbrainregistration.com',
];
export const privatePath =
  /login|sign[-_]?in|account|checkout|cart|logout|admin|payment|password|invite|token|reset|auth|cancel|delete|unsubscribe|reserve|confirm|purchase|submit|[a-z0-9]{32}/i;
export const ultra =
  /^https:\/\/www\.ultracamp\.com\/info\/upcomingSessions\.aspx\?idCamp=\d{1,7}&campCode=[A-Z0-9]{2,8}&lnkSubCategory2=[A-Za-z0-9+_-]{2,95}$/;
export function bookingPage(href: string) {
  if (ultra.test(href)) return true;
  const u = URL.parse(href);
  return (
    !!u &&
    u.href === href &&
    portals.includes(u.hostname) &&
    u.protocol === 'https:' &&
    !u.port &&
    !u.username &&
    !u.password &&
    !u.search &&
    !u.hash &&
    /^\/[a-z0-9_/-]{2,200}$/i.test(u.pathname) &&
    !privatePath.test(u.pathname) &&
    !transactionPath(u.pathname)
  );
}

export function discoveryRoot(value: string | null) {
  const url = value && URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.href.length > 1500)
    return null;
  url.hash = '';
  for (const key of ['usp', 'fbclid', 'utm_source', 'utm_campaign', 'utm_medium'])
    url.searchParams.delete(key);
  if (url.search || privatePath.test(url.pathname) || transactionPath(url.pathname)) return null;
  return url.href;
}

// Keep unrelated uses of "schedule" and "book" out of a limited crawl.
// Also apply this when displaying older checks. Never rewrite their evidence.
export function unrelatedSchedule(pathname: string) {
  return (
    transactionPath(pathname) ||
    /(?:^|[\/_-])(?:archive\w*|old|volunteer|birthday|field-trip|after-?school|private-lessons?|jobs?|careers?|salary|trash|recycle|retention|tickets-passes|lodging|preschool[/-]calendar|register-to-vote|register-your-bike|recreation-holiday-schedule|athletics-calendar|adult-camp|league-standings|registration-for-private|(?:class|bell|fitness|studio|swim|daily)-schedule|events-calendar|calendar-and-events|schedule-(?:a-)?tour|book-intro-lesson|policies|merch|shop|products\/[^/]*-book)(?:[\/_-]|$)/i.test(
      pathname,
    )
  );
}

// A date mentioned in passing can be a special event, an opening notice or
// a holiday. Only surface short ranges or identified calendar days as leads.
export function sessionHints(page: DatePage, year: number) {
  const months = ['May', 'June', 'July', 'August'];
  function day(month: string, n: string) {
    const m = months.findIndex((v) => v.toLowerCase() === month.toLowerCase()) + 4;
    const date = new Date(Date.UTC(year, m, Number(n)));
    return m >= 4 && date.getUTCMonth() === m ? +date : NaN;
  }
  return (page.hints ?? []).filter((hint) => {
    if (page.widgetDays?.includes(hint) && hint.startsWith(year + '-') && /^\d{4}-\d\d-\d\d$/.test(hint)) {
      const d = new Date(hint);
      return Number.isFinite(+d) && d.toISOString().startsWith(hint + 'T');
    }
    const m = /^([a-z]+) (\d{1,2}) *[-–] *(?:([a-z]+) )?(\d{1,2}),? (\d{4})$/i.exec(hint);
    if (!m || Number(m[5]) !== year) return false;
    const length = day(m[3] ?? m[1], m[4]) - day(m[1], m[2]);
    return length >= 0 && length <= 13 * 86400000;
  });
}

export function dateLeads(proof: DatePage[], year: number) {
  return proof.filter(
    (p) => p.dates?.some((range) => range.startsWith(year + '-')) || sessionHints(p, year).length,
  );
}

// Provider failures and linked-page failures have different consequences.
// Older observations have only Traverse's broad failure kind.
export function dateReadGuidance(error: string) {
  switch (error) {
    case 'robots-unavailable':
      return 'Could not check crawl permissions. Try again later.';
    case 'program-changed':
      return 'Program or location changed. Check the new provider page.';
    case 'browser':
      return 'Only a loading screen appeared. Check the program in a browser.';
    case 'redirect':
    case 'too-many-redirects':
      return 'The link redirects. Check the destination and save the official program page.';
    case 'size':
      return 'Page too large. Use a direct schedule link.';
    case 'dns':
      return 'Domain unavailable. Check the provider’s current website.';
    case 'missing':
      return 'Page missing. Look for a replacement on the provider’s site.';
    case 'restricted':
    case 'robots-denied':
    case 'policy':
      return 'Automated access restricted. Look for a public program page.';
    case 'rate-limit':
      return 'The site is limiting requests. Wait for the next check.';
    case 'network':
    case 'temporary':
    case 'timeout':
      return 'Connection failed. Check whether the page opens.';
    default:
      return 'Could not read this page. Check the provider link.';
  }
}

// Some providers put the year above a numbered list, never beside each
// week. These are review leads only. Stop on the first unrelated paragraph.
export function numberedWeeks(text: string, year: number) {
  const heading = new RegExp('\\b' + year + ' Summer Camp Dates\\s*:?', 'i').exec(text);
  if (!heading) return;
  const section = text.slice(heading.index + heading[0].length, heading.index + 1400);
  const pattern =
    /\s*Week\s+(\d{1,2})\s*[-–:]\s*(May|June|July|August)\s+(\d{1,2})\s*[-–]\s*(?:(May|June|July|August)\s+)?(\d{1,2})\b(?!,?\s*\d{4})/iy;
  const ranges: string[] = [];
  const flags = new Set<string>();
  const weekdays = /Monday (?:through|to|[-–]) Friday/i.test(
    text.slice(Math.max(0, heading.index - 3000), heading.index),
  );
  let previous = 0;
  for (let i = 1; i <= 16; i++) {
    const m = pattern.exec(section);
    if (!m || Number(m[1]) !== i) break;
    const range = m[2] + ' ' + m[3] + '–' + (m[4] ? m[4] + ' ' : '') + m[5] + ', ' + year;
    if (!sessionHints({ url: '', hints: [range] }, year).length) break;
    const start = Date.parse(m[2] + ' ' + m[3] + ', ' + year + ' UTC');
    const end = Date.parse((m[4] ?? m[2]) + ' ' + m[5] + ', ' + year + ' UTC');
    if (start <= previous) flags.add('Overlapping weeks');
    if (weekdays && (new Date(start).getUTCDay() !== 1 || new Date(end).getUTCDay() !== 5))
      flags.add('Dates disagree with Monday–Friday hours');
    ranges.push(range);
    previous = end;
  }
  if (ranges.length) return { ranges, flags: [...flags] };
}
