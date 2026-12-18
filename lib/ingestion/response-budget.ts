import { recommendResponseLimit } from '@kontourai/traverse';

// Learn only is the default. Automatic and fixed ceilings are opt-in.
export const budgets = [-1, 0, 2048, 4096, 8192, 16384] as const;
// A full read of an ordinary one-program page answers in about 1,900 to
// 2,500 tokens. Starting at 2,048 cut off 15 of 42 standard reads in one
// day of production runs (Dec 17, 2026), and a cut-off answer is paid for
// and thrown away. 2,048 stays available as a fixed setting.
export const standardLimit = 4096;
export const retryLimit = 4096;
// The limit is only a stop for an answer that runs away. The model does not
// aim under it, and an answer it cuts off is unusable. A read that is cut off
// asks again at once with this much room (crawl-pipeline.ts).
export const largestLimit = 16384;
// A page whose answer is cut off even with that much room is dense: a price
// grid, a catalogue. It is read again in parts of this many characters, so
// each part gets an answer of its own. Small enough that a grid goes one
// section to a request: at 3,000 a twelve-program grid still lost programs.
export const smallerPartSize = 1200;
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
  recommendation?: number;
  /** Smaller limits tried first in the same read, each cut off. Their calls and tokens are counted in this attempt. */
  raisedFrom?: number[];
  /** Set when the page was read in parts of this many characters after its whole answer was cut off at the largest limit. */
  partSize?: number;
};
export type Sample = { url: string; budget: Attempt };

// Newest first. Compare the same model, page and schema. An error, an
// ambiguous name or missing telemetry is never evidence for spending more.
export function responseLimit(history: Sample[], url: string, model: string, focused: boolean) {
  const previous = history
    .filter((s) => s.url === url && s.budget.model === model && s.budget.focused === focused && s.budget.calls > 0)
    .map((s) => s.budget);
  return recommendResponseLimit(
    focused ? [retryLimit, 8192, largestLimit] : [standardLimit, 8192, largestLimit],
    previous.map(s => ({ ...s, manual: s.mode === 'fixed' || s.mode === 'environment' })),
  );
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
