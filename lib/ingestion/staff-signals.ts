import { load } from 'cheerio';

/**
 * Category flags only. Callers store these labels and nothing else: no names,
 * numbers, addresses, snippets or page text leave this function.
 */
export const STAFF_SIGNALS = ['director', 'contact', 'ratio', 'qualifications'] as const;
export type StaffSignal = (typeof STAFF_SIGNALS)[number];

// Page chrome, forms and quoted voices are not statements about camp staff.
const NOISE =
  'script,style,noscript,template,iframe,svg,nav,header,footer,aside,form,blockquote,q,[hidden],[aria-hidden=true],' +
  '[role=navigation],[role=banner],[role=contentinfo],[role=dialog]';
const NOISE_CLASS = /testimonial|\breviews?\b|quote|footer|cookie|newsletter|subscribe|popup|modal|banner|sidebar/i;
const BLOCKS = 'br,p,div,li,td,th,dd,dt,h1,h2,h3,h4,h5,h6,section,article,tr';

const ROLE = String.raw`(?:[Cc]amp|[Pp]rogram|[Ss]ummer [Cc]amp|[Yy]outh [Pp]rograms?|[Dd]ay [Cc]amp)\s+(?:[Dd]irector|[Cc]oordinator)`;
// Capitalized words that open a heading or title rather than a name.
const STOP = String.raw`(?:Meet|Our|The|Your|Contact|About|Summer|Day|Camp|Program|Youth|Assistant|Associate|Email|Call|Questions|Director|Coordinator|Staff|Team|Senior|Head|Executive|Welcome|Hello|Hi|From|With|And|Open|Position|Job|Training|Application|Wanted|Needed|Week)\b`;
const WORD = String.raw`(?!${STOP})\p{Lu}(?:\p{Ll}+|['’]\p{Lu}\p{Ll}+)(?:[-'’]?\p{Lu}\p{Ll}+)?`;
const NAME = String.raw`${WORD}(?:\s+[A-Z]\.)?\s+${WORD}(?:\s+${WORD})?`;
const NAMED_ROLE = new RegExp(
  String.raw`(?:${ROLE}\s*(?:[:,–—-]\s*|\s+is\s+|\s+)${NAME})|(?:${NAME}\s*(?:[,:|–—-]|\bis\b|\bserves as\b)?\s*(?:our\s+|the\s+)?${ROLE})`,
  'u',
);

const PHONE = /(?:\(\d{3}\)\s*|\b\d{3}[-.\s])\d{3}[-.]\d{4}\b/;
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/;
const CONTACT_LABEL = /\b(?:phone|tel|call|e-?mail|contact)\b/i;
const PROGRAM = /\b(?:camps?|programs?|director|registration)\b/i;

const RATIO_WORD = /\bratios?\b/i;
const RATIO_NUMBERS = /(?<![\d:.])(?:1\s*(?::|to)\s*([2-9]|[1-3]\d)|([2-9]|[1-3]\d)\s*(?::|to)\s*1)(?![\d:.])(?!\s*(?:am|pm|a\.m|p\.m)\b)/i;
const RATIO_PHRASE =
  /\b(?:one|1)\s+(?:staff(?:\s+member)?|counselor|counsellor|adult|instructor|coach|leader|teacher)\s+(?:for|per|to)\s+(?:every\s+)?(?:[2-9]|[1-3]\d)\s+(?:campers|children|kids|students|participants|youth)\b/i;
const TIME = /\b\d{1,2}:\d{2}\s*(?:am|pm|a\.m|p\.m)?\b/i;

const CREDENTIAL = /\b(?:CPR|AED|first[- ]aid|lifeguard[- ]certified|background[- ]check(?:ed|s)?|Red Cross certified)\b/i;
const STAFF = /\b(?:staff|counselors?|counsellors?|instructors?|coaches|coach|leaders?|directors?|employees|team members?)\b/i;
// Hiring notices, classes taught to campers and homestay screening are not staff facts.
const HIRING = /\bhiring\b|\bapply\b|applicants?|\bjobs?\b|employment|careers?|positions?|\bwanted\b|\bopenings?\b/i;
const NOT_STAFF_FACT =
  /\bhost famil|homestay|\bcourses?\b|\bclass(?:es)?\b|\blearn|\bteach|\btaught|\bearn\b|babysit|campers will|kids will/i;
const TESTIMONIAL = /^["“]|\b(?:my|our) (?:son|daughter|kids?|children|child)\b/i;

function lines(html: string) {
  const $ = load(html);
  $(NOISE).remove();
  $('[class],[id]')
    .filter((_, el) => NOISE_CLASS.test(($(el).attr('class') ?? '') + ' ' + ($(el).attr('id') ?? '')))
    .remove();
  $(BLOCKS).append('\n');
  return $('body')
    .text()
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 3 && line.length <= 300 && !TESTIMONIAL.test(line));
}

export function staffSignals(html: string): StaffSignal[] {
  const found = new Set<StaffSignal>();
  for (const line of lines(html.slice(0, 2_000_000))) {
    if (HIRING.test(line)) continue;
    if (NAMED_ROLE.test(line.normalize('NFC'))) found.add('director');
    if (CONTACT_LABEL.test(line) && PROGRAM.test(line) && (PHONE.test(line) || EMAIL.test(line)))
      found.add('contact');
    if (
      RATIO_PHRASE.test(line) ||
      (RATIO_WORD.test(line) && RATIO_NUMBERS.test(line) && !TIME.test(line.replace(RATIO_NUMBERS, '')))
    )
      found.add('ratio');
    if (CREDENTIAL.test(line) && STAFF.test(line) && !NOT_STAFF_FACT.test(line)) found.add('qualifications');
  }
  return STAFF_SIGNALS.filter((s) => found.has(s));
}
