/**
 * repeated-link.ts — a link that is one of several under the same words.
 *
 * A table of sessions has "Register Now" on every row, each going to its own
 * session's sign-up. The first of them came back as the camp's registration
 * link, which would send a family to one session's form whichever week they
 * wanted. When the page gives several different addresses under the same link
 * text, none of them is the camp's one registration page.
 */

const LINK_RE = /\[([^\]\n]{1,120})\]\((https?:\/\/[^)\s]+)\)/g;

function words(text: string): string {
  return text.replace(/[*_`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * The link text an address sits under on the page, and how many different
 * addresses share that text. Null when the page text is unknown or the
 * address is not a link in it.
 */
export function addressesUnderSameText(url: string, preparedText: string | undefined): { text: string; addresses: number } | null {
  if (!preparedText) return null;
  const links = [...preparedText.matchAll(LINK_RE)].map((match) => ({ text: match[1]!, key: words(match[1]!), url: match[2]! }));
  const own = links.find((link) => link.url === url && link.key);
  if (!own) return null;
  return { text: own.text.replace(/[*_`]/g, "").trim(), addresses: new Set(links.filter((link) => link.key === own.key).map((link) => link.url)).size };
}
