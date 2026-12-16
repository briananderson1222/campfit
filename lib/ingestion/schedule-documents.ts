import { portals, unrelatedSchedule } from './date-links';
import { reviewLink } from '@kontourai/directory';
import { load } from 'cheerio';

const campGuide = /(?:^|[^a-z])camps?[\s_-]+guide(?:[^a-z]|$)/i;

const privatePath = /(?:^|[\/_-])(?:archive\w*|login|sign-?in|account|signup|checkout|cart|logout|admin|payment|password|invite|token|reset|auth)(?:[\/_-]|$)/i;

// A provider can change a linked calendar without changing the page text.
// Surface links from the latest capture, even if extraction was skipped.
// These are leads for staff, never fetched here or used as schedule evidence.
export function scheduleDocuments(body: string, pageUrl: string, includePrograms = false): string[] {
  if (!includePrograms && !/\.pdf|session|dates|schedule|calendar|register|registration|enroll|iframe/i.test(body)) return [];
  const $ = load(body);
  const documents = new Set<string>();
  const pages = new Set<string>();
  const programs = new Set<string>();
  const booking = new Set<string>();
  $('a[href], iframe[src]').each((_, element) => {
    const anchor = $(element);
    try {
      const source = new URL(pageUrl);
      const frame = anchor.is('iframe');
      const href = anchor.attr(frame ? 'src' : 'href')!;
      const url = new URL(href, source);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password ||
          url.search || url.href.length > 1500) return;
      url.hash = '';
      if (url.port || unrelatedSchedule(url.pathname) || privatePath.test(decodeURIComponent(url.pathname))) return;
      const lead = reviewLink(pageUrl, href, portals);
      if (lead && booking.size < 5 && /^\/[a-z0-9_/-]+$/i.test(url.pathname)
          && !/[a-z0-9]{32}/i.test(url.pathname)
          && ((frame && portals.includes(url.hostname))
            || /\b(?:register|registration|enroll|book|view sessions)\b/i.test(anchor.text() || anchor.attr('aria-label') || '')
              && (portals.includes(url.hostname) || /(?:^|[\/_-])(?:registration|register|enroll|booking)(?:[\/_-]|$)/i.test(url.pathname)))) {
        booking.add(lead);
      }
      if (frame) return;
      const slug = decodeURIComponent(url.pathname.replace(/\/$/, '').split('/').pop()!);
      const text = [anchor.text(), anchor.attr('aria-label'), anchor.attr('title'), slug].join(' ');
      // CMS media routes often omit the file extension. Surface only explicit
      // schedule links on the provider's own site. No automatic media fetch.
      if (lead && url.origin === source.origin && /^\/(?:[a-z0-9_-]+\/)*media\/\d{1,12}\/?$/i.test(url.pathname) &&
          /\b(?:schedule|calendar|session dates)\b/i.test(text) &&
          /\b(?:camp|summer|classes|class|grades?|K-\d+)\b/i.test(text) &&
          !/\b(?:archive|volunteer|fitness|bell|daily|athletic|staff|exam|tour)\b/i.test(text)) {
        documents.add(lead);
        if (documents.size === 5) return false;
      } else if (/\.pdf$/i.test(url.pathname)) {
        if (campGuide.test(text) || /calendar|schedule|at[\s_-]+a[\s_-]+glance|(?:^|[^a-z])(?:dates|rates|tuition|price|brochure)/i.test(text)) {
          documents.add(url.href);
        }
        if (documents.size === 5) return false;
      } else if (lead && pages.size < 5 && url.origin === source.origin && url.pathname !== source.pathname &&
          /^(?:(?:summer|camp|20\d\d)[-_])*(?:session-list|sessions|dates-and-rates|dates-rates|schedule|calendar)\b/i.test(slug) &&
          /\b(?:sessions?|dates|schedule|calendar)\b/i.test(anchor.text() || anchor.attr('aria-label') || '')) {
        pages.add(url.href);
      } else if (includePrograms && lead && programs.size < 5 && url.origin === source.origin &&
          /^\/[a-z0-9/_-]+$/i.test(url.pathname) &&
          url.pathname.replace(/\/$/, '') !== source.pathname.replace(/\/$/, '') &&
          /(?:^|[-_])(?:camps?|recreation-programs|school-break)(?:[-_]|$)/i.test(slug) &&
          /\b(?:camps?|school (?:and summer )?breaks?|summer breaks?)\b/i.test(anchor.text())) {
        // A directory link can help staff find a program after an empty
        // extraction. Never follow it or treat it as supporting evidence.
        programs.add(url.href);
      }
    } catch {
      // A malformed reference should not prevent a crawl.
    }
  });
  return [...new Set([...documents, ...pages, ...booking, ...programs])].slice(0, 5);
}

