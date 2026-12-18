// What a model call costs in US dollars: the tokens the provider reported for
// it, times the provider's published price for the model.
//
// A provider bills three kinds of token at three prices. Answer tokens cost
// the most. Input is the request: the instructions, the field list and the
// page text. The part of the input the provider has seen before (the
// instructions and field list, the same on every read) is billed at the lower
// cached price and reported apart from the rest.
//
// These are list prices, checked on the date below against the provider's own
// price page. They are not read from a bill. When a price changes, change it
// here; a model with no entry is shown in tokens only.

/** US dollars per million tokens. */
export type Price = { input: number; cached: number; output: number };

export const PRICES_CHECKED = '2026-12-18';

const PRICES: Record<string, Price> = {
  'glm-5.4': { input: 1.4, cached: 0.26, output: 4.4 },
  'glm-5.2': { input: 1.4, cached: 0.26, output: 4.4 },
  'glm-4.6': { input: 0.6, cached: 0.11, output: 2.2 },
};

export function priceOf(model: string | null | undefined): Price | null {
  return (model && PRICES[model.trim().toLowerCase()]) || null;
}

/** The tokens one read used, as the crawl log records them. */
export type ReadTokens = {
  model?: string | null;
  /** Answer tokens. */
  output: number;
  /** Input tokens billed at the full price. Null on reads logged before it was recorded. */
  input?: number | null;
  /** Input tokens served from the provider's cache. Null when the provider did not report them. */
  cached?: number | null;
  /** Input tokens written to the provider's cache, billed as ordinary input. */
  cacheWrites?: number | null;
};

/** Dollars for one read, or null when the model has no price on file. A count that was not recorded adds nothing. */
export function readCost(read: ReadTokens): number | null {
  const price = priceOf(read.model);
  if (!price) return null;
  return (
    read.output * price.output +
    ((read.input ?? 0) + (read.cacheWrites ?? 0)) * price.input +
    (read.cached ?? 0) * price.cached
  ) / 1e6;
}

/** "1.6¢" under ten cents, "42¢" under a dollar, "$12.40" from there. */
export function formatCost(usd: number) {
  if (usd <= 0) return '$0';
  if (usd < 0.1) return (usd * 100).toFixed(1) + '¢';
  if (usd < 0.995) return Math.round(usd * 100) + '¢';
  return '$' + usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
