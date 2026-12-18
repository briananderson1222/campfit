import type { ModelRuntime } from "@kontourai/relay";

// A model sometimes names the program a list entry belongs to and leaves out
// the entry's place in the list: `items[].categories[]` with `pathIndices: [1]`
// instead of `[1, 0]`. Traverse drops the entry as malformed, and CampFit then
// refuses the whole read, because a dropped row can leave a list that looks
// complete and is not (traverse-item-indices.ts). A page with twenty sessions
// was thrown away over two category entries.
//
// For a list of single values the missing number carries no information. Each
// entry is one value, so its place is simply the order the model gave them in.
// Fill it in. A list of rows is different: `items[].schedules[].startDate`
// without a row number could belong to any session, and stays refused.

/** A field path whose last part is a list of single values, such as `items[].categories[]`. */
function singleValueList(path: unknown): path is string {
  return typeof path === "string" && /^[A-Za-z]+\[\]\.[A-Za-z]+\[\]$/.test(path);
}

/** The tool answer with missing single-value list positions filled in by order. Anything else is returned as it came. */
export function numberListEntries(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const proposals = (input as { proposals?: unknown }).proposals;
  if (!Array.isArray(proposals)) return input;
  // Positions the model did give, so a filled-in one never lands on them.
  const taken = new Map<string, Set<number>>();
  const key = (path: string, item: number) => `${path} ${item}`;
  for (const entry of proposals) {
    const { fieldPath, pathIndices } = (entry ?? {}) as { fieldPath?: unknown; pathIndices?: unknown };
    if (!singleValueList(fieldPath) || !Array.isArray(pathIndices) || pathIndices.length !== 2) continue;
    const [item, position] = pathIndices;
    if (!Number.isSafeInteger(item) || !Number.isSafeInteger(position)) continue;
    const used = taken.get(key(fieldPath, item)) ?? new Set<number>();
    used.add(position);
    taken.set(key(fieldPath, item), used);
  }
  let changed = false;
  const numbered = proposals.map((entry) => {
    const { fieldPath, pathIndices } = (entry ?? {}) as { fieldPath?: unknown; pathIndices?: unknown };
    if (!singleValueList(fieldPath) || !Array.isArray(pathIndices) || pathIndices.length !== 1) return entry;
    const [item] = pathIndices;
    if (!Number.isSafeInteger(item) || item < 0) return entry;
    const used = taken.get(key(fieldPath, item)) ?? new Set<number>();
    let position = 0;
    while (used.has(position)) position++;
    used.add(position);
    taken.set(key(fieldPath, item), used);
    changed = true;
    return { ...(entry as object), pathIndices: [item, position] };
  });
  return changed ? { ...(input as object), proposals: numbered } : input;
}

/** A runtime whose tool answers have single-value list positions filled in before they are read. */
export function numberingListEntries(runtime: ModelRuntime): ModelRuntime {
  return {
    id: runtime.id,
    capabilities: () => runtime.capabilities(),
    ...(runtime.invokeBatch ? { invokeBatch: runtime.invokeBatch.bind(runtime) } : {}),
    async invoke(request, options) {
      const result = await runtime.invoke(request, options);
      if (!result.toolCalls?.length) return result;
      return { ...result, toolCalls: result.toolCalls.map((call) => ({ ...call, input: numberListEntries(call.input) })) };
    },
  };
}
