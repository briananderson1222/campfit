/**
 * What a real crawl's extraction produced, replayed through the real Relay
 * extraction provider (tests/fixtures/real-crawl/replay.ts). Only the model
 * runtime is a stand-in.
 */
import type { ExtractionProposal } from "@kontourai/traverse";
import { providerHeading } from "@/lib/ingestion/program-headings";
import { combineOptions, combineOwnPageItems, headedProgram, joinHeadlessParts, selectTargetItem } from "@/lib/ingestion/traverse-recrawl-adapter";
import { describe, expect, it } from "vitest";
import { buildRelayExtractionSchema } from "@kontourai/traverse/relay";
import { enumFieldsLeftUnrestricted } from "@kontourai/traverse/anthropic";

import { CAMP_FIELD_HINTS, CAMP_TARGET_SCHEMA } from "@/lib/ingestion/traverse-schema";
import { runTraverseExtraction } from "@/lib/ingestion/traverse-extractor";
import { assembleItems } from "@/lib/ingestion/traverse-item-grouping";
import { assembledItemToDiffInputs } from "@/lib/ingestion/traverse-diff-inputs";
import { createReplayProvider, listingHtml, loadModelOutput } from "../fixtures/real-crawl/replay";

const SOURCE_REF = "https://pineridge.example/dates-rates";

interface ItemVariant {
  required: string[];
  properties: { fieldPath: { enum: string[] }; value: Record<string, unknown> };
}

/** The per-value-type proposal item schemas of the strict tool schema. */
function itemVariants(schema: unknown): ItemVariant[] {
  const items = (schema as { properties: { proposals: { items: { anyOf?: ItemVariant[] } & ItemVariant } } }).properties.proposals.items;
  return items.anyOf ?? [items];
}

async function extractListing(proposals: readonly unknown[]) {
  const { provider, runtime } = createReplayProvider(proposals);
  const result = await runTraverseExtraction({ content: listingHtml(), sourceRef: SOURCE_REF, provider });
  return { result, runtime };
}

describe("the extraction schema is expressible to the real Relay provider", () => {
  it("builds the strict structured-output schema for every target field", () => {
    // Traverse's own builder throws for any `object` or `array` target. This
    // is the call that failed every extraction.
    const variants = itemVariants(buildRelayExtractionSchema(CAMP_TARGET_SCHEMA));
    // Every CampFit target belongs to a program, including scalar fields.
    for (const variant of variants) expect(variant.required).toContain("pathIndices");
    expect(variants.flatMap((variant) => variant.properties.fieldPath.enum).sort()).toEqual(CAMP_TARGET_SCHEMA.map((field) => field.path).sort());
    expect(CAMP_TARGET_SCHEMA.filter((field) => field.type === "object" || field.type === "array")).toEqual([]);
  });

  it("restricts every enum field to its own values, and types numbers and booleans", () => {
    const variants = itemVariants(buildRelayExtractionSchema(CAMP_TARGET_SCHEMA));
    const valueSchemaOf = (fieldPath: string) => variants.find((variant) => variant.properties.fieldPath.enum.includes(fieldPath))!.properties.value;

    // Traverse restricts at most MAX_ENUM_VALUE_VARIANTS distinct enum sets;
    // a field past that is a plain string again. None of ours may be.
    expect(enumFieldsLeftUnrestricted(CAMP_TARGET_SCHEMA)).toEqual([]);
    const enumFields = CAMP_TARGET_SCHEMA.filter((field) => field.type === "enum");
    expect(enumFields.map((field) => field.path)).toEqual([
      "items[].category", "items[].registrationStatus", "items[].socialLinks[].platform",
      "items[].pricing[].unit", "items[].campTypes[]", "items[].categories[]",
    ]);
    for (const field of enumFields) {
      expect(valueSchemaOf(field.path), field.path).toEqual({ type: "string", enum: field.enumValues });
    }
    // The values a real model returned before the schema carried them.
    expect((valueSchemaOf("items[].campTypes[]") as { enum: string[] }).enum).not.toContain("DAY");
    expect((valueSchemaOf("items[].registrationStatus") as { enum: string[] }).enum).not.toContain("SOLD_OUT");
    expect(valueSchemaOf("items[].pricing[].amount")).toEqual({ type: "number" });
    expect(valueSchemaOf("items[].ageGroups[].minAge")).toEqual({ type: "number" });
    expect(valueSchemaOf("items[].lunchIncluded")).toEqual({ type: "boolean" });
  });

  it("runs a whole extraction through the real provider and keeps every grounded proposal", async () => {
    const recorded = loadModelOutput();
    const { result, runtime } = await extractListing(recorded.programs);

    expect(result.error).toBeUndefined();
    expect(result.providerCalls).toBe(1);
    expect(runtime.requests).toHaveLength(1);
    // The request carried the strict schema the real builder produced.
    const tool = runtime.requests[0]!.tools![0]!;
    expect((tool.inputSchema as { required: string[] }).required).toEqual(["proposals"]);
    expect(result.proposals).toHaveLength(recorded.programs.length);
    expect(result.raw.modelSource).toBe("configured");
    expect(result.coverage?.every((entry) => entry.status === "complete")).toBe(true);
  });

  it("folds socialLinks rows back into the stored { platform: url } object, each link citing its own excerpt", async () => {
    const recorded = loadModelOutput();
    const { result } = await extractListing([...recorded.programs, ...recorded.invalidValues]);
    const [item] = assembleItems(result.proposals);

    // Platform names arrive capitalised ("Instagram", "X"); they are matched
    // to the declared spelling, nothing looser.
    expect(item!.scalars.socialLinks?.candidateValue).toEqual({
      instagram: "https://www.instagram.com/pineridgecamps/",
      x: "https://x.com/pineridgecamps/",
      youtube: "https://www.youtube.com/user/pineridgecamps",
    });
    expect(item!.scalars.socialLinks?.excerpt).toBe("[Instagram](https://www.instagram.com/pineridgecamps/)");
    expect(assembledItemToDiffInputs(item!).extracted.socialLinks).toEqual(item!.scalars.socialLinks?.candidateValue);
    expect(CAMP_FIELD_HINTS["items[].socialLinks[].url"]).toBeDefined();
  });
});

