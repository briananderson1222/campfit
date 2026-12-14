import { load } from 'cheerio';

const campGuide = /(?:^|[^a-z])camps?[\s_-]+guide(?:[^a-z]|$)/i;

// A provider can change a linked calendar without changing the page text.
// Surface links from the latest capture, even if extraction was skipped.
// These are leads for staff, never fetched here or used as schedule evidence.
export function scheduleDocuments(body: string, pageUrl: string, includePrograms = false): string[] {
  if (!includePrograms && !/\.pdf|session|dates|schedule|calendar/i.test(body)) return [];
  const $ = load(body);
  const documents = new Set<string>();
  const pages = new Set<string>();
  const programs = new Set<string>();
  $('a[href]').each((_, element) => {
    const anchor = $(element);
    try {
      const source = new URL(pageUrl);
      const url = new URL(anchor.attr('href')!, source);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password ||
          url.search || url.href.length > 1500) return;
      url.hash = '';
      const slug = decodeURIComponent(url.pathname.replace(/\/$/, '').split('/').pop()!);
      const text = [anchor.text(), anchor.attr('aria-label'), anchor.attr('title'), slug].join(' ');
      if (/\.pdf$/i.test(url.pathname)) {
        if (campGuide.test(text) || /calendar|schedule|at[\s_-]+a[\s_-]+glance|(?:^|[^a-z])(?:dates|rates|tuition|price|brochure)/i.test(text)) {
          documents.add(url.href);
        }
        if (documents.size === 5) return false;
      } else if (pages.size < 5 && url.origin === source.origin && url.pathname !== source.pathname &&
          /^(?:(?:summer|camp|20\d\d)[-_])*(?:session-list|sessions|dates-and-rates|dates-rates|schedule|calendar)\b/i.test(slug) &&
          /\b(?:sessions?|dates|schedule|calendar)\b/i.test(anchor.text() || anchor.attr('aria-label') || '')) {
        pages.add(url.href);
      } else if (includePrograms && programs.size < 5 && url.origin === source.origin &&
          /^\/[a-z0-9/_-]+$/i.test(url.pathname) &&
          url.pathname.replace(/\/$/, '') !== source.pathname.replace(/\/$/, '') &&
          !/(?:^|[\/_-])(?:archive\w*|login|account|signup|checkout|cart|logout|admin|payment)(?:[\/_-]|$)/i.test(url.pathname) &&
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
  return [...documents, ...pages, ...programs].slice(0, 5);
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
