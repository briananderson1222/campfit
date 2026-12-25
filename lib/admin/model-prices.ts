// What a model call costs in US dollars: the tokens the provider reported for
// it, times the provider's published price for the model.
//
// A provider bills three kinds of token at three prices. Answer tokens cost
// the most. Input is the request: the instructions, the field list and the
// page text. The part of the input the provider has seen before (the
// instructions and field list, the same on every read) is billed at the lower
// cached price and reported apart from the rest.
//
// The list prices and the date they were checked are in @kontourai/directory,
// which other sites use too. They are not read from a bill. A model with no
// entry there is shown in tokens only.
import { modelPrice } from '@kontourai/directory';

export { formatCost, pricesChecked as PRICES_CHECKED } from '@kontourai/directory';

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
  const price = modelPrice(read.model);
  if (!price) return null;
  return (
    read.output * price.output +
    ((read.input ?? 0) + (read.cacheWrites ?? 0)) * price.input +
    (read.cached ?? 0) * (price.cacheRead ?? price.input)
  ) / 1e6;
}
