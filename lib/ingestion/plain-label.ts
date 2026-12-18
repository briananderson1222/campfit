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

/**
 * What to call a session. Its cited line is usually a fair name ("Week 2:
 * June 14-18", "Session 1A"). A form field is not: "Starts: 08/09/27" names
 * nothing and repeats, in digits, the dates shown beside it. Such a session
 * is named for its month instead.
 */
export function sessionLabel(excerpt: string, startDate: string | null | undefined): string {
  const label = plainLabel(excerpt);
  const month = /^\d{4}-(\d{2})-\d{2}/.exec(startDate ?? "")?.[1];
  return month && FORM_DATES_ONLY.test(label) ? `${MONTHS[Number(month) - 1]} session` : label;
}

