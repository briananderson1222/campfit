import type { ExtractionProvider, ProviderExtractionOutput } from "@kontourai/traverse";

// The model is asked to quote the prepared page text exactly. It often does
// not. A page joins words with a non-breaking space and the model writes an
// ordinary one. The prepared text marks bold as `**Week 1**`, escapes a dash
// as `\-` and writes a link as `[Register](https://…)`, and the model quotes
// the words alone. The citation check compares exactly, so the fact is
// dropped: a camp's weeks, its price.
//
// The words are still the page's own. Find them on the page and cite the
// page's exact text instead. Formatting and spacing may differ. Every letter,
// digit and other mark must match, in order and with nothing between. The
// page text is never changed, so a citation stays an exact slice of it.
const SPACE = /[\s   -   　]/;
const HIDDEN = /[​‌‍⁠﻿­]/;
const ESCAPABLE = /[\\`*_{}[\]()#+\-.!>|~&]/;
const WORD = /[\p{L}\p{N}]/u;
const LINK = /!?\[([^\]\n]*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"\n]*")?\)/g;
const MAX_QUOTE = 2000;
const MIN_WORD_CHARACTERS = 3;

/** Whether a page has any character a model is likely to quote as an ordinary space, or leave out. */
export function hasOddSpaces(page: string): boolean {
  return /[   -‍  ⁠　﻿­]/.test(page);
}

type Words = { plain: string; at: number[]; kept: Uint8Array };

// The text's words without Markdown syntax or odd spacing. `at[i]` is where
// the i-th character of `plain` sits in `text`, and `kept` marks those places.
function wordsOnly(text: string): Words {
  const syntax = new Uint8Array(text.length);
  for (const link of text.matchAll(LINK)) {
    const open = link.index + (link[0].startsWith("!") ? 1 : 0);
    const close = open + 1 + link[1]!.length;
    for (let i = link.index; i <= open; i++) syntax[i] = 1;
    for (let i = close; i < link.index + link[0].length; i++) syntax[i] = 1;
  }
  for (const marker of text.matchAll(/^[ \t]*(?:#{1,6}|[-*+]|\d{1,3}[.)])[ \t]+/gm)) {
    for (let i = marker.index; i < marker.index + marker[0].length; i++) syntax[i] = 1;
  }
  let plain = "";
  const at: number[] = [];
  const kept = new Uint8Array(text.length);
  const keep = (char: string, i: number) => { plain += char; at.push(i); kept[i] = 1; };
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (syntax[i] || HIDDEN.test(char)) continue;
    if (char === "\\" && ESCAPABLE.test(text[i + 1] ?? "")) continue;
    if (char === "*" || char === "`" || char === "~") continue;
    // An underscore is emphasis at the edge of a word, and part of a name inside one.
    if (char === "_" && !(WORD.test(text[i - 1] ?? "") && WORD.test(text[i + 1] ?? ""))) continue;
    if (SPACE.test(char)) {
      if (plain && !plain.endsWith(" ")) keep(" ", i);
      continue;
    }
    keep(char, i);
  }
  return { plain, at, kept };
}

/**
 * The page's exact text for a quote that matches it word for word but not in
 * its formatting or spacing. Undefined when the words are not on the page, or
 * are there in differently formatted copies that cannot be told apart.
 */
export function pageTextForQuote(page: string, quote: string, words = wordsOnly(page)): string | undefined {
  const wanted = wordsOnly(quote).plain.trim();
  if (wanted.length > MAX_QUOTE || wanted.replace(/[^\p{L}\p{N}]/gu, "").length < MIN_WORD_CHARACTERS) return;
  const found = new Set<string>();
  for (let from = words.plain.indexOf(wanted); from !== -1; from = words.plain.indexOf(wanted, from + 1)) {
    let start = words.at[from]!;
    let end = words.at[from + wanted.length - 1]! + 1;
    // Take the formatting that touches the words: `**`, `[` and `](…)`, an escape.
    const wraps = (i: number) => !words.kept[i] && !SPACE.test(page[i]!) && !HIDDEN.test(page[i]!);
    while (start > 0 && wraps(start - 1)) start--;
    while (end < page.length && wraps(end)) end++;
    found.add(page.slice(start, end));
    if (found.size > 1) return;
  }
  return found.values().next().value;
}

function repair(output: ProviderExtractionOutput, page: string): ProviderExtractionOutput {
  let repaired = 0;
  let words: Words | undefined;
  const proposals = output.proposals.map((proposal) => {
    const quote = proposal.provenance?.excerpt;
    if (typeof quote !== "string" || !quote.trim() || page.includes(quote.trim())) return proposal;
    const exact = pageTextForQuote(page, quote, words ??= wordsOnly(page));
    if (!exact) return proposal;
    repaired++;
    return { ...proposal, provenance: { ...proposal.provenance, excerpt: exact } };
  });
  if (!repaired) return output;
  return {
    ...output,
    proposals,
    warnings: [...(output.warnings ?? []), `cited the page's own text for ${repaired} quote(s) that differed only in formatting or spacing`],
  };
}

/** Wrap a provider so a quote that matches the page word for word is cited as the page's exact text. */
export function citingPageText(provider: ExtractionProvider): ExtractionProvider {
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
