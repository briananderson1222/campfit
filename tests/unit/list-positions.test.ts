import { describe, expect, it } from "vitest";
import type { ModelRuntime } from "@kontourai/relay";
import { numberingListEntries, numberListEntries } from "@/lib/ingestion/list-positions";
import { yearOnADateLine } from "@/lib/ingestion/session-year";
import { textStatesOnlyRange } from "@/lib/ingestion/session-time";
import { assembleItems } from "@/lib/ingestion/traverse-item-grouping";
import { sessionLabel } from "@/lib/ingestion/plain-label";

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
    // What a line puts in parentheses is an aside: the range outside is the day's.
    const care = "**Times:** 9 a.m. to 4 p.m. (optional before and/or after care 7:30-9 a.m. and/or 4-5:30 p.m.)";
    expect(textStatesOnlyRange("9:00 AM", "4:00 PM", care)).toBe(true);
    expect(textStatesOnlyRange("7:30 AM", "9:00 AM", care)).toBe(false);
    expect(textStatesOnlyRange("9:00 AM", "3:00 PM", "Half day (9-12) or full day (9-3)")).toBe(false);
    expect(textStatesOnlyRange("9:00 AM", "3:00 PM", "9am-3pm, or 9am-12pm (half day)")).toBe(false);
  });
});

describe("a list of sessions, each with its hours under it", () => {
  const read = (text: string, sessions: [start: string, end: string | null, from?: string, to?: string][]) => {
    let cursor = 0;
    const at = (excerpt: string) => { const i = text.indexOf(excerpt, cursor); cursor = i + excerpt.length; return `chars:${i}-${i + excerpt.length}`; };
    const facts: unknown[] = [{ fieldPath: "items[].name", pathIndices: [0], candidateValue: "Adventure Camps", provenance: { excerpt: "Adventure Camps", locator: at("Adventure Camps") }, extractor: "test" }];
    sessions.forEach(([dates, , from, to], row) => {
      const [startDate, endDate] = dates.split("..");
      const quote = sessions[row]![1] as string;
      const where = at(quote);
      const fact = (field: string, candidateValue: unknown, excerpt: string, locator: string) =>
        ({ fieldPath: `items[].schedules[].${field}`, pathIndices: [0, row], candidateValue, provenance: { excerpt, locator }, extractor: "test" });
      facts.push(fact("startDate", startDate, quote, where), fact("endDate", endDate, quote, where));
      if (from && to) { const a = at(from), b = at(to); facts.push(fact("startTime", from.replace(/^.*?(\d)/, "$1"), from, a), fact("endTime", to.replace(/^.*?(\d)/, "$1"), to, b)); }
    });
    return assembleItems(facts as never, { preparedText: text })[0]!.schedules.map(s => [s.startDate, s.startTime, s.endTime]);
  };
  const week = (n: number, dates: string, from: string, to: string) => `## Week ${n}\n\n${dates}\n\n**Daily From:** ${from}\n\n**To:** ${to}\n\n**Tuition:** $754\n\n`;
  const page = "# Adventure Camps\n\n" + week(1, "June 7-11, 2027", "9:00 AM", "4:00 PM") + week(2, "June 14-18, 2027", "9:00 AM", "4:00 PM") + week(3, "June 21-25, 2027", "8:30 AM", "3:00 PM");

  it("gives each session the hours stated under it", () => {
    expect(read(page, [
      ["2027-06-07..2027-06-11", "June 7-11, 2027", "**Daily From:** 9:00 AM", "**To:** 4:00 PM"],
      ["2027-06-14..2027-06-18", "June 14-18, 2027", "**Daily From:** 9:00 AM", "**To:** 4:00 PM"],
      ["2027-06-21..2027-06-25", "June 21-25, 2027", "**Daily From:** 8:30 AM", "**To:** 3:00 PM"],
    ])).toEqual([["2027-06-07", "9:00 AM", "4:00 PM"], ["2027-06-14", "9:00 AM", "4:00 PM"], ["2027-06-21", "8:30 AM", "3:00 PM"]]);
  });

  it("leaves a session with no hours under it without any", () => {
    const text = "# Adventure Camps\n\n" + week(1, "June 7-11, 2027", "9:00 AM", "4:00 PM") + "## Week 2\n\nJune 14-18, 2027\n\n" + week(3, "June 21-25, 2027", "9:00 AM", "4:00 PM");
    expect(read(text, [
      ["2027-06-07..2027-06-11", "June 7-11, 2027", "**Daily From:** 9:00 AM", "**To:** 4:00 PM"],
      ["2027-06-14..2027-06-18", "June 14-18, 2027"],
      ["2027-06-21..2027-06-25", "June 21-25, 2027", "**Daily From:** 9:00 AM", "**To:** 4:00 PM"],
    ])).toEqual([["2027-06-07", "9:00 AM", "4:00 PM"], ["2027-06-14", null, null], ["2027-06-21", "9:00 AM", "4:00 PM"]]);
  });

  it("attributes nothing when the hours come before the dates, or one time follows the whole list", () => {
    const hoursFirst = "# Adventure Camps\n\n**Daily From:** 9:00 AM\n\n**To:** 4:00 PM\n\nJune 7-11, 2027\n\n**Daily From:** 8:30 AM\n\n**To:** 3:00 PM\n\nJune 14-18, 2027\n";
    expect(read(hoursFirst, [
      ["2027-06-07..2027-06-11", "June 7-11, 2027", "**Daily From:** 8:30 AM", "**To:** 3:00 PM"],
      ["2027-06-14..2027-06-18", "June 14-18, 2027"],
    ]).map(row => row.slice(1))).toEqual([[null, null], [null, null]]);
    const oneBelow = "# Adventure Camps\n\nJune 7-11, 2027\n\nJune 14-18, 2027\n\n**Daily From:** 9:00 AM\n\n**To:** 4:00 PM\n\nLunch 12:00 PM - 1:00 PM\n";
    expect(read(oneBelow, [
      ["2027-06-07..2027-06-11", "June 7-11, 2027"],
      ["2027-06-14..2027-06-18", "June 14-18, 2027", "**Daily From:** 9:00 AM", "**To:** 4:00 PM"],
    ]).map(row => row.slice(1))).toEqual([[null, null], [null, null]]);
  });
});