// Never retain the URL or query parameters. A link is a lead for staff,
// not evidence that a provider cancelled or changed a program.
export function priorCalendar(body: string, pageUrl: string, season: number) {
  if (!/year=20\d\d|guide/i.test(body)) return undefined;
  const $ = load(body);
  let prior = 0;
  let guideYear = 0;
  $('a[href]').each((_, element) => {
    try {
      const anchor = $(element);
      const url = new URL(anchor.attr('href')!, pageUrl);
      if (!/^https?:$/.test(url.protocol)) return;
      const year = url.searchParams.get('year');
      if (/schedule|calendar|registration/i.test(url.pathname) && year && /^20\d\d$/.test(year) && Number(year) < season) {
        prior = Math.max(prior, Number(year));
      }
      // Ignore upload folders and query strings. A school-year guide can
      // span two seasons, so only flag an unambiguous past year.
      for (const label of [anchor.text(), decodeURIComponent(url.pathname.split('/').pop() ?? '')]) {
        if (!campGuide.test(label)) continue;
        const years = label.match(/(?<!\d)20\d\d(?!\d)/g);
        if (years?.length === 1 && !/20\d\d\s*[-–/]\s*\d\d/.test(label)) {
          guideYear = Math.max(guideYear, Number(years[0]));
        }
      }
    } catch { /* Ignore malformed links. */ }
  });
  if (prior) return 'A linked calendar opens in '+prior+'. Check the provider’s '+season+' dates before accepting changes.';
  if (guideYear && guideYear < season) {
    return 'The latest dated camp guide linked here is for '+guideYear+'. Check the provider’s '+season+' dates before accepting changes.';
  }
  return undefined;
}

// A dated page heading is stronger evidence than an old PDF link in the
// footer. Mixed seasons and academic years require normal individual review.
export function priorSeasonHeading(body: string, season: number) {
  if (!/<h[12]\b/i.test(body) || !/20\d\d/.test(body)) return;
  const $ = load(body);
  $('style,script,noscript,footer').remove();
  // A rendered catalog may start at h2, with one dated title above the
  // venue headings. Never promote an old subsection of a broader page.
  const seasonTitle = /\b(?:summer camps?|camp (?:sessions?|dates|schedule|registration))\b/i;
  const primary = $('h1');
  if (primary.length > 1) return;
  const headings = primary.length ? primary : $('h2');
  const title = headings.first().text().replace(/\s+/g,' ');
  if (!seasonTitle.test(title)) return;
  if (!primary.length && headings.slice(1).toArray().some(h => seasonTitle.test($(h).text().replace(/\s+/g, ' ')))) return;
  const years = title.match(/\b20\d\d\b/g);
  if (years?.length !== 1 || Number(years[0]) >= season) return;
  const visible = $('body').text();
  if (/20\d\d\s*[-–/]\s*\d\d\b|next summer|next season/i.test(visible)
      || [...visible.matchAll(/20\d\d/g)].some(m => Number(m[0]) >= season)) return;
  return 'The page heading is for '+years[0]+'. Check the provider’s '+season+' schedule.';
}
