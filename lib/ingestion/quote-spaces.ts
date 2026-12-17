import type { ExtractionProvider, ProviderExtractionOutput } from "@kontourai/traverse";

// A page often joins words with a non-breaking space ("June 7-12") or hides
// a zero-width one inside them. The model quotes such text with ordinary
// spaces, the citation check compares exactly, and the fact is dropped: a
// camp's first week, its price. The quote is still the page's own words.
//
// Find the page's exact text for such a quote and cite that instead. Only
// the kind of space may differ. Every other character, and every line break,
// must match, and the page text is never changed.
const SPACES = " \\t\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000";
const HIDDEN = "\\u200b\\u200c\\u200d\\u2060\\ufeff\\u00ad";
const hidden = new RegExp(`[${HIDDEN}]`, "g");
const space = new RegExp(`[${SPACES}]`);
const MAX_QUOTE = 2000;

/** Whether a page has any character a model is likely to quote as an ordinary space, or leave out. */
export function hasOddSpaces(page: string): boolean {
  return new RegExp(`[${SPACES.replace(" \\t", "")}${HIDDEN}]`).test(page);
}

/** The page's exact text for a quote that differs only in its spaces, or undefined. */
export function pageTextForQuote(page: string, quote: string): string | undefined {
  const wanted = quote.replace(hidden, "").trim();
  if (!wanted || wanted.length > MAX_QUOTE) return;
  let pattern = "";
  for (let i = 0; i < wanted.length; i++) {
    const char = wanted[i]!;
    if (space.test(char)) {
      while (i + 1 < wanted.length && space.test(wanted[i + 1]!)) i++;
      pattern += `[${SPACES}${HIDDEN}]+`;
    } else {
      pattern += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + `[${HIDDEN}]*`;
    }
  }
  const found = new RegExp(pattern, "u").exec(page)?.[0];
  // Trailing hidden characters are not part of the quote.
  return found?.replace(new RegExp(`[${HIDDEN}]+$`), "") || undefined;
}

function repair(output: ProviderExtractionOutput, page: string): ProviderExtractionOutput {
  let repaired = 0;
  const proposals = output.proposals.map((proposal) => {
    const quote = proposal.provenance?.excerpt;
    if (typeof quote !== "string" || !quote.trim() || page.includes(quote.trim())) return proposal;
    const exact = pageTextForQuote(page, quote);
    if (!exact) return proposal;
    repaired++;
    return { ...proposal, provenance: { ...proposal.provenance, excerpt: exact } };
  });
  if (!repaired) return output;
  return {
    ...output,
    proposals,
    warnings: [...(output.warnings ?? []), `cited the page's own text for ${repaired} quote(s) that differed only in non-breaking or hidden spaces`],
  };
}

/** Wrap a provider so quotes that differ from the page only in their spaces are cited exactly. */
export function citingExactSpaces(provider: ExtractionProvider): ExtractionProvider {
  const batch = provider.extractBatch?.bind(provider);
  return {
    ...provider,
    name: provider.name,
    async extract(input) {
      return repair(await provider.extract(input), input.content);
    },
    ...(batch ? {
      async extractBatch(inputs) {
        const outcomes = await batch(inputs);
        return outcomes.map((outcome, index) =>
          outcome.status === "fulfilled" ? { ...outcome, value: repair(outcome.value, inputs[index]!.content) } : outcome);
      },
    } : {}),
  };
}
