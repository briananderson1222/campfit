import { describe, expect, it } from 'vitest';

import {
  describeExtractionFailure,
  describeIncompleteness,
  hitOutputCap,
  extractionIncompleteness,
  withholdListChangesFromIncompleteRun,
} from '@/lib/ingestion/extraction-completeness';
import type { ProposedChanges } from '@/lib/admin/types';

const INCOMPLETE = {
  reason: 'output-truncated' as const,
  coverage: [
    { chunk: 1, start: 0, end: 500, status: 'complete' as const },
    { chunk: 2, start: 450, end: 900, status: 'output-truncated' as const },
  ],
};

const tier = (label: string, amount: number) => ({ label, amount, unit: 'PER_WEEK', durationWeeks: null, ageQualifier: null, discountNotes: null });
const STANDARD = tier('Standard week', 425);
const EXTENDED = tier('Extended week', 525);
const EARLY = tier('Early bird', 395);

const CHANGES: ProposedChanges = {
  city: { old: 'Denver', new: 'Boulder', mode: 'update' },
  // Read text held Standard and a new Early bird tier; Extended sat in unread text.
  pricing: { old: [STANDARD, EXTENDED], new: [STANDARD, EARLY], mode: 'update' },
  // Read text held only an existing tag: nothing to add.
  campTypes: { old: ['SUMMER_DAY', 'OVERNIGHT'], new: ['summer_day'], mode: 'update' },
  ageGroups: { old: [], new: [{ label: 'Ages 6-9' }], mode: 'populate' },
  // Provider-source records diff lists against nothing: no current list to merge with.
  schedules: { old: null, new: [{ label: 'Week 1' }], mode: 'add_items' },
};

describe('extraction completeness', () => {
  it('reads the marker only from Traverse partial', () => {
    expect(extractionIncompleteness({})).toBeUndefined();
    expect(extractionIncompleteness(undefined)).toBeUndefined();
    expect(extractionIncompleteness({ partial: { reason: 'output-truncated', completedChunks: 2, remainingChunks: 0 }, coverage: INCOMPLETE.coverage }))
      .toEqual(INCOMPLETE);
  });

  it('names the reason and the ranges not fully read', () => {
    expect(describeIncompleteness(INCOMPLETE)).toBe('extraction incomplete (output-truncated): 1 of 2 text range(s) not fully read');
  });

  it('withholds every list change except one into an empty field, keeps scalars, and names what it withheld', () => {
    const { changes, warnings, withheldFields, populatedFields } = withholdListChangesFromIncompleteRun(CHANGES, INCOMPLETE);
    expect(populatedFields).toEqual(['ageGroups']);
    expect(Object.keys(changes).sort()).toEqual(['ageGroups', 'city']);
    expect(withheldFields.sort()).toEqual(['campTypes', 'pricing', 'schedules']);
    expect(warnings.every((w) => w.includes('change withheld'))).toBe(true);
  });

  it('changes nothing on a complete run', () => {
    expect(withholdListChangesFromIncompleteRun(CHANGES, undefined)).toEqual({ changes: CHANGES, warnings: [], withheldFields: [], populatedFields: [] });
  });

  it('detects an output-cap stop from the reason or any coverage range', () => {
    expect(hitOutputCap(INCOMPLETE)).toBe(true);
    expect(hitOutputCap({ reason: 'provider-failure', coverage: INCOMPLETE.coverage })).toBe(true);
    expect(hitOutputCap({ reason: 'provider-failure', coverage: [{ chunk: 1, start: 0, end: 5, status: 'unread', reason: 'provider-failure' }] })).toBe(false);
  });
});

describe("a failed read in the staff queue", () => {
  it.each([
    ["lookout-check:forage:robots-denied: disallowed", "ROBOTS_BLOCKED"],
    ["lookout-check:forage:http-error: HTTP 429 from https://example.test", "BLOCKED"],
    ["lookout-check:forage:network: connection lost", "FETCH_FAILURE"],
    ["http-error: HTTP 415 from https://example.test/flyer.png", "NOT_TEXT"],
    ["http-error: One of this camp's pages could not be read (https://example.test/grid.pdf): HTTP 415 from https://example.test/grid.pdf", "NOT_TEXT"],
    ["lookout-baseline:traverse-recrawl:no-items: no matches", "NO_ITEMS"],
    ["lookout-baseline:corrupt-state: error", "OTHER"],
  ])("classifies the underlying reason for %s", async (message, expected) => {
    const { classifyError } = await import("@/lib/admin/crawl-error-kind");
    expect(classifyError(message)).toBe(expected);
  });

  it("distinguishes a length limit from a missing tool result without persisting provider warnings", () => {
    const error = "no dispatched chunk returned a usable answer";
    const coverage = [{ chunk: 1, start: 0, end: 50, status: "unread", reason: "missing-tool-call" }] as const;
    const warnings = ["chunk 1/1 (chars:0-50): response truncated at maxTokens; proposals may be incomplete", "private response"];
    expect(describeExtractionFailure(error, warnings, coverage)).toBe("No usable answer. The response reached its length limit.");
    expect(describeExtractionFailure(error, [], INCOMPLETE.coverage)).toContain("length limit");
    expect(describeExtractionFailure(error, [], coverage)).toContain("did not submit");
    expect(describeExtractionFailure(error, ["private response"])).not.toContain("private");
    expect(describeExtractionFailure("http-error: HTTP 404", warnings)).toBe("http-error: HTTP 404");
  });
});
