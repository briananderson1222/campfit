/**
 * more-pages-input.ts — what a person may enter as a camp's further source
 * pages (`Camp.morePages`). Kept free of server-only imports: the camp editor
 * runs the same check in the browser before it saves. How a crawl reads the
 * pages is in lib/ingestion/source-pages.ts.
 */
export const MAX_MORE_PAGES = 3;

/** The same page, whatever the "www." or closing slash. A fragment is never sent to the site, so it names no other page. */
export function pageKey(address: string): string {
  const url = URL.parse(address);
  return url ? url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/+$/, "") + url.search : address;
}

/**
 * A listing's further pages from what a person typed or pasted: one link per
 * line. Blank lines and repeats are dropped. Undefined when a line is not a
 * full http(s) address, there are more than three, or one is the main page.
 */
export function morePagesInput(value: unknown, mainPage?: string | null): string[] | undefined {
  const lines = Array.isArray(value) ? value : typeof value === "string" ? value.split(/\r?\n/) : value == null ? [] : undefined;
  if (!lines) return undefined;
  const main = mainPage ? pageKey(mainPage) : undefined;
  const pages: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (typeof line !== "string") return undefined;
    const text = line.trim();
    if (!text) continue;
    const url = /\s/.test(text) || !/^https?:\/\//i.test(text) ? null : URL.parse(text);
    if (!url || url.username || url.password || text.length > 2000) return undefined;
    const key = pageKey(text);
    if (key === main) return undefined;
    if (seen.has(key)) continue;
    seen.add(key);
    pages.push(text.replace(/#.*$/, ""));
  }
  return pages.length > MAX_MORE_PAGES ? undefined : pages;
}
