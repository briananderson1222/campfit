import { load } from 'cheerio';

// A provider can change a linked calendar without changing the page text.
// Surface links from the latest capture, even if extraction was skipped.
// These are leads for staff, never fetched here or used as schedule evidence.
export function scheduleDocuments(body: string, pageUrl: string): string[] {
  if (!/\.pdf/i.test(body)) return [];
  const $ = load(body);
  const links = new Set<string>();
  $('a[href]').each((_, element) => {
    const anchor = $(element);
    try {
      const url = new URL(anchor.attr('href')!, pageUrl);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password ||
          url.search || url.href.length > 1500 || !/\.pdf$/i.test(url.pathname)) return;
      const text = [anchor.text(), anchor.attr('aria-label'), anchor.attr('title'),
        decodeURIComponent(url.pathname.split('/').pop()!)].join(' ');
      if (!/calendar|schedule|at[\s_-]+a[\s_-]+glance|(?:^|[^a-z])(?:dates|rates|tuition|price|brochure)/i.test(text)) return;
      url.hash = '';
      links.add(url.href);
      if (links.size === 5) return false;
    } catch {
      // A malformed reference should not prevent a crawl.
    }
  });
  return [...links];
}
