/**
 * A list row's display label: its cited excerpt with the Markdown the page
 * preparation added taken out (`**First Session:** June 6th` reads
 * `First Session: June 6th`, `Week 2 \- June 14-19` reads
 * `Week 2 - June 14-19`). The excerpt itself stays verbatim wherever a
 * citation check needs it.
 */
export function plainLabel(excerpt: string): string {
  return excerpt
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w_])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1$2")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    // Page preparation escapes punctuation Markdown would read as syntax
    // ("Week 2 \\- June 14-19"). A family should never see the backslash.
    .replace(/\\([\\`*_{}[\]()#+\-.!>|~&])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const FORM_DATE = String.raw`(?:starts?|begins?|ends?|from|until|to|first day|last day|start date|end date)\s*:?\s*\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?`;
const FORM_DATES_ONLY = new RegExp(`^(?:${FORM_DATE}\\s*)+$`, "i");

const MONTH_WORD = String.raw`(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)`;
const MONTH_DAY = String.raw`${MONTH_WORD}\.?\s+\d{1,2}`;
// "Session 1June 21–25, 2027": two cells of a table read as one line.
const NAME_THEN_DATES = new RegExp(String.raw`^(.*?[A-Za-z0-9)])(?=${MONTH_DAY}\b)`);
// "June 7-11 or June 21-25, 2027": one line for several sessions.
const WEEKDAY = String.raw`(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\.?,?\s+)?`;
const SEVERAL_RANGES = new RegExp(String.raw`${MONTH_DAY}.*?(?:\b(?:or|and)\b|[&;])\s*${WEEKDAY}${MONTH_DAY}`, "i");

/** "June 7–11", "June 28 – July 2", "June 7": a session's own dates in words. */
function datesInWords(startDate: string, endDate: string | null | undefined): string | undefined {
  const start = /^\d{4}-(\d{2})-(\d{2})/.exec(startDate);
  if (!start) return undefined;
  const end = /^\d{4}-(\d{2})-(\d{2})/.exec(endDate ?? "");
  const day = (found: RegExpExecArray) => `${MONTHS[Number(found[1]) - 1]} ${Number(found[2])}`;
  if (!end || end[0] === start[0]) return day(start);
  return end[1] === start[1] ? `${day(start)}–${Number(end[2])}` : `${day(start)} – ${day(end)}`;
}

/**
 * What to call a session. Its cited line is usually a fair name ("Week 2:
 * June 14-18", "Session 1A"). Three kinds of line are not:
 *
 *  - A form field. "Starts: 08/09/27" names nothing and repeats, in digits,
 *    the dates shown beside it. The session is named for its month.
 *  - A name run into its dates. "Session 1June 21–25, 2027" is two cells of
 *    a table read as one line. The session keeps the name, "Session 1".
 *  - A line for several sessions. "Dates: June 7-11 or June 21-25, 2027"
 *    would name two sessions alike. Each is named for its own dates.
 */
export function sessionLabel(excerpt: string, startDate: string | null | undefined, endDate?: string | null): string {
  const label = plainLabel(excerpt);
  const month = /^\d{4}-(\d{2})-\d{2}/.exec(startDate ?? "")?.[1];
  if (month && FORM_DATES_ONLY.test(label)) return `${MONTHS[Number(month) - 1]} session`;
  if (!month) return label;
  if (SEVERAL_RANGES.test(label)) return datesInWords(startDate!, endDate) ?? label;
  const name = NAME_THEN_DATES.exec(label)?.[1];
  return name ?? label;
}

// Only strip a trailing date or range. A track, venue, time or other
// qualifier must survive comparison even on an otherwise identical week.
const CALENDAR_DAY = String.raw`(?:${MONTH_DAY}(?:st|nd|rd|th)?(?:,?\s+20\d\d)?|\d{1,2}/\d{1,2}(?:/\d{2,4})?|20\d\d-\d\d-\d\d)`;
const DATE_SUFFIX = new RegExp(
  String.raw`(?:^|[\s:–—-]+)\*?${CALENDAR_DAY}(?:\s*(?:[-–—]|to|through)\s*(?:${CALENDAR_DAY}|\d{1,2}(?:st|nd|rd|th)?(?:,?\s+20\d\d)?))?\s*(?:\(\d-day camp week\))?$`, "i",
);

/** Empty means just the dates. "Week 01: June 1–4" and "Week 1" match. */
export function sessionTitle(label: string): string {
  const text = plainLabel(label).toLowerCase();
  if (MONTHS.some(month => text === month.toLowerCase() + " session")) return "";
  const title = text.replace(DATE_SUFFIX, "").trim();
  if (text !== title && /^(?:20\d\d\s+)?(?:program\s+|camp\s+|session\s+)?dates?$/.test(title)) return "";
  return title.replace(/^(week|session)\s+0+(\d+)$/, "$1 $2");
}

export function lessSpecificName(current: unknown, incoming: unknown): boolean {
  if (typeof current !== "string" || typeof incoming !== "string") return false;
  const words = (name: string) => plainLabel(name).toLowerCase()
    .replace(/\b20\d\d\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const stored = words(current);
  const next = words(incoming);
  if (!stored || !next || next === stored) return false;
  if (/^(?:summer |day |overnight |summer day )?camps?$/.test(next)) return true;
  if (` ${stored} `.includes(` ${next} `)) return true;
  // A yearly theme after a colon does not identify the existing site.
  const site = stored.indexOf(" at ");
  return site > 0 && incoming.includes(":") && words(incoming.split(":")[0]) === stored.slice(0, site);
}
