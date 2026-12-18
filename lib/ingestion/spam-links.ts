import { load } from 'cheerio';

// A provider's site is sometimes broken into and seeded with links to
// gambling sites, hidden in plain sight among its own text. The camp is real
// and the page still reads normally, so nothing else notices. This looks for
// those links so a person can decide where the listing should send families.
// It judges nothing about the provider, and changes no listing by itself.

// Words from gambling-link spam. Ordinary words a camp page uses ("slot" for
// a time slot, "casino night", "bonus", "jackpot") are deliberately absent.
const SPAM = new RegExp(
  '\\b(?:' + [
    'slot\\s?(?:gacor|online|deposit|depo|qris|dana|pulsa|thailand|maxwin|demo|resmi|terbaru|\\d+k)',
    'slot\\s?777', 'slot\\s?88', 'togel', 'toto\\s?(?:4d|macau|slot|togel)', 'judi\\s?(?:online|bola|slot)', 'sbobet',
    'situs\\s?(?:slot|judi|toto|gacor)', 'bandar\\s?(?:togel|slot|judi)', 'agen\\s?(?:slot|judi|togel)', 'casino\\s?online',
    'rtp\\s?(?:slot|live)', 'maxwin', 'scatter\\s?hitam', 'pragmatic\\s?play', 'link\\s?alternatif',
  ].join('|') + ')\\b',
  'i',
);

const site = (host: string) => host.toLowerCase().replace(/^www\./, '');

/**
 * Gambling-spam links on a page: links to other sites whose own text is spam
 * wording. Reported only when two or more such links point to two or more
 * different sites, which an honest page does not have by accident.
 */
export function spamLinks(html: string, pageUrl: string): { phrases: string[]; sites: number } | undefined {
  let own: string;
  try {
    own = site(new URL(pageUrl).hostname);
  } catch {
    return;
  }
  const $ = load(html);
  const phrases = new Set<string>();
  const sites = new Set<string>();
  let links = 0;
  for (const el of $('a[href]').toArray()) {
    let host: string;
    try {
      const url = new URL($(el).attr('href')!, pageUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      host = site(url.hostname);
    } catch {
      continue;
    }
    if (host === own || host.endsWith('.' + own) || own.endsWith('.' + host)) continue;
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    const match = SPAM.exec(text);
    if (!match || text.length > 80) continue;
    links++;
    sites.add(host);
    phrases.add(text.toLowerCase());
  }
  return links >= 2 && sites.size >= 2 ? { phrases: [...phrases].slice(0, 3), sites: sites.size } : undefined;
}

/** The note a person reads. Quotes the link text, never the sites linked to. */
export function spamLinksNote(found: { phrases: readonly string[]; sites: number }): string {
  return `This provider’s page has links that look like gambling spam (${found.phrases.map((phrase) => `“${phrase}”`).join(', ')}), pointing to ${found.sites} other sites. The site may have been tampered with. Check the page, and point the listing at a clean page of the provider’s if there is one.`;
}