describe("a multi-program page whose programs arrive un-indexed", () => {
  it("does not take one program's name as the item's name, and keeps only the scalars every program agrees on", async () => {
    const { result } = await extractListing(loadModelOutput().programs);
    // Legacy answers used only declared paths and omitted pathIndices.
    expect(result.proposals.every((proposal) => proposal.pathIndices === undefined)).toBe(true);

    const items = assembleItems(result.proposals);
    expect(items).toHaveLength(1);
    const [item] = items;
    expect(item!.multiProgram).toEqual({
      names: ["Pine Ridge Junior Camp", "High Meadow Ranch for Girls", "Big Creek Ranch for Boys"],
      withheldFields: ["name"],
    });
    expect(item!.scalars.name).toBeUndefined();
    expect(assembledItemToDiffInputs(item!).extracted.name).toBeUndefined();
    // All three programs link the same enrolment form, so that is the page's.
    expect(item!.scalars.applicationUrl?.candidateValue).toBe("https://register.pineridge.example/apply");
    expect(item!.operatorWarnings.at(-1)).toMatch(/^page lists 3 programs .* the camp name is not proposed from any one program/);
  });

  it("withholds a scalar the programs disagree on", async () => {
    const programs = loadModelOutput().programs.map((proposal) => {
      const p = proposal as { fieldPath: string; locator: string; value: unknown };
      return p.fieldPath === "items[].applicationUrl" && p.locator === "items[2]"
        ? { ...p, value: "https://register.pineridge.example/apply?program=boys" }
        : p;
    });
    const { result } = await extractListing(programs);
    const [item] = assembleItems(result.proposals);
    expect(item!.scalars.applicationUrl).toBeUndefined();
    expect(item!.multiProgram?.withheldFields).toEqual(["name", "applicationUrl"]);
  });

  it("flags a field the page states two values for, instead of taking the first", async () => {
    const onlyFirst = loadModelOutput().programs.filter((proposal) => String((proposal as { locator: string }).locator).startsWith("items[0]"));
    // Traverse 4.1 asks for one proposal per distinct value. The page links the
    // enrolment form three times; here one answer reads a different address.
    const second = { fieldPath: "items[].applicationUrl", value: "https://register.pineridge.example/apply-now", confidence: 1, excerpt: "[Enroll Today!](https://register.pineridge.example/apply)", locator: "items[0]", occurrenceHint: 2 };
    const { result } = await extractListing([...onlyFirst, second]);
    const [item] = assembleItems(result.proposals);

    expect(item!.multiProgram).toBeUndefined();
    expect(item!.scalars.applicationUrl).toBeUndefined();
    expect(assembledItemToDiffInputs(item!).extracted.applicationUrl).toBeUndefined();
    expect(item!.conflictingValues).toEqual({
      applicationUrl: ["https://register.pineridge.example/apply", "https://register.pineridge.example/apply-now"],
    });
    expect(item!.operatorWarnings).toContain(
      'applicationUrl: the page states 2 different values ("https://register.pineridge.example/apply", "https://register.pineridge.example/apply-now") — none is proposed; a reviewer must choose',
    );
    // The other fields are untouched.
    expect(item!.scalars.name?.candidateValue).toBe("Pine Ridge Junior Camp");
  });

  it("proposes a value the page states twice", async () => {
    const onlyFirst = loadModelOutput().programs.filter((proposal) => String((proposal as { locator: string }).locator).startsWith("items[0]"));
    const again = { fieldPath: "items[].applicationUrl", value: "https://register.pineridge.example/apply", confidence: 1, excerpt: "[Enroll Today!](https://register.pineridge.example/apply)", locator: "items[0]", occurrenceHint: 2 };
    const { result } = await extractListing([...onlyFirst, again]);
    const [item] = assembleItems(result.proposals);
    expect(item!.conflictingValues).toEqual({});
    expect(item!.scalars.applicationUrl?.candidateValue).toBe("https://register.pineridge.example/apply");
  });

  it("still proposes the name on a page with one program", async () => {
    const onlyFirst = loadModelOutput().programs.filter((proposal) => String((proposal as { locator: string }).locator).startsWith("items[0]"));
    const { result } = await extractListing(onlyFirst);
    const [item] = assembleItems(result.proposals);
    expect(item!.multiProgram).toBeUndefined();
    expect(item!.scalars.name?.candidateValue).toBe("Pine Ridge Junior Camp");
  });

  it("writes each repeated band, price and session once", async () => {
    const { result } = await extractListing(loadModelOutput().programs);
    const [item] = assembleItems(result.proposals);
    // The two ranch programs repeat "Ages 9-17", "$7,400" and the second session.
    expect(item!.ageGroups.map((row) => [row.minAge, row.maxAge])).toEqual([[8, 10], [9, 17]]);
    expect(item!.pricing.map((row) => row.amount)).toEqual([3850, 7400]);
    expect(item!.schedules.map((row) => [row.startDate, row.endDate])).toEqual([
      ["2027-06-06", "2027-06-20"], ["2027-06-22", "2027-07-06"], ["2027-06-06", "2027-07-06"], ["2027-07-10", "2027-08-09"],
    ]);
    // Every list row keeps where its excerpt sits in the prepared text.
    expect(item!.schedules.every((row) => /^chars:\d+-\d+$/.test(row.locator))).toBe(true);
  });
});

