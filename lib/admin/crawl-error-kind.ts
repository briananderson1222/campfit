/**
 * Error-vocabulary parity (traverse-recrawl-cutover plan, Task 2.2 / AC9):
 * two error vocabularies now reach this table:
 *
 *  1. LEGACY hand-rolled extractor strings (from the pre-migration per-camp
 *     extraction module, deleted in Wave 3 — see the migration doc for its
 *     retired name) — kept verbatim below so historical failure rows (crawl
 *     runs from before this migration) still classify correctly. Do not
 *     remove these even though the module that produced them is gone — the
 *     STRINGS persisted in `CrawlRun.errorLog`/`campLog` outlive the code
 *     that produced them.
 *  2. TRAVERSE's structured `FetchErrorKind` vocabulary
 *     (`node_modules/@kontourai/traverse/dist/src/fetch/types.d.ts`), which
 *     `traverse-pipeline.ts:401` formats as `` `${kind}: ${message}` ``, plus
 *     `traverse-recrawl-adapter.ts`'s own `traverse-recrawl:<reason>:` item-
 *     selection-failure strings (`no-items` / `ambiguous-multi-item`) and
 *     this route's own `traverse-recrawl:provider-unavailable:` (surfaced by
 *     `crawl-pipeline.ts` when the datum-resolved extraction provider itself
 *     fails to resolve, e.g. a missing API key — AC13's operational-readiness
 *     gap made visible here instead of silently no-oping).
 */
export function classifyError(error: string) {
  // Lookout wraps fetch errors during checks and extraction errors during baseline replay.
  const lower = error.toLowerCase().replace(/^lookout-(?:baseline|check:forage):/, '');
  if (lower.startsWith('review-preserved:')) return 'REVIEW_PRESERVED';
  // A hosted run that ran out of time before this listing (crawl-pipeline.ts, OUT_OF_TIME).
  if (lower.startsWith('not-attempted:')) return 'NOT_ATTEMPTED';

  // ── traverse-recrawl-adapter.ts / crawl-pipeline.ts's own tagged strings ──
  // (`traverse-recrawl:<reason>: ...`) — checked first since they're the most
  // specific/unambiguous prefix.
  if (lower.startsWith('traverse-recrawl:program-mismatch:')) return 'PROGRAM_MISMATCH';
  if (lower.startsWith('traverse-recrawl:no-items')) return 'NO_ITEMS';
  if (lower.startsWith('traverse-recrawl:ambiguous-multi-item')) return 'AMBIGUOUS_MATCH';
  if (lower.startsWith('traverse-recrawl:provider-unavailable')) return 'CONFIG_ERROR';

  // ── traverse's FetchErrorKind vocabulary (`${kind}: ${message}`) ──────────
  if (lower.startsWith('http-error:')) {
    const status = Number(lower.match(/http (\d{3})/)?.[1] ?? NaN);
    if (status === 404) return 'MISSING_PAGE';
    if (status === 401 || status === 403 || status === 429) return 'BLOCKED';
    // A picture, a scanned PDF or a download (pdf-page.ts).
    if (status === 415) return 'NOT_TEXT';
    if (status >= 500) return 'SERVER_ERROR';
    return 'HTTP_ERROR';
  }
  if (lower.startsWith('invalid-url:')) return 'INVALID_URL';
  if (lower.startsWith('invalid-config:') && lower.includes('renderimpl')) return 'BROWSER_REQUIRED';
  if (lower.startsWith('invalid-config:')) return 'CONFIG_ERROR';
  if (lower.startsWith('robots-denied:')) return 'ROBOTS_BLOCKED';
  if (lower.startsWith('timeout:')) return 'TIMEOUT';
  if (lower.startsWith('too-many-redirects:')) return 'TOO_MANY_REDIRECTS';
  if (lower.startsWith('no-snapshot:')) return 'NO_SNAPSHOT';
  if (lower.startsWith('network:')) return 'FETCH_FAILURE';

  // ── legacy hand-rolled extractor strings (kept: historical rows) ─────────
  if (lower.includes('http 404')) return 'MISSING_PAGE';
  if (lower.includes('http 403')) return 'BLOCKED';
  if (lower.includes('http 500') || lower.includes('http 502') || lower.includes('http 503') || lower.includes('http 522')) return 'SERVER_ERROR';
  if (lower.includes('page text too short')) return 'JS_OR_THIN_PAGE';
  if (lower.includes('parse error')) return 'PARSE_FAILURE';
  if (lower.includes('fetch failed')) return 'FETCH_FAILURE';

  if (lower.includes('no dispatched chunk') || lower.includes('no usable answer')) return 'EXTRACTION_FAILED';
  return 'OTHER';
}

export const crawlResultLabels: Record<ReturnType<typeof classifyError>, string> = {
  MISSING_PAGE: 'Missing page',
  BLOCKED: 'Blocked',
  NOT_TEXT: 'File with no text',
  ROBOTS_BLOCKED: 'Automated visits disallowed',
  JS_OR_THIN_PAGE: 'Little page content',
  SERVER_ERROR: 'Server error',
  HTTP_ERROR: 'Other HTTP error',
  TOO_MANY_REDIRECTS: 'Too many redirects',
  TIMEOUT: 'Timeout',
  INVALID_URL: 'Invalid URL',
  REVIEW_PRESERVED: 'Review preserved',
  NOT_ATTEMPTED: 'Not reached',
  EXTRACTION_FAILED: 'Unusable model response',
  BROWSER_REQUIRED: 'Browser required',
  CONFIG_ERROR: 'Configuration error',
  NO_SNAPSHOT: 'No snapshot',
  NO_ITEMS: 'No programs found',
  PROGRAM_MISMATCH: 'Wrong program or season',
  AMBIGUOUS_MATCH: 'Ambiguous match',
  PARSE_FAILURE: 'Parse failure',
  FETCH_FAILURE: 'Fetch failure',
  OTHER: 'Other',
};

// Use a finite vocabulary in reports. Historic errors can include camp
// names, external links or text supplied by a provider.
export function failureReason(error: string) {
  switch (classifyError(error)) {
    case 'CONFIG_ERROR':
      if (/unknown role|unknown provider|not offered by any configured provider/i.test(error)) return 'Missing model configuration';
      if (/environment variable .* is not set|missing_env/i.test(error)) return 'Missing model credentials';
      if (/^traverse-recrawl:provider-unavailable:/i.test(error)) return 'Crawl setup unavailable';
      return 'Other configuration error';
    case 'EXTRACTION_FAILED':
      if (/ran out of time/i.test(error)) return 'Model timed out';
      if (/reached its length limit/i.test(error)) return 'Model output cut short';
      if (/did not submit the requested fields/i.test(error)) return 'Missing model fields';
      return 'Other extraction failure';
    case 'AMBIGUOUS_MATCH':
      if (/crawler combined \d+ programs/i.test(error)) return 'Combined programs';
      if (/and 0 name-matched/i.test(error)) return 'No matching program name';
      if (/and (?:[2-9]|\d{2,}) name-matched/i.test(error)) return 'Repeated program name';
      return 'Unclear program heading';
    default:
      return null;
  }
}
