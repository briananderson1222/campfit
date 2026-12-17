// A model sometimes cites the section heading ("2027 Summer Camp Dates") for
// every session under it. The dates are right, but ten sessions then share
// one name and one quote, and a reviewer cannot see which line says what.
//
// Each such session is given the one line of the page that states its own
// days. Only a line that names the start month and day, and the end day
// after it, counts, and only when exactly one line does. The heading stays
// with the session as the source of its year.

const MONTHS = [
  ['january', 'jan'], ['february', 'feb'], ['march', 'mar'], ['april', 'apr'], ['may'], ['june', 'jun'],
  ['july', 'jul'], ['august', 'aug'], ['september', 'sept', 'sep'], ['october', 'oct'], ['november', 'nov'], ['december', 'dec'],
];
const ORDINAL = '(?:st|nd|rd|th)?';
const monthDay = (month: number, day: number) => `\\b(?:${MONTHS[month - 1]!.join('|')})\\.?\\s+0?${day}${ORDINAL}(?!\\d)`;

// Markdown markers and odd spaces removed, one character for one, so an
// offset into this text is the same offset into the page.
const flat = (line: string) => line.replace(/[*_`\\]/g, ' ').replace(/[  -   　]/g, ' ').toLowerCase();

export interface OwnLine {
  excerpt: string;
  locator: string;
}

/** The one line of `page` that states this session's start day and, after it, its end day. */
export function ownDateLine(page: string, startDate: string, endDate: string | null): OwnLine | undefined {
  const [, startMonth, startDay] = startDate.slice(0, 10).split('-').map(Number);
  const [, endMonth, endDay] = (endDate ?? startDate).slice(0, 10).split('-').map(Number);
  if (![startMonth, endMonth].every((month) => month! >= 1 && month! <= 12) || ![startDay, endDay].every((day) => day! >= 1 && day! <= 31)) return;
  const start = new RegExp(monthDay(startMonth!, startDay!), 'i');
  // "June 7-12" names the end by its day alone. "June 28 - July 2" names its month.
  const end = new RegExp(endMonth === startMonth ? `(?<!\\d)0?${endDay}${ORDINAL}(?!\\d)` : monthDay(endMonth!, endDay!), 'i');
  let found: OwnLine | undefined;
  let offset = 0;
  for (const line of page.split('\n')) {
    const text = flat(line);
    const at = start.exec(text);
    const single = startDate.slice(0, 10) === (endDate ?? startDate).slice(0, 10);
    if (at && (single || end.test(text.slice(at.index + at[0].length)))) {
      if (found) return;
      const lead = line.length - line.trimStart().length;
      const excerpt = line.trim();
      found = { excerpt, locator: `chars:${offset + lead}-${offset + lead + excerpt.length}` };
    }
    offset += line.length + 1;
  }
  return found;
}
