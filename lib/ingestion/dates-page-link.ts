import { load } from "cheerio";

// A camp's own page often says what the camp is, and keeps its sessions and
// fees on a page of their own, linked from the menu as "Dates & Rates". The
// crawler reads one page per listing, so those sessions are never read unless
// someone notices the link. This finds it. Nothing here reads the other page
// or changes a listing: the provider link is only ever changed by a person.

/** "Dates & Rates", "2027 Dates and Tuition", "Rates & Dates", "Session Dates and Fees". */
const DATES = "(?:session\\s+|camp\\s+|summer\\s+)?dates";
const COSTS = "(?:rates|tuition|fees|prices|pricing|costs?)";
const LABEL = new RegExp(`^(?:(?:19|20)\\d\\d\\s+)?(?:${DATES}\\s*(?:&|and|\\+|/|,)\\s*${COSTS}|${COSTS}\\s*(?:&|and|\\+|/|,)\\s*${DATES})(?:\\s+(?:19|20)\\d\\d)?$`, "i");

export interface DatesPageLink { url: string; label: string }

/**
 * The page a site keeps its dates and rates on, when `html` links to exactly
 * one, on the same site, other than `pageUrl` itself. Null otherwise: two
 * different pages with that label would be a guess.
 */
export function datesPageLink(html: string | undefined | null, pageUrl: string): DatesPageLink | null {
  if (!html || typeof html !== "string") return null;
  let page: URL;
  try { page = new URL(pageUrl); } catch { return null; }
  const key = (url: URL) => url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/+$/, "");
  const found = new Map<string, DatesPageLink>();
  try {
    const $ = load(html);
    $("a[href]").each((_, element) => {
      const label = $(element).text().replace(/\s+/g, " ").trim();
      if (!LABEL.test(label)) return;
      const target = URL.parse($(element).attr("href") ?? "", page);
      if (!target || !/^https?:$/.test(target.protocol) || target.username || target.password) return;
      if (target.hostname.replace(/^www\./, "") !== page.hostname.replace(/^www\./, "")) return;
      target.hash = "";
      if (key(target) === key(page)) return;
      if (!found.has(key(target))) found.set(key(target), { url: target.href, label });
    });
  } catch {
    return null;
  }
  return found.size === 1 ? [...found.values()][0]! : null;
}
