/**
 * page-openings.ts — where each of a listing's pages sits in the text read.
 *
 * A listing read from several pages is one record (source-pages.ts): each
 * further page follows the main page under a line that opens it. This module
 * only reads that text. It imports nothing, so the year rule and the browser
 * can use it.
 */

/** The line that opens page `number` (2, 3, 4) in the text the model reads. Plain words only, so preparing the text leaves it as written. */
export const pageOpening = (number: number) => `Source page ${number} for this listing`;

// "Source page 2" is not found inside "Source page 21".
const opening = (number: number | string) => new RegExp(`^.*${pageOpening(0).replace("0", String(number))}(?!\\d).*$`, "gm");

/**
 * Where each further page starts in the prepared text, in order. Undefined
 * when a page's opening line is missing, out of order, or written more than
 * once (a page may print the same words itself): nothing is then attributed
 * to a page by position.
 */
export function pageStarts(preparedText: string | undefined, count: number): number[] | undefined {
  if (!preparedText || count <= 0) return undefined;
  const starts: number[] = [];
  for (let number = 2; number < count + 2; number++) {
    const found = [...preparedText.matchAll(opening(number))];
    const at = found[0]?.index;
    if (found.length !== 1 || at === undefined || at <= (starts.at(-1) ?? -1)) return undefined;
    starts.push(at);
  }
  return starts;
}

/** Which page a position in the prepared text is on: 0 for the main page, 1 for the first further page. */
export function pageAt(starts: readonly number[], position: number): number {
  let page = 0;
  for (const start of starts) if (position >= start) page++;
  return page;
}

/** Where a page after the first starts inside `text`: the start of every opening line that has text before it. */
export function pageCuts(text: string): number[] {
  return [...text.matchAll(opening("\\d+"))].map(found => found.index).filter(at => text.slice(0, at).trim().length > 0);
}

/** The page `position` is on: from its opening line (or the start of the text) to the next page's opening line (or the end). */
export function pageSpan(text: string, position: number): { start: number; end: number } {
  const cuts = pageCuts(text);
  return { start: cuts.findLast(cut => cut <= position) ?? 0, end: cuts.find(cut => cut > position) ?? text.length };
}
