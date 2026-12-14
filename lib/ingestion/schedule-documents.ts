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

// Never retain the URL or query parameters. A link is a lead for staff,
// not evidence that a provider cancelled or changed a program.
export function priorCalendar(body:string, pageUrl:string, season:number) {
  if(!/year=20\d\d/i.test(body)) return undefined;
  const $=load(body);
  let prior=0;
  $('a[href]').each((_,element)=>{
    try {
      const url=new URL($(element).attr('href')!,pageUrl);
      if(!/^https?:$/.test(url.protocol) || !/schedule|calendar|registration/i.test(url.pathname)) return;
      const year=url.searchParams.get('year');
      if(year && /^20\d\d$/.test(year) && Number(year)<season) prior=Math.max(prior,Number(year));
    } catch { /* Ignore malformed links. */ }
  });
  return prior ? 'A linked calendar opens in '+prior+'. Check the provider’s '+season+' dates before accepting changes.' : undefined;
}
