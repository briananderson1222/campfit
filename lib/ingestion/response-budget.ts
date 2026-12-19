import { recommendResponseLimit } from '@kontourai/traverse';

// Learn only is the default. Automatic and fixed ceilings are opt-in.
export const budgets = [-1, 0, 2048, 4096, 8192, 16384] as const;
// The limit is only a stop for an answer that runs away. The model does not
// aim under it, and an answer it cuts off is paid for and thrown away. So a
// page with no history of its own starts with the most room there is.
//
// Measured on 59 reviewed pages with the standard model (Dec 17-18, 2026,
// /admin/crawls/evals): starting at 4,096 cut off 4 answers, 8,192 cut off 3
// of the first 28, and 16,384 cut off none, for about 8% more tokens a page.
// An ordinary one-program page still answers in about 1,900 to 2,500 tokens.
export const largestLimit = 16384;
export const standardLimit = largestLimit;
export const retryLimit = largestLimit;
// What a page's own history can move its limit between. Three complete reads
// that used little step it down one; a cut-off steps it up.
const steps = [4096, 8192, largestLimit] as const;
// A page whose answer is cut off even with that much room is dense: a price
// grid, a catalogue. It is read again in parts of this many characters, so
// each part gets an answer of its own. Small enough that a grid goes one
// section to a request: at 3,000 a twelve-program grid still lost programs.
export const smallerPartSize = 1200;
// A page read in parts is a dozen answers. Sent one at a time they outlast
// the time one read is given, so several go at once. More at once does not
// make it much faster: the slowest part sets the time. Eleven parts of one
// price grid took 190 seconds four at a time, 185 six at a time and 221 all
// at once (Dec 18, 2026). So a read in parts is also given longer, up to
// what the crawl has left.
export const partsAtOnce = 6;
export const readTimeMs = 150_000;
export const readInPartsTimeMs = 300_000;
export type Attempt = {
  model: string;
  limit: number;
  focused: boolean;
  mode: 'learn' | 'auto' | 'fixed' | 'environment';
  calls: number;
  cutoffs: number;
  reported: number;
  tokens: number;
  peak: number;
  errors: number;
  /** Input tokens the provider reported, summed over the calls. Absent on reads logged before it was recorded. */
  input?: number;
  /** Input tokens the provider served from its cache, billed at a lower price and reported apart from `input`. Absent when it did not say. */
  cached?: number;
  /** Input tokens the provider wrote to its cache. Absent when it did not say. */
  cacheWrites?: number;
  recommendation?: number;
  /** Smaller limits tried first in the same read, each cut off. Their calls and tokens are counted in this attempt. */
  raisedFrom?: number[];
  /** Set when the page was read in parts of this many characters: its whole answer was cut off at the largest limit, or did not come in time. */
  partSize?: number;
  /** Set when the read ran out of time before the model had answered. */
  timedOut?: boolean;
};
export type Sample = { url: string; budget: Attempt };

// Newest first. Compare the same model, page and schema. An error, an
// ambiguous name or missing telemetry is never evidence for spending more.
export function responseLimit(history: Sample[], url: string, model: string, focused: boolean) {
  const previous = history
    .filter((s) => s.url === url && s.budget.model === model && s.budget.focused === focused && s.budget.calls > 0)
    .map((s) => s.budget);
  // No read of this page with this model and schema: nothing says it is small.
  if (!previous.length) return focused ? retryLimit : standardLimit;
  return recommendResponseLimit(steps, previous.map(s => ({ ...s, manual: s.mode === 'fixed' || s.mode === 'environment' })));
}

/**
 * The part size to start a page at, or nothing to read it whole. A page is
 * read in parts from the start when its last read was, or when its last
 * whole-page answer did not come in the time a read is given. Asking for the
 * whole page again would spend minutes and a full answer on nothing.
 */
export function partsFor(history: Sample[], url: string, model: string, focused: boolean): number | undefined {
  const last = history.find((s) => s.url === url && s.budget.model === model && s.budget.focused === focused && s.budget.calls > 0)?.budget;
  return last && (last.partSize || last.timedOut) ? smallerPartSize : undefined;
}

export function summarizeBudgets(history: Sample[]) {
  const grouped = new Map<string, Attempt>();
  for (const { budget } of history) {
    const key = JSON.stringify([budget.model, budget.limit, budget.focused, budget.mode]);
    const row = grouped.get(key) ?? {
      ...budget,
      calls: 0,
      cutoffs: 0,
      reported: 0,
      tokens: 0,
      peak: 0,
      errors: 0,
      recommendation: undefined,
    };
    for (const metric of ['calls', 'cutoffs', 'reported', 'tokens', 'errors'] as const)
      row[metric] += budget[metric];
    row.peak = Math.max(row.peak, budget.peak);
    grouped.set(key, row);
  }
  return [...grouped.values()];
}

// Count each page once per model and extraction profile, even if a shared
// provider page was read repeatedly. Return no source identifiers to clients.
export function budgetSuggestions(history: Sample[]) {
  const groups = new Map<string, Sample[]>();
  for (const sample of history) {
    const { url, budget } = sample;
    if (!url || !budget.calls) continue;
    const key = JSON.stringify([url, budget.model, budget.focused]);
    const group = groups.get(key) ?? [];
    group.push(sample);
    groups.set(key, group);
  }
  const changes = new Map<string, { model: string; focused: boolean; from: number; to: number; pages: number }>();
  for (const group of groups.values()) {
    const {
      url,
      budget: { model, focused, limit: from, cutoffs },
    } = group[0];
    const to = responseLimit(group, url, model, focused);
    if (to === from || (cutoffs && to < from)) continue;
    const key = JSON.stringify([model, focused, from, to]);
    const change = changes.get(key) ?? { model, focused, from, to, pages: 0 };
    change.pages++;
    changes.set(key, change);
  }
  return [...changes.values()];
}