describe("values that do not fit their field's declared type", () => {
  it("are refused and named, never carried into a proposed value", async () => {
    const recorded = loadModelOutput();
    const { result } = await extractListing([...recorded.programs, ...recorded.invalidValues]);
    const [item] = assembleItems(result.proposals);

    expect(item!.campTypes).toEqual([]);
    expect(item!.scalars.registrationStatus).toBeUndefined();
    expect(item!.scalars.registrationOpenDate).toBeUndefined();
    expect(item!.refusedValues).toEqual({
      registrationStatus: ["SOLD_OUT"],
      registrationOpenDate: ["January 14"],
      schedules: ["December 21", "2026-12-22"],
      campTypes: ["DAY_CAMP", "DAY"],
    });
    // "December 21" has no year: not a session date. "2026-12-22" has one, but
    // the model supplied it: the excerpt says only "December 22". Neither is
    // a session date the page states. The list change waits.
    expect(item!.schedules).toEqual([]);
    expect(item!.operatorWarnings).toContain(
      '2 session entries dropped (e.g. "Too Cold to Hold: December 21", "Too Hot to Handle: December 22"): no full calendar date (YYYY-MM-DD) was extracted — a date the page does not state in full is not emitted',
    );
    expect(assembledItemToDiffInputs(item!).extracted.campTypes).toBeUndefined();
    expect(assembledItemToDiffInputs(item!).extracted.schedules).toBeUndefined();
  });
});

describe("a list is proposed whole or not at all", () => {
  it("withholds an enum list when any member is invalid, instead of proposing the valid remainder", async () => {
    const recorded = loadModelOutput();
    const { result } = await extractListing([...recorded.programs, ...recorded.mixedEnumList]);
    const [item] = assembleItems(result.proposals);
    // SLEEPAWAY alone would REPLACE the stored list when approved.
    expect(item!.campTypes).toEqual([]);
    expect(item!.refusedValues.campTypes).toEqual(["DAY"]);
    expect(item!.operatorWarnings).toContain(
      'campTypes change withheld: "SLEEPAWAY" not proposed because other value(s) for this list were not valid — approving a partial list would replace the stored one',
    );
    expect(assembledItemToDiffInputs(item!).extracted.campTypes).toBeUndefined();
  });

  it("names the entries it left out because another entry had the same values", async () => {
    const recorded = loadModelOutput();
    const { result } = await extractListing([...recorded.programs, ...recorded.invalidValues, ...recorded.duplicates]);
    const [item] = assembleItems(result.proposals);
    expect((item!.scalars.socialLinks?.candidateValue as Record<string, string>).instagram).toBe("https://www.instagram.com/pineridgecamps/");
    expect(item!.droppedEntries).toContain(
      "socialLinks: a second instagram link (https://www.instagram.com/pineridgeranch/) was left out; https://www.instagram.com/pineridgecamps/ was kept",
    );

    const clean = assembleItems((await extractListing(recorded.programs)).result.proposals)[0]!;
    // Two programs run a session on the same dates under different wording.
    // An identical repeat ("**Second Session:** July 10th - Aug. 9th, 2027" twice) is not listed.
    expect(clean.droppedEntries).toEqual([
      'schedules: "**First Session:** June 6th - July 6th, 2027" was left out because it has the same values as "**First Session:** June 6 - July 6th, 2027"',
    ]);
  });
});

