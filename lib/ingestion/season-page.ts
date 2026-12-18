/**
 * season-page.ts — a camp page saved under an earlier year's address.
 *
 * Providers publish each summer on a page of its own: "/summer-camps-2025",
 * then "/summer-camps-2027". A listing keeps the address it was given, so it
 * goes on reading the old page, which never changes, while this summer's
 * dates sit one address away.
 *
 * When the saved address names one earlier year in its path, the same
 * address for this season is asked for once, under the same rules as any
 * page. If the site has it and the page's own title or heading states this
 * season's year, the crawl log names it for staff. Nothing is read from it
 * and the listing's address is never changed here.
 */
import { pageIdentity } from "./page-identity";

/** How far back a saved address may be: an older page says little about where this year's is. */
const MAX_YEARS_BACK = 3;

/** The same address for `season`, when `url` names exactly one earlier year in its path. */
export function seasonAddress(url: string, season: number): string | undefined {
  const address = URL.parse(url);
  if (!address) return undefined;
  const years = [...address.pathname.matchAll(/(?<!\d)20\d{2}(?!\d)/g)];
  if (years.length !== 1) return undefined;
  const year = Number(years[0]![0]);
  if (year >= season || season - year > MAX_YEARS_BACK) return undefined;
  address.pathname = address.pathname.slice(0, years[0]!.index) + season + address.pathname.slice(years[0]!.index! + 4);
  address.hash = "";
  return address.href;
}

/** Whether a fetched page calls itself this season's: its title or main heading states the year. */
export function isSeasonPage(html: string, season: number): boolean {
  const { title, heading } = pageIdentity(html);
  return [title, heading].some(name => !!name && new RegExp(`(?<!\\d)${season}(?!\\d)`).test(name));
}
