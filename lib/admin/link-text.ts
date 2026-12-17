// Pulls web links out of whatever a person pasted: an email, a list, text read
// from a screenshot. Pure and safe to import from client code and tests.

export const MAX_INTAKE_LINKS = 25;

const LINK = /\bhttps?:\/\/[^\s<>"'`]+|\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s<>"'`]*)?/gi;
// Punctuation a sentence or a list puts after a link, never part of it.
const TRAILING = /[.,;:!?'"”’\]}>]+$/;

/** One link as a person would recognise it, or null when it is not a web address. */
export function cleanLink(raw: string): string | null {
  let text = raw.trim();
  // A closing bracket belongs to the link only when the link opened it.
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(TRAILING, '');
    if (text.endsWith(')') && !text.includes('(')) text = text.slice(0, -1);
  }
  if (!text) return null;
  if (!/^https?:\/\//i.test(text)) text = 'https://' + text;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname.includes('.') || url.username || url.password) return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

/** The page a link points at, ignoring `www.`, a trailing slash and tracking tags. */
export function linkKey(link: string): string {
  try {
    const url = new URL(link);
    for (const name of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|mc_|ref$|igshid$)/i.test(name)) url.searchParams.delete(name);
    }
    const query = url.searchParams.toString();
    return url.hostname.replace(/^www\./, '').toLowerCase() + url.pathname.replace(/\/+$/, '') + (query ? '?' + query : '');
  } catch {
    return link.trim().toLowerCase();
  }
}

/** Every distinct link in the text, in the order written. */
export function extractLinks(text: string, max = MAX_INTAKE_LINKS): { links: string[]; more: number } {
  const seen = new Set<string>();
  const links: string[] = [];
  for (const match of text.match(LINK) ?? []) {
    const link = cleanLink(match);
    if (!link) continue;
    const key = linkKey(link);
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(link);
  }
  return { links: links.slice(0, max), more: Math.max(0, links.length - max) };
}