describe("repeated single-program headings on long pages", () => {
  const name = (id: string, index = 0, value = "Pine Ridge"): ExtractionProposal => ({
    fieldPath: "items[].name", pathIndices: [index], candidateValue: value,
    provenance: { excerpt: value, locator: "chars:0-10" }, extractor: "test",
    producedBy: { model: "fixture", requestDigest: `sha256:${id.repeat(64)}` },
  });
  const city = (id: string): ExtractionProposal => ({
    ...name(id), fieldPath: "items[].city", candidateValue: "Denver",
    provenance: { excerpt: "Denver", locator: "chars:11-17" },
  });

  it("requires the configured site, listing and a single separately cited heading", () => {
    const url = "https://www.lakewood.org/Government/Departments/Community-Resources/Programs-and-Activities/Camps";
    const listing = "Lakewood • Camp Galaxy";
    const heading = providerHeading(url, "denver", "galaxy-5-6", listing);
    expect(heading).toBe("Camp Galaxy");
    expect(providerHeading(url + "/archive", "denver", "galaxy-5-6", listing)).toBeUndefined();
    expect(providerHeading(url, "boulder", "galaxy-5-6", listing)).toBeUndefined();
    expect(providerHeading(url, "denver", "summer-day-camp", listing)).toBeUndefined();
    expect(providerHeading(url, "denver", "galaxy-5-6", listing + " North")).toBeUndefined();

    const galaxy = name("a", 0, "Camp Galaxy");
    const other = name("a", 1, "Camp Odyssey");
    const items = assembleItems([galaxy, other]);
    expect(selectTargetItem(items, listing, true, heading)).toEqual({ item: items[0] });
    expect(selectTargetItem(items, listing, true)).toHaveProperty("reason", "ambiguous-multi-item");
    for (const input of [
      [other], [galaxy, name("a", 1, "Camp Galaxy")],
      [galaxy, name("a", 1, listing)], [galaxy, name("a", 0, "Camp Odyssey")],
      [{ ...galaxy, provenance: { ...galaxy.provenance, excerpt: "Camp Galaxy North" } }],
    ]) {
      expect(selectTargetItem(assembleItems(input), listing, false, heading))
        .toHaveProperty("reason", "ambiguous-multi-item");
    }
  });

  it("retains only the program with details on a unique page", () => {
    const items = assembleItems([name("a"), name("b"), city("b")]);
    expect(items).toHaveLength(2);
    expect(selectTargetItem(items, "Pine Ridge Day Camps")).toEqual({ item: items[1] });
    expect(selectTargetItem(items, "Pine Ridge", true)).toHaveProperty("reason", "ambiguous-multi-item");
  });

  describe("a page that is one camp's alone", () => {
    const fact = (id: string, index: number, fieldPath: string, value: unknown, excerpt: string, row?: number): ExtractionProposal => ({
      fieldPath, pathIndices: row === undefined ? [index] : [index, row], candidateValue: value,
      provenance: { excerpt, locator: "chars:20-40" }, extractor: "test",
      producedBy: { model: "fixture", requestDigest: `sha256:${id.repeat(64)}` },
    });
    const session = (id: string, index: number, start: string, end: string, text: string) => [
      fact(id, index, "items[].schedules[].startDate", start, text, 0),
      fact(id, index, "items[].schedules[].endDate", end, text, 0),
    ];

    it("reads named sessions of the camp as its sessions, each under its own name", () => {
      const items = assembleItems([
        name("a", 0, "Winter Camp A"), fact("a", 0, "items[].city", "Denver", "Denver"),
        ...session("a", 0, "2026-12-21", "2026-12-23", "December 21-23, 2026"),
        name("a", 1, "Winter Camp B"), fact("a", 1, "items[].city", "Denver", "Denver"),
        fact("a", 1, "items[].description", "Museum trips", "Museum trips"),
        ...session("a", 1, "2026-12-28", "2026-12-31", "December 28-31, 2026"),
        name("a", 2, "Winter Camp 2"), fact("a", 2, "items[].description", "School based", "School based"),
        ...session("a", 2, "2026-12-28", "2026-12-31", "December 28-31, 2026"),
      ]);
      expect(items).toHaveLength(3);
      const selection = selectTargetItem(items, "Winter Camp");
      if (!("item" in selection)) throw new Error(selection.detail);
      const { item } = selection;
      // A fee under a named session says whose fee it is. The citation is unchanged.
      const priced = assembleItems([
        name("a", 0, "Winter Camp A"), fact("a", 0, "items[].pricing[].amount", 225, "$225 Standard", 0), fact("a", 0, "items[].pricing[].unit", "PER_SESSION", "$225 Standard", 0),
        name("a", 1, "Winter Camp B"), fact("a", 1, "items[].pricing[].amount", 300, "$300 Standard", 0), fact("a", 1, "items[].pricing[].unit", "PER_SESSION", "$300 Standard", 0),
      ]);
      expect(combineOwnPageItems(priced, "Winter Camp")!.pricing).toMatchObject([
        { amount: 225, label: "$225 Standard", displayLabel: "Winter Camp A · Standard" },
        { amount: 300, label: "$300 Standard", displayLabel: "Winter Camp B · Standard" },
      ]);
      expect(item.schedules.map(row => [row.displayLabel, row.startDate, row.endDate])).toEqual([
        ["Winter Camp A", "2026-12-21", "2026-12-23"],
        ["Winter Camp B", "2026-12-28", "2026-12-31"],
        ["Winter Camp 2", "2026-12-28", "2026-12-31"],
      ]);
      // What the sessions agree on is the camp's. What they state differently is left for the reviewer.
      expect(item.scalars.city?.candidateValue).toBe("Denver");
      expect(item.scalars.description).toBeUndefined();
      expect(item.conflictingValues.description).toEqual(["Museum trips", "School based"]);
      expect(item.scalars.name).toBeUndefined();
      expect(item.droppedEntries.join(" ")).toContain("3 named sessions of this camp");
      expect(item.allProposals).toHaveLength(items.flatMap(entry => entry.allProposals).length);
      // The same page shared with other listings is still not guessed at.
      expect(selectTargetItem(items, "Winter Camp", true)).toHaveProperty("reason", "ambiguous-multi-item");
    });

    it("never proposes a fee list when a fee was read under only some of the named sessions", () => {
      const items = assembleItems([
        name("a", 0, "Session 1"), fact("a", 0, "items[].pricing[].amount", 6600, "Tuition: $6,600", 0), fact("a", 0, "items[].pricing[].unit", "PER_SESSION", "Tuition: $6,600", 0),
        name("a", 1, "Session 1A"), fact("a", 1, "items[].city", "Sedalia", "Sedalia"),
        name("a", 2, "Session 1B"), fact("a", 2, "items[].city", "Sedalia", "Sedalia"),
      ]);
      const item = combineOwnPageItems(items, "Ramah in the Rockies")!;
      // Approving a list replaces the listing's fees, so one session's fee alone is held back.
      expect(item.pricing).toEqual([]);
      expect(item.operatorWarnings.join(" ")).toContain("pricing change withheld: a fee was read under 1 of the 3 named sessions on the page");
      // No fee under any session is not a short list: nothing is said about fees.
      const none = combineOwnPageItems(assembleItems([name("a", 0, "Session 1"), name("a", 1, "Session 2")]), "Ramah in the Rockies")!;
      expect(none.operatorWarnings.join(" ")).not.toContain("pricing change withheld");
    });

    it("never proposes a session list when one named session's dates were not read", () => {
      const items = assembleItems([
        name("a", 0, "Winter Camp A"), ...session("a", 0, "2026-12-21", "2026-12-23", "December 21-23, 2026"),
        name("a", 1, "Winter Camp B"), fact("a", 1, "items[].city", "Denver", "Denver"),
      ]);
      const item = combineOwnPageItems(items, "Winter Camp")!;
      // Approving a list replaces the listing's sessions, so a short one is held back.
      expect(item.schedules).toEqual([]);
      expect(item.partialSchedules).toMatchObject([{ displayLabel: "Winter Camp A", startDate: "2026-12-21" }]);
      expect(item.operatorWarnings.join(" ")).toContain("sessions change withheld");
    });

    it("does not count a session the page states twice as a missing one", () => {
      const fee = (id: string, index: number, amount: number, text: string) => [
        fact(id, index, "items[].pricing[].amount", amount, text, 0), fact(id, index, "items[].pricing[].unit", "PER_SESSION", text, 0),
      ];
      const list = [
        name("a", 0, "Session 1"), ...session("a", 0, "2027-06-15", "2027-07-12", "June 15 – July 12, 2027"), ...fee("a", 0, 6600, "Tuition: $6,600"),
        name("a", 1, "Session 2"), ...session("a", 1, "2027-07-15", "2027-08-10", "July 15 – Aug. 10, 2027"), ...fee("a", 1, 6600, "Tuition: $6,600"),
      ];
      // A table under the list states Session 1 again, with no year beside its dates, so they are not read there.
      const again = (start: string, end: string) => [name("b", 2, "Session 1"), ...session("b", 2, start, end, "Tue., June 15 – Mon., July 12")];
      const items = assembleItems([...list, ...again("2027-06-15", "2027-07-12")]);
      expect(items[2]).toMatchObject({ schedules: [], refusedValues: { schedules: ["2027-06-15", "2027-07-12"] } });
      const item = combineOwnPageItems(items, "Ramah in the Rockies")!;
      expect(item.schedules.map(row => [row.displayLabel, row.startDate, row.endDate])).toEqual([
        ["Session 1", "2027-06-15", "2027-07-12"],
        ["Session 2", "2027-07-15", "2027-08-10"],
      ]);
      expect(item.pricing.map(row => row.displayLabel)).toEqual(["Session 1 · Tuition: $6,600", "Session 2 · Tuition: $6,600"]);
      expect(item.operatorWarnings.join(" ")).not.toMatch(/(sessions|pricing) change withheld/);

      // The same name with other dates is another session, and its dates were not read.
      const other = combineOwnPageItems(assembleItems([...list, ...again("2027-08-12", "2027-08-20")]), "Ramah in the Rockies")!;
      expect(other.schedules).toEqual([]);
      expect(other.operatorWarnings.join(" ")).toContain("sessions change withheld");
    });

    it("joins one camp read in parts of a long page, the first statement standing", () => {
      const camp = "Nike Basketball Camp Regis University";
      const items = assembleItems([
        name("a", 0, camp), fact("a", 0, "items[].description", "Complete Skills Camp", "Complete Skills Camp"),
        fact("a", 0, "items[].city", "Denver", "Denver"),
        name("b", 0, camp), fact("b", 0, "items[].description", "For athletes ages 8-15", "For athletes ages 8-15"),
        fact("b", 0, "items[].contactPhone", "1-800-645-3226", "1-800-645-3226"),
        ...session("b", 0, "2027-06-14", "2027-06-17", "June 14-17, 2027"),
      ]);
      const selection = selectTargetItem(items, camp);
      if (!("item" in selection)) throw new Error(selection.detail);
      expect(selection.item.scalars.description?.candidateValue).toBe("Complete Skills Camp");
      expect(selection.item.scalars.contactPhone?.candidateValue).toBe("1-800-645-3226");
      expect(selection.item.scalars.name?.candidateValue).toBe(camp);
      expect(selection.item.schedules).toMatchObject([{ startDate: "2027-06-14", endDate: "2027-06-17" }]);
      expect(selection.item.schedules[0].displayLabel).toBeUndefined();
      expect(selection.item.conflictingValues).toEqual({});
    });

    it("gives dates and fees read under no heading of their own to the program above them", () => {
      // A long page is read in parts. The lower part holds the dates and
      // fees, and comes back named after a heading further down, or unnamed.
      const at = (start: number, ...facts: ExtractionProposal[]) =>
        facts.map(entry => ({ ...entry, provenance: { ...entry.provenance, locator: `chars:${start}-${start + 20}` } }));
      const fee = (id: string, start: number, amount: number, text: string) => at(start,
        fact(id, 0, "items[].pricing[].amount", amount, text, 0), fact(id, 0, "items[].pricing[].unit", "PER_SESSION", text, 0));
      const camp = "Leader in Training Program (LIT)";
      const heading = [...at(180, name("a", 0, "6th-8th Grade Leader in Training Program")),
        ...at(260, fact("a", 0, "items[].description", "For current grades 6-8", "For current grades 6-8"))];
      const dates = (id: string) => [
        ...at(1700, ...session(id, 0, "2027-06-07", "2027-06-25", "Starts: 06/07/2027 Ends: 06/25/2027")),
        ...fee(id, 1800, 2355, "Tuition: $2355"),
      ];
      const lower = [...dates("b"), ...at(3879, name("b", 0, "Dream Big Day Camp"),
        fact("b", 0, "items[].description", "We encourage personal growth", "We encourage personal growth"),
        fact("b", 0, "items[].city", "Parker", "Parker"))];

      const items = assembleItems([...heading, ...lower]);
      expect(items).toHaveLength(2);
      expect(selectTargetItem(items, camp, true)).toHaveProperty("reason", "ambiguous-multi-item");
      const selection = selectTargetItem(items, camp);
      if (!("item" in selection)) throw new Error(selection.detail);
      expect(selection.item.schedules).toMatchObject([{ startDate: "2027-06-07", endDate: "2027-06-25" }]);
      expect(selection.item.pricing).toMatchObject([{ amount: 2355 }]);
      // Only the dates and fees are taken. The rest describes whatever the part was named after.
      expect(selection.item.scalars.name?.candidateValue).toBe("6th-8th Grade Leader in Training Program");
      expect(selection.item.scalars.description?.candidateValue).toBe("For current grades 6-8");
      expect(selection.item.scalars.city).toBeUndefined();
      expect(selection.item.droppedEntries.join(" ")).toContain("in 2 parts");

      // A part that came back with no name has no heading either.
      const unnamed = selectTargetItem(assembleItems([...heading, ...dates("b")]), camp);
      expect("item" in unnamed && unnamed.item.schedules).toMatchObject([{ startDate: "2027-06-07" }]);

      // Dates under their own heading are that program's, whatever it is.
      const headed = assembleItems([...heading, ...at(1600, name("b", 0, "Summer Camp")), ...dates("b")]);
      expect(joinHeadlessParts(headed)).toBeUndefined();
      expect(selectTargetItem(headed, camp)).toHaveProperty("reason", "ambiguous-multi-item");
      // One answer that names both kept them apart on purpose.
      expect(joinHeadlessParts(assembleItems([...heading, ...dates("a").map(entry => ({ ...entry, pathIndices: [1, ...(entry.pathIndices ?? []).slice(1)] })),
        ...at(3879, name("a", 1, "Dream Big Day Camp"))]))).toBeUndefined();
      // A second program with nothing of its own to give is not a headless part.
      expect(joinHeadlessParts(assembleItems([...heading, ...lower, ...at(4200, name("c", 0, "Winter Camp"))]))).toBeUndefined();
    });

    it("reads the program on the page, not its entry in the page's menu", () => {
      // The menu lists every program. Each entry states a name and a link, and no dates.
      const menu = ["Baseball Camp", "Cooking Camp", "Soccer Camp"].flatMap((entry, index) => [name("a", index, entry),
        fact("a", index, "items[].websiteUrl", "https://camp.example/" + index, entry)]);
      const program = [name("b", 0, "Dream Big Baseball Camp – August"), ...session("b", 0, "2027-08-09", "2027-08-13", "Starts: 08/09/27 Ends: 08/13/27")];
      const items = assembleItems([...menu, ...program]);
      const selection = selectTargetItem(items, "Baseball Camp");
      if (!("item" in selection)) throw new Error(selection.detail);
      // The listing keeps the name it matched, and gains what the program states.
      expect(selection.item.scalars.name?.candidateValue).toBe("Baseball Camp");
      expect(selection.item.scalars.websiteUrl?.candidateValue).toBe("https://camp.example/0");
      expect(selection.item.schedules).toMatchObject([{ startDate: "2027-08-09", endDate: "2027-08-13" }]);
      expect(selection.item.schedules[0].displayLabel).toBeUndefined();
      // The same holds when staff gave the heading the menu entry uses.
      const headed = selectTargetItem(items, "Dream Big · Baseball", false, "Baseball Camp");
      expect("item" in headed && headed.item.schedules).toMatchObject([{ startDate: "2027-08-09" }]);

      // On a page other listings use, the menu entry is still all that matched.
      expect(selectTargetItem(items, "Baseball Camp", true)).toEqual({ item: items[0] });
      // The one program with facts is another program: the mention stands.
      const other = assembleItems([...menu, name("b", 0, "Winter Camp"), ...session("b", 0, "2026-12-21", "2026-12-23", "December 21-23, 2026")]);
      expect(selectTargetItem(other, "Baseball Camp")).toEqual({ item: other[0] });
      // Two programs with facts: no telling which is this camp, so the mention stands.
      const two = assembleItems([...menu, ...program, name("c", 0, "Baseball Camp for Teens"), ...session("c", 0, "2027-07-12", "2027-07-16", "July 12-16, 2027")]);
      expect(selectTargetItem(two, "Baseball Camp")).toEqual({ item: two[0] });
    });

    it("joins dates read under no heading to the heading staff copied from the page", () => {
      const at = (start: number, ...facts: ExtractionProposal[]) =>
        facts.map(entry => ({ ...entry, provenance: { ...entry.provenance, locator: `chars:${start}-${start + 20}` } }));
      const items = assembleItems([
        ...at(180, name("a", 0, "6th-8th Grade Leader in Training Program")),
        ...at(1700, ...session("b", 0, "2027-06-07", "2027-06-25", "Starts: 06/07/2027 Ends: 06/25/2027")),
        ...at(3879, name("b", 0, "Dream Big Day Camp")),
      ]);
      const selection = selectTargetItem(items, "Leader in Training Program (LIT)", false, "6th-8th Grade Leader in Training Program");
      if (!("item" in selection)) throw new Error(selection.detail);
      expect(selection.item.schedules).toMatchObject([{ startDate: "2027-06-07", endDate: "2027-06-25" }]);
      // A shared page still gives the heading's own item and nothing more.
      const shared = selectTargetItem(items, "Leader in Training Program (LIT)", true, "6th-8th Grade Leader in Training Program");
      expect("item" in shared && shared.item.schedules).toEqual([]);
    });

    it("reads a grid headed for the camp as one camp with many ways to attend", () => {
      // Sessions across the top, options down the side. Each option comes back as an item.
      const fee = (id: string, index: number, amount: number, text: string) => [
        fact(id, index, "items[].pricing[].amount", amount, text, 0), fact(id, index, "items[].pricing[].unit", "PER_SESSION", text, 0)];
      const one = session("a", 0, "2027-06-07", "2027-06-18", "June 7 - June 18, 2027");
      const two = session("a", 0, "2027-06-21", "2027-07-02", "June 21 - July 2, 2027").map(entry => ({ ...entry, pathIndices: [0, 1] }));
      const items = assembleItems([
        name("a", 0, "Explorers"), ...one, ...two, ...fee("a", 0, 1220, "$1,220 per session"),
        fact("a", 0, "items[].city", "Denver", "Denver"), fact("a", 0, "items[].description", "For rising kindergartners", "For rising kindergartners"),
        // Runs in the first session only, and costs more.
        name("b", 0, "Field Trips"), ...session("b", 0, "2027-06-07", "2027-06-18", "June 7 - June 18, 2027"), ...fee("b", 0, 1350, "$1,350 per session"),
        fact("b", 0, "items[].city", "Denver", "Denver"), fact("b", 0, "items[].description", "A trip every day", "A trip every day"),
      ]);
      expect(items).toHaveLength(2);
      const title = ["SUMMER 2027 CAMP ALDER GRID"];
      const selection = selectTargetItem(items, "Alder Camp", false, undefined, title);
      if (!("item" in selection)) throw new Error(selection.detail);
      const { item } = selection;
      // The sessions the options run in, once each. A fee says whose it is.
      expect(item.schedules.map(row => [row.startDate, row.endDate])).toEqual([["2027-06-07", "2027-06-18"], ["2027-06-21", "2027-07-02"]]);
      expect(item.pricing.map(row => [row.displayLabel, row.amount])).toEqual([["Explorers", 1220], ["Field Trips", 1350]]);
      // What every option agrees on is the camp's. What they say of themselves is not.
      expect(item.scalars.city?.candidateValue).toBe("Denver");
      expect(item.scalars.description).toBeUndefined();
      expect(item.scalars.name).toBeUndefined();
      expect(item.droppedEntries.join(" ")).toContain("lists 2 ways to attend it: Explorers, Field Trips");

      // Not on a page other listings use, nor one headed for something else, nor with no heading known.
      expect(selectTargetItem(items, "Alder Camp", true, undefined, title)).toHaveProperty("reason", "ambiguous-multi-item");
      expect(selectTargetItem(items, "Alder Camp", false, undefined, ["Birch Day School Programs"])).toHaveProperty("reason", "ambiguous-multi-item");
      expect(selectTargetItem(items, "Alder Camp")).toHaveProperty("reason", "ambiguous-multi-item");
      expect(combineOptions(items.slice(0, 1), "Alder Camp", title)).toBeUndefined();
      // An option that names the listing still wins by its name.
      const named = assembleItems([name("a", 0, "Alder Camp"), ...one, name("b", 0, "Field Trips"), fact("b", 0, "items[].city", "Denver", "Denver")]);
      expect(selectTargetItem(named, "Alder Camp", false, undefined, title)).toEqual({ item: named[0] });
    });

    it("reads the program the page is headed for when a later part only describes the place", () => {
      // The page is read in two parts. The second, about the place, comes back under a shorter name.
      const fee = [fact("a", 0, "items[].pricing[].amount", 2890, "$2,890", 0), fact("a", 0, "items[].pricing[].unit", "PER_SESSION", "$2,890", 0)];
      const items = assembleItems([
        name("a", 0, "Camp Alder Lake - 5th-6th Grade - 2-Week Overnight"), ...fee,
        ...session("a", 0, "2027-06-13", "2027-06-25", "06/13/27 - 06/25/27"),
        name("b", 0, "Camp Alder Lake"), fact("b", 0, "items[].description", "Camp Alder Lake is a magical place!", "Camp Alder Lake is a magical place!"),
      ]);
      expect(items).toHaveLength(2);
      const page = ["5th-6th Grade Overnight Summer Camps | Alder Adventures", "Camp Alder Lake Overnight Camp Camp Alder Lake - 5th-6th Grade - 2-Week Overnight"];
      const listing = "Alder Lake • 2 Weeks, Grades 5–6";
      const selection = selectTargetItem(items, listing, false, undefined, page);
      if (!("item" in selection)) throw new Error(selection.detail);
      expect(selection.item.scalars.name?.candidateValue).toBe("Camp Alder Lake - 5th-6th Grade - 2-Week Overnight");
      expect(selection.item.schedules).toMatchObject([{ startDate: "2027-06-13", endDate: "2027-06-25" }]);
      expect(selection.item.pricing).toHaveLength(1);
      // The place's own description is not the program's, and the reviewer is told a part was left out.
      expect(selection.item.scalars.description).toBeUndefined();
      expect(selection.item.droppedEntries.join(" ")).toContain("about “Camp Alder Lake”, gave no dates, fees or ages and was left out");

      // Not on a page other listings use, nor when the page's heading is unknown or names something else.
      expect(selectTargetItem(items, listing, true, undefined, page)).toHaveProperty("reason", "ambiguous-multi-item");
      expect(selectTargetItem(items, listing)).toHaveProperty("reason", "ambiguous-multi-item");
      expect(selectTargetItem(items, listing, false, undefined, ["Summer Programs | Alder Adventures"])).toHaveProperty("reason", "ambiguous-multi-item");
      // A second item with dates of its own is another program, whatever it is called.
      const dated = assembleItems([name("a", 0, "Camp Alder Lake - 5th-6th Grade - 2-Week Overnight"), ...fee,
        name("b", 0, "Camp Alder Lake"), ...session("b", 0, "2027-07-04", "2027-07-09", "07/04/27 - 07/09/27")]);
      expect(headedProgram(dated, page)).toBeUndefined();
      // So is one under a name the heading's program does not contain.
      const other = assembleItems([name("a", 0, "Camp Alder Lake - 5th-6th Grade - 2-Week Overnight"), ...fee, name("b", 0, "Birch Day School")]);
      expect(headedProgram(other, page)).toBeUndefined();
      // A part that named nothing and gave no dates, fees or ages is no program at all.
      const empty = assembleItems([name("a", 0, "Alder Lake Mini Camp (1st to 2nd - 3-Day Overnight)"), ...fee,
        fact("b", 0, "items[].city", "Evergreen", "Evergreen")]);
      expect(empty).toHaveLength(2);
      expect(selectTargetItem(empty, listing)).toEqual({ item: empty[0] });
      expect(selectTargetItem(empty, listing, true)).toHaveProperty("reason", "ambiguous-multi-item");
      // A one- or two-word name is a brand or a place, not a program's heading.
      const brand = assembleItems([name("a", 0, "Alder Lake"), ...fee, name("b", 0, "Alder")]);
      expect(headedProgram(brand, ["Alder Lake"])).toBeUndefined();
    });

    it("keeps a category once however many parts of the page name it", () => {
      const camp = "Winter Camp";
      const category = (id: string, index: number, text: string) => fact(id, index, "items[].categories[]", "MULTI_ACTIVITY", text, 0);
      const items = assembleItems([
        name("a", 0, "Winter Camp A"), category("a", 0, "field trips"),
        name("a", 1, "Winter Camp B"), category("a", 1, "museum trips"),
        name("a", 2, "Winter Camp 2"), category("a", 2, "art, basketball and more"),
      ]);
      expect(combineOwnPageItems(items, camp)!.categories.map(entry => entry.value)).toEqual(["MULTI_ACTIVITY"]);
      // The same camp read in two parts: the first part that says what kind of camp it is stands.
      const type = (id: string, index: number, value: string, text: string) => fact(id, index, "items[].campTypes[]", value, text, 0);
      const parts = assembleItems([
        name("a", 0, "Winter Camp"), type("a", 0, "SLEEPAWAY", "platform tents"), category("a", 0, "field trips"),
        name("b", 0, "Winter Camp"), type("b", 0, "SUMMER_DAY", "apply now"), fact("b", 0, "items[].categories[]", "SPORTS", "apply now", 0),
      ]);
      const whole = combineOwnPageItems(parts, camp)!;
      expect(whole.campTypes.map(entry => entry.value)).toEqual(["SLEEPAWAY"]);
      expect(whole.categories.map(entry => entry.value)).toEqual(["MULTI_ACTIVITY"]);
    });

    it("keeps an age range once however many parts of the page state it", () => {
      const camp = "Nike Girls Lacrosse Camp";
      const ages = (id: string, text: string) => [
        fact(id, 0, "items[].ageGroups[].minAge", 9, text, 0), fact(id, 0, "items[].ageGroups[].maxAge", 18, text, 0),
      ];
      const items = assembleItems([
        name("a", 0, camp), ...ages("a", "Skills Camp for Girls Ages 9-18"),
        name("b", 0, camp), ...ages("b", "Age Group: 9-18"),
        name("c", 0, camp), ...ages("c", "This camp is for athletes ages 9 to 18."),
      ]);
      expect(items.map(item => item.ageGroups.length)).toEqual([1, 1, 1]);
      expect(combineOwnPageItems(items, camp)!.ageGroups).toMatchObject([{ minAge: 9, maxAge: 18 }]);
    });

    it("matches a name through a year or a plural, and never a different program", () => {
      const bands = assembleItems([
        name("a", 0, "3rd-5th Grades | Junior Chef Summer Camp"), name("a", 1, "6th-8th Grades | Junior Chef Summer Camp"),
      ]);
      expect(combineOwnPageItems(bands, "Junior Chef Summer Camps 2025")).toBeDefined();
      // One session of this camp beside another program: nothing to combine, and no guess.
      const mixed = assembleItems([name("a", 0, "Winter Camp A"), name("a", 1, "Spring Break Camp")]);
      expect(combineOwnPageItems(mixed, "Winter Camp")).toBeUndefined();
      expect(selectTargetItem(mixed, "Winter Camp")).toHaveProperty("reason", "ambiguous-multi-item");
      // Numbered sessions belong to the camp the page names. Another program on the page is left out.
      const numbered = assembleItems([
        name("a", 0, "Kayitz 2027 Ramah in the Rockies"),
        name("a", 1, "Session 1A"), ...session("a", 1, "2027-06-14", "2027-06-27", "June 14 - 27, 2027"),
        name("a", 2, "Session 2 (A+B)"), ...session("a", 2, "2027-07-05", "2027-08-01", "July 5 - August 1, 2027"),
        name("a", 3, "Ramah Israel Seminar"), ...session("a", 3, "2027-06-20", "2027-07-30", "June 20 - July 30, 2027"),
      ]);
      const camp = combineOwnPageItems(numbered, "Ramah in the Rockies")!;
      // The item that only names the camp is the page's heading, not a session whose dates went unread.
      expect(camp.schedules.map(row => row.displayLabel)).toEqual(["Session 1A", "Session 2 (A+B)"]);
      expect(camp.scalars.name).toBeUndefined();
      // The same session read from two parts of the page is listed once.
      const twice = assembleItems([
        name("a", 0, "Winter Camp A"), ...session("a", 0, "2026-12-21", "2026-12-23", "December 21-23, 2026"),
        name("b", 0, "Winter Camp A"), ...session("b", 0, "2026-12-21", "2026-12-23", "Dec 21 - 23, 2026"),
        name("b", 1, "Winter Camp B"), ...session("b", 1, "2026-12-28", "2026-12-31", "Dec 28 - 31, 2026"),
      ]);
      expect(combineOwnPageItems(twice, "Winter Camp")!.schedules.map(row => row.displayLabel)).toEqual(["Winter Camp A", "Winter Camp B"]);
      // A dates page that lists numbered sessions and never repeats the camp's name is still its dates page.
      const datesPage = assembleItems([
        name("a", 0, "Session 1"), ...session("a", 0, "2027-06-14", "2027-06-27", "June 14 - 27, 2027"),
        name("a", 1, "Session 2"), ...session("a", 1, "2027-07-05", "2027-08-01", "July 5 - August 1, 2027"),
        name("a", 2, "Israel Seminar"), ...session("a", 2, "2027-06-20", "2027-07-30", "June 20 - July 30, 2027"),
      ]);
      expect(combineOwnPageItems(datesPage, "Ramah in the Rockies")!.schedules.map(row => row.displayLabel)).toEqual(["Session 1", "Session 2"]);
      // One numbered session beside other programs is not enough to call the page this camp's.
      expect(combineOwnPageItems(assembleItems([name("a", 0, "Session 1"), name("a", 1, "Israel Seminar")]), "Ramah in the Rockies")).toBeUndefined();
      expect(combineOwnPageItems(assembleItems([name("a", 0, "Winter Camp A")]), "Winter Camp")).toBeUndefined();
    });
  });

  it("keeps ambiguous programs apart even when their headings match", () => {
    for (const proposals of [
      [name("a"), city("a"), name("a", 1)],
      [name("a"), city("a"), name("b"), city("b")],
      [name("a"), name("b")],
      [name("a"), city("a"), name("b", 0, "Another camp")],
      [name("a"), city("a"), { ...name("b", 1), producedBy: undefined }],
    ]) {
      expect(selectTargetItem(assembleItems(proposals), "Pine Ridge Day Camps"))
        .toHaveProperty("reason", "ambiguous-multi-item");
    }
  });
});


it('keeps registration tied to its quoted day even when another year appears in the same excerpt', async () => {
  const excerpt = '2027 camp registration opens December 12, 2026';
  const providerFor = (value: string) => createReplayProvider([
    { fieldPath: 'items[].name', value: 'Pine', excerpt: 'Pine', locator: 'items[0]' },
    { fieldPath: 'items[].registrationOpenDate', value, excerpt, locator: 'items[0]' },
  ]).provider;
  for (const value of ['2026-12-12', '2027-12-12', '2026-12-13']) {
    const result = await runTraverseExtraction({
      content: '<main><h1>Pine</h1><p>' + excerpt + '</p></main>', sourceRef: SOURCE_REF, provider: providerFor(value),
    });
    const [item] = assembleItems(result.proposals);
    if (value === '2026-12-12') expect(item?.scalars.registrationOpenDate?.candidateValue).toBe(value);
    else expect(item?.refusedValues.registrationOpenDate).toEqual([value]);
  }
});
