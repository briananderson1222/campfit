/**
 * A part of a page answered in words instead of the extraction form is a
 * part not read. The model was told to fill the form; asked once more with
 * the same text, it usually does. On a price grid read in parts, two of
 * eleven parts came back this way (ranchcamp.org/dnr, Dec 18, 2026), and
 * their programs' rates were lost with them.
 *
 * Only an answer with no form at all is asked again. A form cut short or
 * filled wrongly has its own handling. Both answers are paid for, so the
 * tokens of the one not kept are added to the one that is.
 */
import type { ExtractionProvider } from "@kontourai/traverse";

export const ASKED_AGAIN = "A part was answered without the extraction form. Asked once more.";

export function askingAgainWhenUnanswered(provider: ExtractionProvider): ExtractionProvider {
  // Batches are left out: every part goes through extract, and so is asked again.
  return {
    name: provider.name,
    ...(provider.capabilities ? { capabilities: provider.capabilities } : {}),
    async extract(input) {
      const first = await provider.extract(input);
      if (first.missingToolCall !== true || input.signal?.aborted) return first;
      const second = await provider.extract(input);
      const spent = (first.raw?.tokensUsed ?? 0) + (second.raw?.tokensUsed ?? 0);
      return {
        ...second,
        raw: { ...second.raw, ...(spent ? { tokensUsed: spent } : {}) },
        warnings: [...(second.warnings ?? []), ASKED_AGAIN],
      };
    },
  };
}
