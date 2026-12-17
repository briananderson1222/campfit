import { load } from 'cheerio';
import { denverDate } from '../types';

// Traverse leaves page chrome out of the text a model reads: banners,
// sidebars, forms, footers and blocks made mostly of links. A provider
// sometimes puts its dates there. This finds dated phrases a visitor can see
// that the model was never given, so staff are told instead of seeing a
// session list that looks complete. It reads no dates into a listing. It
// only names what to go and look at.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\\.?';
const DAY = '\\d{1,2}(?:st|nd|rd|th)?';
// "June 14-18, 2027", "June 28 – July 2, 2027", "January 4th, 2027"
const DATED = new RegExp(`\\b(${MONTH}) +(${DAY})(?: *[-–—] *(?:${MONTH} +)?${DAY})?,? +(20\\d\\d)\\b`, 'gi');

/** Markdown markers, dash styles and spacing removed, so the same words compare equal in both texts. */
const flat = (text: string) =>
  text
    .replace(/\\(?=[-*_.#[\]()])/g, '')
    .replace(/[*_]/g, '')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, '')
    .toLowerCase();

/**
 * Dated phrases on the page, today or later, that `preparedText` (the text
 * the extraction read) does not contain. At most eight, in page order.
 */
export function unreadDates(html: string, preparedText: string, now = new Date()): string[] {
  const $ = load(html);
  // A footer's dates are copyright lines and event feeds, and a menu's are
  // links. A header outside the main content is the site's own banner.
  $('script,style,noscript,template,nav,footer,[hidden],[aria-hidden="true"]').remove();
  $('header').not('main header, [role="main"] header, article header').remove();
  $('br,span,a').append(' ');
  // A date and a year in neighbouring blocks are not one phrase.
  $('p,div,li,td,th,tr,h1,h2,h3,h4,h5,h6,section').append(' | ');
  const visible = $('body').text().replace(/\s+/g, ' ');
  const read = flat(preparedText);
  const today = denverDate(now);
  const found = new Set<string>();
  for (const match of visible.matchAll(DATED)) {
    const month = MONTHS.indexOf(match[1].slice(0, 3).toLowerCase());
    const day = `${match[3]}-${String(month + 1).padStart(2, '0')}-${String(parseInt(match[2], 10)).padStart(2, '0')}`;
    // A range that began before today is kept while it could still be running.
    if (month < 0 || day < today.slice(0, 8) + '01') continue;
    const phrase = match[0].trim();
    if (!read.includes(flat(phrase))) found.add(phrase);
  }
  return [...found].slice(0, 8);
}

/** One crawl-log line naming the dated phrases the extraction never read. */
export function unreadDatesNote(dates: readonly string[]): string {
  const shown = dates.slice(0, 3).map((date) => `“${date}”`).join(', ');
  const more = dates.length > 3 ? ` and ${dates.length - 3} more` : '';
  return `The page mentions ${shown}${more} in a part of the page the crawler leaves out, such as a banner, sidebar, form or list of links. No session here comes from that text. Compare the provider page.`;
}
