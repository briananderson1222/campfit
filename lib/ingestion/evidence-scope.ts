// An extractor can quote just the value ("Orange Beach", "grades 7–9").
// Use its own clause and nearby heading so adjacent sections of a catalog
// or a second grade range on the same line don't supply the context.
export function citationContext(excerpt: string, locator: string, page?: string): string {
  const span = /^chars:(\d+)-(\d+)$/.exec(locator);
  if (!page || !span) return excerpt;
  const start = Number(span[1]), end = Number(span[2]);
  if (start >= end || end > page.length || page.slice(start, end) !== excerpt) return excerpt;
  const before = page.slice(Math.max(0, start - 400), start).split('\n');
  const boundary = /[;!?\n]|\.\s+|(?:[,|]|\band)\s*(?=(?:leaders?|counsell?ors?|campers?|[CL]ITs?)\b)/i;
  const line = before.pop() ?? '';
  const clause = (line.split(boundary).at(-1) ?? '') + excerpt + page.slice(end, end + 180).split(boundary)[0];
  if (/^\s*#{1,6}\s/.test(line + excerpt)) return clause;
  const previous = before.reverse().find(text => text.trim());
  if (previous && previous.length < 80 && (reviewHeading.test(previous) ||
    (isTrainingProgram(previous) && !/\b(?:grades?|ages?)\b/i.test(previous)))) {
    return previous + '\n' + clause;
  }
  const header = before.find(text => /^\s*#{1,6}\s/.test(text) || /:\s*$/.test(text));
  return header ? header + '\n' + clause : clause;
}

const reviewHeading = /\b(?:testimonials?|(?:parent|camper|customer|family) reviews?|what (?:our )?(?:parents|families|campers) (?:say|are saying)|(?:parent|camper) reviewer)\b/i;
const personalAccount = /\b(?:(?:my|our) (?:son|daughter|kids?|children|child) (?:loved|enjoyed|had|attended|went|learned|can't wait|can’t wait)|(?:experience|time) for (?:my|our) (?:son|daughter|child|kids?|children)|(?:we|i) (?:highly recommend|loved|would recommend))\b/i;

export function isTestimonial(text: string): boolean {
  return reviewHeading.test(text) || personalAccount.test(text);
}

export function isTrainingProgram(text: string): boolean {
  return /\b(?:leaders?|counsell?ors?)\b[\s–—-]+in[\s–—-]+training\b/i.test(text) || /\b(?:LIT|CIT)s?\b/.test(text);
}
