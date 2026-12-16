import { discoveryLinks } from '@kontourai/directory';
import { load } from 'cheerio';
import { bookingPage, discoveryRoot, unrelatedSchedule } from './date-links';

// A redirect is evidence of a move, never proof of ownership. A replacement
// candidate requires the stored provider site. Program monitors are separate.
export function movedPage(root: string, target: string, provider?: string | null) {
  const url = URL.parse(target);
  if (
    !url ||
    url.origin === new URL(root).origin ||
    discoveryRoot(target) !== target ||
    !/^\/[a-z0-9/_-]{0,200}$/i.test(url.pathname) ||
    unrelatedSchedule(url.pathname) ||
    bookingPage(target) ||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)
  )
    return;
  const approved = discoveryRoot(provider ?? null);
  return {
    host: url.hostname,
    candidate: approved && new URL(approved).origin === url.origin ? target : undefined,
  };
}

// Inspect at most one child sitemap. Take only same-origin program URLs.
// XML is parsed as data. Never execute a stylesheet, DTD or external entity.
export function sitemapTargets(xml: string, root: string, limit: number) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return [];
  const $ = load(xml, { xml: true });
  const links: { href: string; rank: number }[] = [];
  const index = $('sitemapindex').length > 0;
  $(index ? 'sitemapindex > sitemap > loc' : 'urlset > url > loc')
    .slice(0, 5000)
    .each((_, el) => {
      const href = $(el).text().trim();
      const url = URL.parse(href);
      if (!url || discoveryRoot(href) !== href || unrelatedSchedule(url.pathname)) return;
      const path = url.pathname;
      if (index) {
        if (/^\/(?:[a-z0-9_-]+\/)*(?:page[s]?[-_]?sitemap\d*|sitemap[-_]pages?\d*)\.xml$/i.test(path))
          links.push({ href, rank: 1 });
        return;
      }
      if (!/^\/[a-z0-9/_-]{1,200}$/i.test(path)) return;
      const specific = /(?:^|[\/_-])(?:camps?|summer|school-break|day-off|holiday-camps?)(?:[\/_-]|$)/i.test(
        path,
      );
      const schedule = /(?:^|[\/_-])(?:dates|weeks|sessions?|schedules?)(?:[\/_-]|$)/i.test(path);
      if (!specific && !(schedule && /(?:school|youth|kids|programs)/i.test(path))) return;
      links.push({ href, rank: specific && schedule ? 3 : specific ? 2 : 1 });
    });
  return discoveryLinks(root, links, { limit: index ? 1 : limit });
}

// A staff choice must be one of the successful reads from this failed
// observation. Validate the final URL again before changing the crawl source.
export function replacementUrl(
  root: string,
  provider: string | null | undefined,
  page: import('./date-discovery').DatePage,
) {
  if (!page.replacement || !page.ref || !page.hash || !page.at || page.error) return null;
  const url = page.final ?? page.url;
  if (
    discoveryRoot(url) !== url ||
    bookingPage(url) ||
    !/^\/[a-z0-9/_-]{0,200}$/i.test(new URL(url).pathname) ||
    unrelatedSchedule(new URL(url).pathname) ||
    url === root
  )
    return null;
  if (page.replacement === 'sitemap') return new URL(url).origin === new URL(root).origin ? url : null;
  return movedPage(root, url, provider)?.candidate ?? null;
}
