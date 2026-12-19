import { classifyError } from '@/lib/admin/crawl-error-kind';

/**
 * Whether a read loaded the camp's main page, from how it ended.
 *
 *  - `reached`: the page loaded. The read may still have failed later (the
 *    model's answer, matching the program), but the page is up.
 *  - `missing`: the page is gone (404 or 410).
 *  - `down`: the page did not load: a server error, no answer, a redirect loop.
 *  - `undefined`: the read says nothing about the page: it was not attempted,
 *    the site refuses automated visits (a person can still open it), the
 *    address is malformed, or one of the camp's further pages failed.
 */
export type PageReach = 'reached' | 'missing' | 'down' | undefined;

export function pageReach(error: string | null): PageReach {
  if (error === null) return 'reached';
  // One of the camp's further pages failed (traverse-fetch-extract.ts); the main page is another matter.
  if (error.includes("One of this camp's pages could not be read")) return undefined;
  const kind = classifyError(error);
  if (kind === 'MISSING_PAGE' || /^http-error:.*\bhttp 410\b/i.test(error)) return 'missing';
  if (kind === 'SERVER_ERROR' || kind === 'HTTP_ERROR' || kind === 'TIMEOUT' || kind === 'FETCH_FAILURE' || kind === 'TOO_MANY_REDIRECTS') return 'down';
  if (kind === 'EXTRACTION_FAILED' || kind === 'NO_ITEMS' || kind === 'AMBIGUOUS_MATCH' || kind === 'PROGRAM_MISMATCH'
    || kind === 'NOT_TEXT' || kind === 'JS_OR_THIN_PAGE' || kind === 'PARSE_FAILURE') return 'reached';
  return undefined;
}
