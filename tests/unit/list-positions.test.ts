import { describe, expect, it } from "vitest";
import type { ModelRuntime } from "@kontourai/relay";
import { numberingListEntries, numberListEntries } from "@/lib/ingestion/list-positions";
import { yearOnADateLine } from "@/lib/ingestion/session-year";
import { textStatesOnlyRange } from "@/lib/ingestion/session-time";
import { assembleItems } from "@/lib/ingestion/traverse-item-grouping";

const entry = (fieldPath: string, pathIndices: unknown, value: unknown = "COOKING") =>
  ({ fieldPath, pathIndices, value, excerpt: "cook up family-friendly meals" });

describe("list entries the model left unnumbered", () => {
  it("numbers single values in the order given, per program and per list", () => {
    const answer = { proposals: [
      entry("items[].name", [0], "Junior Chef"),
      entry("items[].categories[]", [0]), entry("items[].categories[]", [0], "ARTS"),
      entry("items[].categories[]", [1]), entry("items[].campTypes[]", [1], "SUMMER_DAY"),
    ] };
    const numbered = numberListEntries(answer) as typeof answer;
    expect(numbered.proposals.map(p => p.pathIndices)).toEqual([[0], [0, 0], [0, 1], [1, 0], [1, 0]]);
    expect(answer.proposals[1].pathIndices).toEqual([0]);
  });

  it("never lands on a position the model did give", () => {
    const numbered = numberListEntries({ proposals: [
      entry("items[].categories[]", [0, 0]), entry("items[].categories[]", [0], "ARTS"), entry("items[].categories[]", [0, 2], "STEM"),
      entry("items[].categories[]", [0], "MUSIC"),
    ] }) as { proposals: { pathIndices: number[] }[] };
    expect(numbered.proposals.map(p => p.pathIndices)).toEqual([[0, 0], [0, 1], [0, 2], [0, 3]]);
  });

  it("leaves a row field without its row number alone, since it could be any session's", () => {
    const answer = { proposals: [entry("items[].schedules[].startDate", [0], "2027-06-07"), entry("items[].pricing[].amount", [0], 310)] };
    expect(numberListEntries(answer)).toBe(answer);
  });

  it("returns anything that is not a list of proposals as it came", () => {
    for (const input of [null, undefined, "text", [], {}, { proposals: "none" }]) expect(numberListEntries(input)).toBe(input);
    const complete = { proposals: [entry("items[].categories[]", [0, 0]), entry("items[].categories[]", ["x"]), entry("items[].categories[]", [-1])] };
    expect(numberListEntries(complete)).toBe(complete);
  });

  it("repairs the tool answer on its way out of the model runtime", async () => {
    const runtime = {
      id: "test",
      capabilities: () => ({}),
      invoke: async () => ({ toolCalls: [{ name: "extract", input: { proposals: [entry("items[].campTypes[]", [0], "SUMMER_DAY")] } }], usage: {} }),
    } as unknown as ModelRuntime;
    const result = await numberingListEntries(runtime).invoke({} as never);
    expect((result.toolCalls[0]!.input as { proposals: { pathIndices: number[] }[] }).proposals[0].pathIndices).toEqual([0, 0]);
  });
});

describe("a date written with a two-digit year", () => {
  it("states its own year", () => {
    expect(yearOnADateLine("**Starts:** 08/09/27", "2027-08-09", "start")).toBe(true);
    expect(yearOnADateLine("**Ends:** 8/13/27", "2027-08-13", "end")).toBe(true);
  });

  it("does not lend its year to another date or another year", () => {
    expect(yearOnADateLine("**Starts:** 08/09/27", "2027-08-10", "start")).toBe(false);
    expect(yearOnADateLine("**Starts:** 08/09/27", "2026-08-09", "start")).toBe(false);
    expect(yearOnADateLine("**Starts:** 08/09", "2027-08-09", "start")).toBe(false);
  });
});

describe("a start and an end time on their own labelled lines", () => {
  it("is one time range", () => {
    expect(textStatesOnlyRange("1:00 PM", "4:00 PM", "**From:** 1:00 pm\n\n**Until:** 4:00 pm")).toBe(true);
    expect(textStatesOnlyRange("9:00 AM", "3:00 PM", "Starts: 9am\nEnds: 3pm")).toBe(true);
  });

  it("is not one when the lines say more, or run backwards", () => {
    expect(textStatesOnlyRange("1:00 PM", "4:00 PM", "From: 1:00 pm or 2:00 pm\nUntil: 4:00 pm")).toBe(false);
    expect(textStatesOnlyRange("4:00 PM", "1:00 PM", "From: 4:00 pm\nUntil: 1:00 pm")).toBe(false);
    expect(textStatesOnlyRange("1:00 PM", "4:00 PM", "From: 1:00 pm\nLunch at noon\nUntil: 4:00 pm")).toBe(false);
  });
});

describe("a page with one session written as labelled lines", () => {
  const read = (text: string) => {
    const at = (excerpt: string) => { const i = text.indexOf(excerpt); return `chars:${i}-${i + excerpt.length}`; };
    const fact = (fieldPath: string, candidateValue: unknown, excerpt: string) =>
      ({ fieldPath, pathIndices: fieldPath.includes("schedules") ? [0, 0] : [0], candidateValue, provenance: { excerpt, locator: at(excerpt) }, extractor: "test" }) as never;
    return assembleItems([
      fact("items[].name", "Dance Camp", "Dance Camp"),
      fact("items[].schedules[].startDate", "2027-08-09", "**Starts:** 08/09/27"),
      fact("items[].schedules[].endDate", "2027-08-13", "**Ends:** 08/13/27"),
      fact("items[].schedules[].startTime", "1:00 pm", "**From:** 1:00 pm"),
      fact("items[].schedules[].endTime", "4:00 pm", "**Until:** 4:00 pm"),
    ], { preparedText: text })[0]!;
  };
  const card = "# Dance Camp\n\n**Starts:** 08/09/27\n\n**Ends:** 08/13/27\n\n**From:** 1:00 pm\n\n**Until:** 4:00 pm\n";

  it("reads its dates and its hours", () => {
    expect(read(card).schedules.map(s => [s.startDate, s.endDate, s.startTime, s.endTime]))
      .toEqual([["2027-08-09", "2027-08-13", "1:00 PM", "4:00 PM"]]);
  });

  it("leaves the hours out when the page states another time as well", () => {
    expect(read(card + "\nMorning soccer runs 9:00 am - 12:00 pm.\n").schedules.map(s => [s.startDate, s.startTime, s.endTime]))
      .toEqual([["2027-08-09", null, null]]);
  });
});
