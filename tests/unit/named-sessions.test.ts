/**
 * A dates page the model reads as one item per session ("Session 1A",
 * "Session 1B"): each session keeps its own grades, its fees are named by
 * their tier, and a fee list that would leave a session without its own fees
 * is not proposed.
 */
import type { ExtractionProposal } from "@kontourai/traverse";
import { describe, expect, it } from "vitest";
import { assembleItems, type AssembledItem } from "@/lib/ingestion/traverse-item-grouping";
import { combineOwnPageItems, sessionFeesLeftOut } from "@/lib/ingestion/traverse-recrawl-adapter";
import type { Camp } from "@/lib/types";

const fact = (index: number, fieldPath: string, value: unknown, excerpt: string, row?: number): ExtractionProposal => ({
  fieldPath, pathIndices: row === undefined ? [index] : [index, row], candidateValue: value,
  provenance: { excerpt, locator: "chars:20-40" }, extractor: "test",
  producedBy: { model: "fixture", requestDigest: `sha256:${"a".repeat(64)}` },
});

function sessionItem(index: number, name: string, start: string, end: string, grades: [number, number], fees: [number, string][]) {
  return [
    fact(index, "items[].name", name, name),
    fact(index, "items[].schedules[].startDate", start, `${start} - ${end}`, 0),
    fact(index, "items[].schedules[].endDate", end, `${start} - ${end}`, 0),
    fact(index, "items[].ageGroups[].minGrade", grades[0], `Grades ${grades[0]}-${grades[1]}`, 0),
    fact(index, "items[].ageGroups[].maxGrade", grades[1], `Grades ${grades[0]}-${grades[1]}`, 0),
    ...fees.flatMap(([amount, text], row) => [
      fact(index, "items[].pricing[].amount", amount, text, row),
      fact(index, "items[].pricing[].unit", "PER_SESSION", text, row),
    ]),
  ];
}

const PAGE = [
  ...sessionItem(0, "Session 1A", "2027-06-15", "2027-06-27", [2, 6], [[4000, "$4000 Standard"], [3750, "$3750 Temple Emanuel Member"]]),
  ...sessionItem(1, "Session 1B", "2027-06-29", "2027-07-04", [2, 4], [[2100, "$2100 Standard"], [1750, "$1750 Temple Emanuel Member"]]),
];

describe("named sessions read as separate items", () => {
  it("gives each session its own grades and names each fee by its tier", () => {
    const item = combineOwnPageItems(assembleItems(PAGE), "Shwayder Camp")!;
    expect(item.schedules.map((row) => [row.displayLabel, row.minGrade, row.maxGrade])).toEqual([
      ["Session 1A", 2, 6],
      ["Session 1B", 2, 4],
    ]);
    expect(item.pricing.map((row) => row.displayLabel)).toEqual([
      "Session 1A · Standard", "Session 1A · Temple Emanuel Member",
      "Session 1B · Standard", "Session 1B · Temple Emanuel Member",
    ]);
  });

  it("gives no session grades when every session states the same band", () => {
    const same = [
      ...sessionItem(0, "Session 1", "2027-06-15", "2027-06-27", [2, 6], [[400, "$400 Standard"]]),
      ...sessionItem(1, "Session 2", "2027-06-29", "2027-07-04", [2, 6], [[400, "$400 Standard"]]),
    ];
    const item = combineOwnPageItems(assembleItems(same), "Camp")!;
    expect(item.schedules.every((row) => row.minGrade === undefined)).toBe(true);
  });
});

describe("a fee list that leaves out a session's own fees", () => {
  const item = combineOwnPageItems(assembleItems(PAGE), "Shwayder Camp")!;
  const labels = item.pricing.map((row) => row.displayLabel ?? row.label);
  const sessions = [
    { id: "s1a", label: "Session 1A" }, { id: "s1b", label: "Session 1B" }, { id: "t1", label: "Taste of Camp 1" },
  ] as Camp["schedules"];
  const fee = (label: string, scheduleId: string | null) => ({ id: label, label, amount: 1, unit: "PER_SESSION", scheduleId }) as Camp["pricing"][number];

  it("is not proposed, and the review page says which sessions it leaves out", () => {
    const note = sessionFeesLeftOut(labels, { schedules: sessions, pricing: [fee("Session 1A · Standard", "s1a"), fee("Taste of Camp 1 · Standard", "t1")] });
    expect(note).toContain("leave out 1 session(s) that have their own fees (Taste of Camp 1)");
  });

  it("is proposed when every session with its own fees still has one", () => {
    const current = { schedules: sessions, pricing: [fee("Session 1A · Standard", "s1a"), fee("Session 1B · Standard", "s1b"), fee("Camp fee", null)] };
    expect(labels).toHaveLength(4);
    expect(sessionFeesLeftOut(labels, current)).toBeUndefined();
    // A listing with no session fees is left as it was.
    expect(sessionFeesLeftOut(labels, { schedules: sessions, pricing: [fee("Camp fee", null)] })).toBeUndefined();
  });

  it("leaves a read with no fees alone", () => {
    expect(sessionFeesLeftOut([], { schedules: sessions, pricing: [fee("Taste of Camp 1 · Standard", "t1")] })).toBeUndefined();
  });
});