describe("a session with a first day and no last day", () => {
  it("tells the reviewer what is missing and what the page says about its length", () => {
    const text = "# Baseball Camp\n\nThis half-day, 5-day camp is for all skill levels.\n\n**Starts:** 08/09/27\n";
    const at = (excerpt: string) => { const i = text.indexOf(excerpt); return `chars:${i}-${i + excerpt.length}`; };
    const [item] = assembleItems([
      { fieldPath: "items[].name", pathIndices: [0], candidateValue: "Baseball Camp", provenance: { excerpt: "Baseball Camp", locator: at("Baseball Camp") }, extractor: "test" },
      { fieldPath: "items[].schedules[].startDate", pathIndices: [0, 0], candidateValue: "2027-08-09", provenance: { excerpt: "**Starts:** 08/09/27", locator: at("**Starts:** 08/09/27") }, extractor: "test" },
    ] as never, { preparedText: text });
    expect(item!.operatorWarnings.join(" ")).toContain("a first day and no last day");
    expect(item!.operatorWarnings.join(" ")).toContain('The page says "5-day camp');
  });
});

describe("a fee stated under each session", () => {
  const read = (text: string, fees: string[], cite = (fee: string, index: number) => { let at = -1; for (let n = 0; n <= index; n++) at = text.indexOf(fee, at + 1); return at; }) => {
    const where = (excerpt: string, from = 0) => { const i = text.indexOf(excerpt, from); return `chars:${i}-${i + excerpt.length}`; };
    const fact = (fieldPath: string, row: number | null, candidateValue: unknown, excerpt: string, locator: string) =>
      ({ fieldPath, pathIndices: row === null ? [0] : [0, row], candidateValue, provenance: { excerpt, locator }, extractor: "test" });
    const weeks = ["June 7-11, 2027", "June 14-18, 2027", "June 21-25, 2027"];
    const [item] = assembleItems([
      fact("items[].name", null, "Adventure Camps", "Adventure Camps", where("Adventure Camps")),
      ...weeks.flatMap((line, row) => [
        fact("items[].schedules[].startDate", row, `2027-06-${["07", "14", "21"][row]}`, line, where(line)),
        fact("items[].schedules[].endDate", row, `2027-06-${["11", "18", "25"][row]}`, line, where(line)),
      ]),
      ...fees.map((fee, row) => { const at = cite(fee, fees.slice(0, row).filter((other) => other === fee).length); return fact("items[].pricing[].amount", row, Number(fee.replace(/\D/g, "")), fee, `chars:${at}-${at + fee.length}`); }),
    ] as never, { preparedText: text });
    return item!;
  };
  const page = (fees: string[], top = "") => `# Adventure Camps\n\n${top}` + ["June 7-11, 2027", "June 14-18, 2027", "June 21-25, 2027"]
    .map((dates, index) => `## Week ${index + 1}\n\n${dates}\n\nMonday: field trip\n\n${fees[index]}\n\n`).join("");

  it("is one tuition a session when every session states the same amount", () => {
    const fees = ["Tuition: $754", "Tuition: $754", "Tuition: $754"];
    const item = read(page(fees), fees);
    expect(item.pricing).toMatchObject([{ amount: 754, unit: "PER_SESSION" }]);
    expect(item.pricing[0]!.displayLabel).toBeUndefined();
    expect(item.operatorWarnings.join(" ")).toContain("proposed as that session's tuition");
  });

  it("is named for its session when the amounts differ", () => {
    const fees = ["Tuition: $754", "Tuition: $604", "Tuition: $754"];
    expect(read(page(fees), fees).pricing.map((fee) => [fee.amount, fee.unit, fee.displayLabel])).toEqual([
      [754, "PER_SESSION", "June 7-11, 2027 · tuition"], [604, "PER_SESSION", "June 14-18, 2027 · tuition"], [754, "PER_SESSION", "June 21-25, 2027 · tuition"],
    ]);
  });

  it("is left out, with the reason, when fees differ and were read under only some sessions", () => {
    const text = page(["Tuition: $754", "Tuition: $604", "Tuition: $754"]);
    const item = read(text, ["Tuition: $754", "Tuition: $604"]);
    expect(item.pricing).toEqual([]);
    expect(item.operatorWarnings.join(" ")).toContain("Fees were read under 2 of 3 sessions and they differ ($754, $604)");
    // The same amount under some sessions is still one tuition.
    const one = page(["Tuition: $754", "Tuition: $754", "Tuition: $754"]);
    expect(read(one, ["Tuition: $754", "Tuition: $754"]).pricing).toMatchObject([{ amount: 754, unit: "PER_SESSION" }]);
  });

  it("is left out when a fee sits above the first session, a session states two amounts, or the fee names something narrower", () => {
    const fees = ["Tuition: $754", "Tuition: $754", "Tuition: $754"];
    expect(read(page(fees, "Registration fee: $50\n\n"), fees).pricing).toEqual([]);
    const two = ["Tuition: $754", "Tuition: $754\n\nSibling tuition: $700", "Tuition: $754"];
    expect(read(page(two), ["Tuition: $754", "Tuition: $754", "Tuition: $754"]).pricing).toEqual([]);
    const weekly = ["Tuition: $754 per week", "Tuition: $754 per week", "Tuition: $754 per week"];
    expect(read(page(weekly), weekly).pricing).toEqual([]);
  });
});

