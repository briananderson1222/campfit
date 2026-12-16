/**
 * Helpers for scripts whose output lands in public GitHub Actions logs.
 *
 * The repository is public, so its Actions logs are public. Publish only
 * aggregate counts and fixed category names. Never publish slugs, camp
 * names, identifiers, deterministic hashes of identifiers, URLs, proposal
 * values, provider text, operator inputs or raw backend errors. Detailed
 * diagnostics stay in the database (CrawlRun logs, admin pages) and in
 * local runs, where `publicCi()` is false.
 *
 * See docs/public-workflow-privacy.md.
 */

export const publicCi = () => process.env.GITHUB_ACTIONS === 'true';

type Writer = (...args: unknown[]) => void;

/**
 * In public CI, keep one writer for deliberate aggregate lines and silence
 * every other console method so library logs (URLs, camp names, raw errors)
 * cannot reach the job log. Locally, everything still prints.
 */
export function enterPublicReporting(): Writer {
  const write: Writer = console.log.bind(console);
  if (publicCi()) {
    const quiet = () => {};
    console.log = console.info = console.warn = console.error = console.debug = quiet;
  }
  return write;
}

// Error codes are published only from explicit lists, never by shape: an
// upper-case string can still be a provider name, a slug or a secret.

/** Codes this application throws (scripts/, lib/admin/, lib/ingestion/). */
export const APPLICATION_ERROR_CODES = [
  'INVALID_REFRESH_SELECTION',
  'INVALID_CUTOFF_OPERATION',
  'INVALID_CUTOFF_BATCH',
  'INVALID_DISCOVERY_TARGETS',
  'NO_MATCHING_CUTOFFS',
  'CUTOFF_RETRY_CHANGED',
  'DATE_RETRY_CHANGED',
  'SETUP_RETRY_CHANGED',
  'SNAPSHOT_STORAGE_REQUIRED',
  'CRAWL_SETUP_STORAGE',
  'CRAWL_SETUP_MODEL',
  'CRAWL_SETUP_CREDENTIALS',
  'CRAWL_SETUP_SETTINGS',
  'MISSING_ENV',
] as const;

/** Generic Node, DNS, TLS and fetch (undici) network failures. */
export const NETWORK_ERROR_CODES = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EPIPE',
  'EPROTO',
  'ABORT_ERR',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_ABORTED',
] as const;

// Postgres SQLSTATE: a documented two-character class plus a three-character
// subclass (https://www.postgresql.org/docs/current/errcodes-appendix.html).
const SQLSTATE_CLASSES = [
  '00', '01', '02', '03', '08', '09', '0A', '0B', '0F', '0L', '0P', '0Z', '20', '21', '22', '23', '24', '25',
  '26', '27', '28', '2B', '2D', '2F', '34', '38', '39', '3B', '3D', '3F', '40', '42', '44', '53', '54', '55',
  '57', '58', '72', 'F0', 'HV', 'P0', 'XX',
];
const SQLSTATE = new RegExp(`^(?:${SQLSTATE_CLASSES.join('|')})[0-9A-Z]{3}$`);
const KNOWN_CODES: ReadonlySet<string> = new Set([...APPLICATION_ERROR_CODES, ...NETWORK_ERROR_CODES]);

/**
 * A bounded error code that is safe to print publicly. Messages are never
 * returned. Only codes on the application or network lists, or a Postgres
 * SQLSTATE, pass. Anything else, including other upper-case values, becomes
 * `unknown`.
 */
export function publicErrorCode(error: unknown): string {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  if (typeof code === 'string' && (KNOWN_CODES.has(code) || SQLSTATE.test(code))) return code;
  return 'unknown';
}

/** Map any value onto a fixed vocabulary. Unknown values collapse to `other`. */
export function fixedCategory<T extends string>(value: unknown, allowed: readonly T[], fallback = 'other'): T | string {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Count fixed categories. Empty values are skipped, unknown ones become `other`. */
export function countCategories(values: Iterable<unknown>, allowed: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) {
    if (value === null || value === undefined || value === '' || value === false) continue;
    const key = fixedCategory(value, allowed);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/**
 * Count each dimension separately. Joining several dimensions into one key
 * can single out a record when a combination has a count of one, so public
 * output only shows the marginal totals.
 */
export function marginalCounts(rows: Iterable<Record<string, string>>): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const row of rows)
    for (const [dimension, value] of Object.entries(row)) {
      const counts = (out[dimension] ??= {});
      counts[value] = (counts[value] ?? 0) + 1;
    }
  return out;
}

