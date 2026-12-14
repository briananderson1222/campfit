// Learn only is the default. Automatic and fixed ceilings are opt-in.
export const budgets = [-1, 0, 2048, 4096, 8192, 16384] as const;
export const standardLimit = 2048;
export const retryLimit = 4096;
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
  recommendation?: number;
};
export type Sample = { url: string; budget: Attempt };

// Newest first. Compare the same model, page and schema. An error, an
// ambiguous name or missing telemetry is never evidence for spending more.
export function responseLimit(history: Sample[], url: string, model: string, focused: boolean) {
  const floor = focused ? retryLimit : standardLimit;
  const previous = history
    .filter((s) => s.url === url && s.budget.model === model && s.budget.focused === focused && s.budget.calls > 0)
    .map((s) => s.budget);
  const last = previous[0];
  if (!last || last.limit <= 0 || !budgets.some((n) => n === last.limit)) return floor;
  const current = Math.min(8192, Math.max(floor, last.limit));
  if (last.cutoffs) return Math.min(8192, Math.max(floor, last.limit * 2));
  // Returning to automatic must not keep an arbitrary manual ceiling.
  // Retain enough room for a measured successful response, if available.
  if (last.mode === 'fixed' || last.mode === 'environment') {
    if (last.errors || last.reported !== last.calls || !last.peak) return floor;
    return [floor, 4096, 8192].find((n) => n >= last.peak) ?? 8192;
  }
  const stable = previous.slice(0, 3);
  const lower =
    stable.length === 3 &&
    stable.every(
      (s) =>
        !s.errors &&
        !s.cutoffs &&
        s.limit === last.limit &&
        s.reported === s.calls &&
        s.peak > 0 &&
        s.peak <= current * 0.4,
    );
  return lower ? Math.max(floor, current / 2) : current;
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