describe("what a session is called", () => {
  it("is its month when its cited line is only a form date, and its own line otherwise", () => {
    expect(sessionLabel("**Starts:** 08/09/27", "2027-08-09")).toBe("August session");
    expect(sessionLabel("**Starts:** 06/14/27\n\n**Ends:** 06/18/27", "2027-06-14")).toBe("June session");
    expect(sessionLabel("Week 2: June 14-18, 2027", "2027-06-14")).toBe("Week 2: June 14-18, 2027");
    expect(sessionLabel("Session 1A", "2027-06-14")).toBe("Session 1A");
    expect(sessionLabel("Starts: June 14", "2027-06-14")).toBe("Starts: June 14");
    expect(sessionLabel("**Starts:** 08/09/27", null)).toBe("Starts: 08/09/27");
    // A name run into its dates keeps the name.
    expect(sessionLabel("Session 1June 21–25, 2027", "2027-06-21", "2027-06-25")).toBe("Session 1");
    expect(sessionLabel("Mini Camp (A)July 5 – 11", "2027-07-05", "2027-07-11")).toBe("Mini Camp (A)");
    // One line for several sessions names each for its own dates.
    expect(sessionLabel("-   **Dates:** June 7-11  **or** June 21-25, 2027", "2027-06-21", "2027-06-25")).toBe("June 21–25");
    expect(sessionLabel("Fri., July 2 – Mon., July 5 OR Fri., July 30 – Mon., Aug. 2", "2027-07-30", "2027-08-02")).toBe("July 30 – August 2");
    expect(sessionLabel("June 14 and June 21", "2027-06-14", "2027-06-14")).toBe("June 14");
    // An ordinary name with its dates is left as the page wrote it.
    expect(sessionLabel("Week 4: June 28 – July 2", "2027-06-28", "2027-07-02")).toBe("Week 4: June 28 – July 2");
    expect(sessionLabel("Session A and B: June 7 – June 20", "2027-06-07", "2027-06-20")).toBe("Session A and B: June 7 – June 20");
    expect(sessionLabel("May 31 – June 4", "2027-05-31", "2027-06-04")).toBe("May 31 – June 4");
  });
});