// Date-read and capture vocabularies (lib/ingestion/date-discovery.ts and
// Traverse's FetchErrorKind). Stored rows can predate a vocabulary change,
// so anything else is reported as `other`.
export const DATE_READ_ERRORS = [
  'missing',
  'restricted',
  'rate-limit',
  'temporary',
  'unreadable',
  'redirect',
  'browser',
  'robots-denied',
  'robots-unavailable',
  'size',
  'timeout',
  'policy',
  'dns',
  'network',
  'program-changed',
  'http-error',
  'invalid-url',
  'invalid-config',
  'too-many-redirects',
] as const;

export const DATE_HOLDS = [
  'Recheck changed or past evidence',
  'Finish review',
  'Fix name',
  'Check source',
  'Review program or dates first',
  'Check provider link',
  'Source blocked',
] as const;

export type PublicIngestionEntry = {
  ok: boolean;
  itemsFound: number;
  itemsRouted: number;
  errors: unknown[];
  partialRead?: string;
  rendered?: unknown;
  shellDetected?: unknown;
  embeddedStateAvailable?: unknown;
};

/**
 * Aggregate source sweep totals for public CI. Source keys and URLs are
 * repository configuration, but per-source rows still pair a provider with
 * its failures and item counts, so only totals are published.
 */
export function publicIngestionSummary(
  report: PublicIngestionEntry[],
  summary: { failedSources: number; totalSources: number; shouldExitNonZero: boolean; thresholdRatio: number },
) {
  return {
    sources: summary.totalSources,
    failed: summary.failedSources,
    partial: report.filter((r) => r.ok && r.partialRead).length,
    withErrors: report.filter((r) => r.errors.length > 0).length,
    itemsFound: report.reduce((sum, r) => sum + r.itemsFound, 0),
    itemsRouted: report.reduce((sum, r) => sum + r.itemsRouted, 0),
    rendered: report.filter((r) => r.rendered !== undefined && r.rendered !== false).length,
    shellDetected: report.filter((r) => r.shellDetected).length,
    embeddedState: report.filter((r) => r.embeddedStateAvailable !== undefined).length,
    thresholdPercent: Math.round(summary.thresholdRatio * 100),
    failedRun: summary.shouldExitNonZero,
  };
}

// Inspection outcomes (scripts/inspect-dates.ts and inspect-sources.ts).
export const DATE_INSPECTION_REASONS = [
  'additions',
  'match',
  'pending',
  'redirect',
  'document',
  'partial',
  'empty',
  'capture',
  'city',
  'venue index',
  'schedule',
  'ineligible',
] as const;

export const SOURCE_READ_FAILURES = [
  'redirect',
  'temporary',
  'restricted',
  'missing',
  'robots-denied',
  'browser',
  'size',
  'timeout',
  'rate-limit',
  'policy',
  'dns',
] as const;

export const SOURCE_INSPECTION_REASONS = ['readable', 'unreadable', ...SOURCE_READ_FAILURES] as const;

/**
 * Per-selection inspection output. Locally, each selection prints a detail
 * line with its position, reason and counts. In public CI the selection is
 * the operator's private camp list, so positions, per-record details and
 * capture traces are dropped and only totals per fixed reason are printed.
 */
export function inspectionReport(label: string, reasons: readonly string[], write: Writer, isPublic = publicCi()) {
  const counts: Record<string, number> = {};
  let inspected = 0;
  return {
    /** False in public CI. Gate optional detail (such as capture traces) on it. */
    detailed: !isPublic,
    record(position: number, reason: string, detail: Record<string, unknown> = {}) {
      inspected += 1;
      const key = fixedCategory(reason, reasons);
      counts[key] = (counts[key] ?? 0) + 1;
      if (!isPublic) write(label, JSON.stringify({ position, reason, ...detail }));
    },
    finish() {
      write(`${label} totals`, JSON.stringify({ inspected, reasons: counts }));
    },
  };
}
