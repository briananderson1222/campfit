/**
 * pages-apart.ts — each page of a listing is read on its own.
 *
 * A listing's pages are stored and checked as one record (source-pages.ts),
 * and the text is cut into parts by size. A part can therefore hold the end
 * of one page and the start of the next. Read together, the model treats two
 * pages as one: it joins a session on the dates page to a program on the main
 * page, or names nothing at all. Read alone, the same dates page gives every
 * session with its fee.
 *
 * So a part that crosses a page's opening line is asked as separate
 * questions, one per page, and the answers are put back together: the second
 * page's programs are numbered after the first's, and each quote stays on the
 * page it was read from.
 */
import { enumerateExactOccurrences, type ExtractionProposal, type ExtractionProvider, type ProviderExtractionOutput } from "@kontourai/traverse";
import { pageCuts } from "./page-openings";

const ITEM = /^items\[(\d*)\]/;

function itemOf(proposal: ExtractionProposal): number | undefined {
  const path = ITEM.exec(proposal.fieldPath);
  if (!path) return undefined;
  if (path[1] !== "") return Number(path[1]);
  const first = proposal.pathIndices?.[0];
  return Number.isInteger(first) ? first : undefined;
}

function renumbered(proposal: ExtractionProposal, by: number): ExtractionProposal {
  const path = ITEM.exec(proposal.fieldPath);
  if (!path || !by) return proposal;
  if (path[1] !== "") return { ...proposal, fieldPath: `items[${Number(path[1]) + by}]${proposal.fieldPath.slice(path[0].length)}` };
  const [first, ...rest] = proposal.pathIndices ?? [];
  return Number.isInteger(first) ? { ...proposal, pathIndices: [first! + by, ...rest] } : proposal;
}

/** Wrap a provider so a part of the text that holds more than one page is read one page at a time. */
export function readingPagesApart(provider: ExtractionProvider): ExtractionProvider {
  return {
    name: provider.name,
    ...(provider.capabilities ? { capabilities: provider.capabilities } : {}),
    async extract(input) {
      const cuts = pageCuts(input.content);
      if (!cuts.length) return provider.extract(input);
      const edges = [0, ...cuts, input.content.length];
      const answers: ProviderExtractionOutput[] = [];
      const proposals: ExtractionProposal[] = [];
      let items = 0;
      for (let index = 0; index + 1 < edges.length; index++) {
        const start = edges[index]!;
        const text = input.content.slice(start, edges[index + 1]!);
        if (!text.trim()) continue;
        const answer = await provider.extract({ ...input, content: text });
        answers.push(answer);
        const own = Array.isArray(answer.proposals) ? answer.proposals : [];
        let last = -1;
        for (const proposal of own) {
          const item = itemOf(proposal);
          if (item !== undefined) last = Math.max(last, item);
          const quote = proposal.provenance?.excerpt;
          // The same words may be on an earlier page. Point at the ones on this page.
          const before = start > 0 && typeof quote === "string" && quote
            ? enumerateExactOccurrences(input.content, quote).filter(found => found.start < start).length : 0;
          const hint = Number.isInteger(proposal.occurrenceHint) && proposal.occurrenceHint! >= 1 ? proposal.occurrenceHint! : 1;
          proposals.push({ ...renumbered(proposal, items), ...(before ? { occurrenceHint: before + hint } : {}) });
        }
        items += last + 1;
      }
      const first = answers[0];
      if (!first) return provider.extract(input);
      const tokens = answers.map(answer => answer.raw?.tokensUsed).filter((used): used is number => typeof used === "number");
      const warnings = answers.flatMap(answer => answer.warnings ?? []);
      const malformed = answers.map(answer => answer.malformedToolItems).filter(count => count !== undefined);
      const flag = (name: "truncated" | "missingToolCall" | "unusable") =>
        answers.every(answer => answer[name] === undefined) ? {} : { [name]: answers.some(answer => answer[name] === true) };
      return {
        proposals,
        raw: { ...first.raw, response: answers.map(answer => answer.raw?.response ?? "").join("\n"), ...(tokens.length ? { tokensUsed: tokens.reduce((sum, used) => sum + used, 0) } : {}) },
        ...(warnings.length ? { warnings } : {}),
        // A page cut short or left unanswered is a part not fully read.
        ...flag("truncated"), ...flag("missingToolCall"), ...flag("unusable"),
        ...(malformed.length ? { malformedToolItems: { dropped: malformed.reduce((sum, count) => sum + count.dropped, 0), total: malformed.reduce((sum, count) => sum + count.total, 0) } } : {}),
      };
    },
  };
}
