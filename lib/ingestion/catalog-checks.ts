import { load } from 'cheerio';
import { bookingPage, discoveryRoot, numberedWeeks } from './date-links';

// Only public, read-only pages. In particular, a Google Forms view is a
// different endpoint from the one that submits answers.
export function publicScheduleLink(link: string) {
  return !!(
    bookingPage(link) ||
    discoveryRoot(link) === link ||
    /^https:\/\/docs\.google\.com\/forms\/d\/e\/[A-Za-z0-9_-]{12,160}\/viewform(?:\?usp=(?:header|sf_link))?$/.test(
      link,
    )
  );
}

export function datedBooking(link: string, year: number) {
  const url = URL.parse(link);
  if (!url) return;
  for (const [key, value] of url.searchParams) {
    if (!/^(?:date|startdate|enddate|sessiondate|year|season)$/i.test(key)) continue;
    const digits =
      /^(20\d\d)(?:-\d\d-\d\d)?$/.exec(value)?.[1] ??
      /^\d{1,2}[/-]\d{1,2}[/-]((?:20)?\d\d)$/.exec(value)?.[1];
    if (!digits) continue;
    const season = Number(digits.length === 2 ? '20' + digits : digits);
    if (season < year) return season;
  }
}

const month = ['may', 'jun', 'jul', 'aug', 'sep'];
const range =
  /^(May|June?|July?|Aug(?:ust)?|Sep(?:tember)?) +(\d{1,2})\s*[-–—]\s*(?:(May|June?|July?|Aug(?:ust)?|Sep(?:tember)?) +)?(\d{1,2})\b(.*)$/i;
function day(year: number, name: string, d: string) {
  const m = month.indexOf(name.slice(0, 3).toLowerCase()) + 4;
  const date = new Date(Date.UTC(year, m, Number(d)));
  return date.getUTCMonth() === m ? date.toISOString().slice(0, 10) : null;
}

// Review hints only. Require a dated heading for form options, or the
// existing numbered-week reader's explicit season. Never guess from today.
export function advertisedWeeks(html: string, year: number): string[] {
  const $ = load(html);
  $('script,style,noscript,template,nav,footer,[hidden]').remove();
  const heading = $('title,h1,[role=heading]')
    .slice(0, 4)
    .map((_, el) => $(el).text())
    .get()
    .join(' ');
  const years = new Set(heading.match(/\b20\d\d\b/g));
  const choices: string[] = [];
  if (years.size === 1 && years.has(String(year)) && /\bcamps?\b/i.test(heading)) {
    $('option,label,[role=checkbox],[role=radio],[role=option]')
      .slice(0, 200)
      .each((_, el) => {
        const text = ($(el).attr('aria-label') || $(el).text()).trim().replace(/\s+/g, ' ');
        if (text.length < 100 && !/\b(?:cancelled|canceled|closed|no camp)\b/i.test(text)) choices.push(text);
      });
  }
  $('br,p,div,li').append(' ');
  const grid = numberedWeeks($('body').text().replace(/\s+/g, ' '), year);
  if (grid && !grid.flags.length) choices.push(...grid.ranges);
  const dates = new Set<string>();
  for (const text of choices) {
    const m = range.exec(text);
    if (!m || (m[5].match(/\b20\d\d\b/g) ?? []).some((y) => Number(y) !== year)) continue;
    const from = day(year, m[1], m[2]),
      to = day(year, m[3] || m[1], m[4]);
    if (!from || !to) continue;
    const days = (Date.parse(to) - Date.parse(from)) / 86400000;
    if (days >= 1 && days <= 6) dates.add(from + '/' + to);
  }
  return [...dates].sort().slice(0, 32);
}

export function unlistedWeeks(advertised: string[], listed: string[]) {
  // A shared calendar may describe different programs. Only compare a
  // series that already overlaps at least two distinct saved weeks.
  const saved = new Set(listed);
  const unique = [...new Set(advertised)];
  if (unique.filter((d) => saved.has(d)).length < 2) return [];
  return unique.filter((d) => !saved.has(d));
}