describe("one tuition for a camp with one session", () => {
  const read = (text: string, fee: string, sessions = 1) => {
    const at = (excerpt: string) => { const i = text.indexOf(excerpt); return `chars:${i}-${i + excerpt.length}`; };
    const fact = (fieldPath: string, row: number | null, candidateValue: unknown, excerpt: string) =>
      ({ fieldPath, pathIndices: row === null ? [0] : [0, row], candidateValue, provenance: { excerpt, locator: at(excerpt) }, extractor: "test" });
    const dates = ["Aug 9 - 13, 2027", "Aug 16 - 20, 2027"].slice(0, sessions);
    const [item] = assembleItems([
      fact("items[].name", null, "Baseball Camp", "Baseball Camp"),
      ...dates.flatMap((line, row) => [fact("items[].schedules[].startDate", row, `2027-08-${row ? 16 : "09"}`, line), fact("items[].schedules[].endDate", row, `2027-08-${row ? 20 : 13}`, line)]),
      fact("items[].pricing[].amount", 0, 310, fee),
    ] as never, { preparedText: text });
    return item!;
  };
  const page = (fee: string, more = "") => `# Baseball Camp\n\nAug 9 - 13, 2027\n\n${more}${fee}\n`;

  it("is the price of the camp when the page gives no unit", () => {
    const item = read(page("**Tuition:** $310"), "**Tuition:** $310");
    expect(item.pricing).toMatchObject([{ amount: 310, unit: "PER_CAMP" }]);
    expect(item.operatorWarnings.join(" ")).toContain("proposed as the price of the camp");
  });

  it("is left out when the fee names something narrower, or the camp has more than one session", () => {
    for (const fee of ["Tuition: $310 per week", "Tuition: $310/day", "Registration cost: $310", "Tuition deposit price: $310", "Tuition from $310", "Sibling tuition: $310", "Tuition: $310 - $450", "Fee: $310"]) {
      const item = read(page(fee), fee);
      expect(item.pricing, fee).toEqual([]);
    }
    expect(read(page("Tuition: $310", "Aug 16 - 20, 2027\n\n"), "Tuition: $310", 2).pricing).toEqual([]);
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

describe("rates listed under each session", () => {
  const weeks = ["June 15 - July 4, 2027", "July 6 - July 25, 2027", "July 27 - August 8, 2027"];
  const grades = ["Fall 2027 Grade 5th - 10th", "Fall 2027 Grade 2nd - 6th", "Fall 2027 Grade 11th"];
  const page = (rates: string[][]) => "# Dates & Rates\n\n" + weeks
    .map((dates, index) => `## Session ${index + 1}\n\n${dates}\n\n${grades[index]}\n\nRates\n\n${rates[index]!.join("\n\n")}\n\n`).join("");
  const read = (text: string, fees: string[][], units: (string | null)[] = [], bands: [number, number][] = []) => {
    const where = (excerpt: string, from = 0) => { const i = text.indexOf(excerpt, from); return { at: i, locator: `chars:${i}-${i + excerpt.length}` }; };
    const fact = (fieldPath: string, row: number | null, candidateValue: unknown, excerpt: string, locator: string) =>
      ({ fieldPath, pathIndices: row === null ? [0] : [0, row], candidateValue, provenance: { excerpt, locator }, extractor: "test" });
    let row = 0;
    const amounts = fees.flatMap((session, index) => {
      const start = text.indexOf(weeks[index]!);
      return session.map((fee) => {
        const { locator } = where(fee, start);
        const facts = [fact("items[].pricing[].amount", row, Number(fee.replace(/^\$(\d+).*$/, "$1")), fee, locator)];
        if (units[row]) facts.push(fact("items[].pricing[].unit", row, units[row], fee, locator));
        row++;
        return facts;
      }).flat();
    });
    const [item] = assembleItems([
      fact("items[].name", null, "Shwayder Camp", "Dates & Rates", where("Dates & Rates").locator),
      ...weeks.flatMap((line, index) => [
        fact("items[].schedules[].startDate", index, ["2027-06-15", "2027-07-06", "2027-07-27"][index], line, where(line).locator),
        fact("items[].schedules[].endDate", index, ["2027-07-04", "2027-07-25", "2027-08-08"][index], line, where(line).locator),
      ]),
      ...amounts,
      ...bands.flatMap(([min, max], index) => {
        const { locator } = where(grades[index]!.replace("Fall 2027 ", ""), text.indexOf(weeks[index]!));
        const excerpt = grades[index]!.replace("Fall 2027 ", "");
        return [fact("items[].ageGroups[].minGrade", index, min, excerpt, locator), fact("items[].ageGroups[].maxGrade", index, max, excerpt, locator)];
      }),
    ] as never, { preparedText: text });
    return item!;
  };
  const tiers = [["$6015 Standard", "$5215 Temple Emanuel Member"], ["$6015 Standard", "$5215 Temple Emanuel Member"], ["$4600 Standard", "$3975 Temple Emanuel Member"]];

  it("names each session's rates for the session and the tier", () => {
    const item = read(page(tiers), tiers);
    expect(item.pricing.map((fee) => [fee.amount, fee.unit, fee.displayLabel])).toEqual([
      [6015, "PER_SESSION", `${sessionLabel(weeks[0]!, "2027-06-15", "2027-07-04")} · Standard`],
      [5215, "PER_SESSION", `${sessionLabel(weeks[0]!, "2027-06-15", "2027-07-04")} · Temple Emanuel Member`],
      [6015, "PER_SESSION", `${sessionLabel(weeks[1]!, "2027-07-06", "2027-07-25")} · Standard`],
      [5215, "PER_SESSION", `${sessionLabel(weeks[1]!, "2027-07-06", "2027-07-25")} · Temple Emanuel Member`],
      [4600, "PER_SESSION", `${sessionLabel(weeks[2]!, "2027-07-27", "2027-08-08")} · Standard`],
      [3975, "PER_SESSION", `${sessionLabel(weeks[2]!, "2027-07-27", "2027-08-08")} · Temple Emanuel Member`],
    ]);
    expect(item.operatorWarnings.join(" ")).toContain("6 rates were read under their sessions (2 a session)");
  });

  it("proposes none when rates were read under only some sessions", () => {
    const item = read(page(tiers), [tiers[0]!, tiers[1]!, []]);
    expect(item.pricing).toEqual([]);
    expect(item.operatorWarnings.join(" ")).toContain("Rates were read under 2 of 3 sessions. None is proposed.");
  });

  it("leaves rates alone when an amount under a session was not read, a name is a period or extra, or a unit was stated", () => {
    const extra = tiers.map((rates) => [...rates, "$350 deposit"]);
    expect(read(page(extra), tiers).pricing).toEqual([]);
    const weekly = tiers.map(([standard]) => [standard!, "$500 per week"]);
    expect(read(page(weekly), weekly).pricing).toEqual([]);
    const stated = read(page(tiers), tiers, ["PER_SESSION", null, "PER_SESSION", null, "PER_SESSION", null]);
    expect(stated.pricing.every((fee) => fee.displayLabel === undefined)).toBe(true);
  });
});

describe("grades listed under each session", () => {
  it("are that session's, and the camp's age groups stay as read", async () => {
    const text = "# Dates & Rates\n\n" + ["June 15 - July 4, 2027", "July 6 - July 25, 2027"].map((dates, i) =>
      `## Session ${i + 1}\n\n${dates}\n\n${["Grade 5th - 10th", "Grade 2nd - 6th"][i]}\n\n`).join("");
    const where = (excerpt: string) => { const i = text.indexOf(excerpt); return `chars:${i}-${i + excerpt.length}`; };
    const fact = (fieldPath: string, row: number | null, candidateValue: unknown, excerpt: string) =>
      ({ fieldPath, pathIndices: row === null ? [0] : [0, row], candidateValue, provenance: { excerpt, locator: where(excerpt) }, extractor: "test" });
    const facts = [
      fact("items[].name", null, "Shwayder Camp", "Dates & Rates"),
      fact("items[].schedules[].startDate", 0, "2027-06-15", "June 15 - July 4, 2027"), fact("items[].schedules[].endDate", 0, "2027-07-04", "June 15 - July 4, 2027"),
      fact("items[].schedules[].startDate", 1, "2027-07-06", "July 6 - July 25, 2027"), fact("items[].schedules[].endDate", 1, "2027-07-25", "July 6 - July 25, 2027"),
      fact("items[].ageGroups[].minGrade", 0, 5, "Grade 5th - 10th"), fact("items[].ageGroups[].maxGrade", 0, 10, "Grade 5th - 10th"),
      fact("items[].ageGroups[].minGrade", 1, 2, "Grade 2nd - 6th"), fact("items[].ageGroups[].maxGrade", 1, 6, "Grade 2nd - 6th"),
    ];
    const [item] = assembleItems(facts as never, { preparedText: text });
    expect(item!.schedules.map((s) => [s.startDate, s.minGrade, s.maxGrade])).toEqual([["2027-06-15", 5, 10], ["2027-07-06", 2, 6]]);
    expect(item!.ageGroups.map((g) => [g.minGrade, g.maxGrade])).toEqual([[5, 10], [2, 6]]);
    // One session without its own grade line: none is given grades.
    const [partial] = assembleItems(facts.slice(0, 7) as never, { preparedText: text });
    expect(partial!.schedules.every((s) => s.minGrade === undefined)).toBe(true);
    // Each session the same: that is the camp's range, not each session's.
    const same = text.replace("Grade 2nd - 6th", "Grade 5th - 10th");
    const [alike] = assembleItems(facts.map((f) => f.provenance.excerpt === "Grade 2nd - 6th"
      ? { ...f, candidateValue: f.fieldPath.endsWith("minGrade") ? 5 : 10, provenance: { excerpt: "Grade 5th - 10th", locator: `chars:${same.lastIndexOf("Grade 5th")}-${same.lastIndexOf("Grade 5th") + 16}` } }
      : f) as never, { preparedText: same });
    expect(alike!.schedules.every((s) => s.minGrade === undefined)).toBe(true);
  });
});
