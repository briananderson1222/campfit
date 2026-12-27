/**
 * traverse-item-grouping.ts — regroups traverse's flat `ExtractionProposal[]`
 * (from the per-item `CAMP_TARGET_SCHEMA` in traverse-schema.ts) back into
 * one structured record PER SOURCE ITEM (per camp/course/program on the
 * page), using `ExtractionProposal.pathIndices` (present since
 * @kontourai/traverse@0.4.0).
 *
 * This is the engine that kills the "cross-band stitching" failure class the
 * slice-2b adjudication flagged (docs/traverse-adjudication-2026-07.md): with
 * the old single-entity schema, a proposal like "ageGroups[].minAge" and
 * another "ageGroups[].maxAge" had no way to know if they came from the SAME
 * age band on the page — they were composed into one record regardless,
 * sometimes stitching unrelated bands together (Denver: minAge from "Ages
 * 5-6", maxAge from an unrelated "ages 15-17" teen workshop).
 *
 * How grouping works:
 *  - `pathIndices[0]` (present whenever the model echoed an indexed
 *    `items[N]...` source path — see traverse-schema.ts's header) identifies
 *    WHICH item/camp a proposal belongs to. Absent `pathIndices` (the model
 *    used the un-indexed declared path directly, valid for a single-item
 *    page) is treated as item 0.
 *  - `pathIndices[1]`, when present, identifies which nested row (age band /
 *    session / price tier) — or, for the enum-array families below, which
 *    array SLOT (e.g. `campTypes[N]`) — within that item a `ageGroups[]` /
 *    `schedules[]` / `pricing[]` / `campTypes[]` / `categories[]` field
 *    belongs to — so a camp's own ages/dates/price/types/categories come
 *    ONLY from its own item, never a different one.
 *  - When a provider does not index a nested array at all (valid when an
 *    item genuinely has only one band/session/price/type/category), proposals
 *    for that field are paired POSITIONALLY in encounter order — still
 *    scoped to the correct ITEM (no cross-camp stitching is possible either
 *    way), and a warning is recorded so this degraded-but-still-item-scoped
 *    path stays visible rather than silent.
 *
 * Each model call numbers its own items, often starting with item zero.
 * Traverse stamps proposals with producedBy.requestDigest. Keep different
 * requests separate, even when each one only yielded a single item. Older
 * recordings without attribution retain the index and locator fallback.
 *
 * ENUM-ARRAY FAMILIES (traverse-recrawl-cutover, 2026-07, AC5): `campTypes`
 * and `categories` are lists of enum STRINGS on one item — declared in
 * traverse-schema.ts as `items[].campTypes[]` / `items[].categories[]` — not
 * row objects with multiple sub-fields like `ageGroups[]`/`schedules[]`/
 * `pricing[]`. `assembleEnumArrayEntries()` below is the matching
 * reconstruction logic: it groups a field's proposals by `pathIndices[1]`
 * (the array slot) when indexed, falls back to encounter order when not, and
 * de-duplicates repeated identical values (keeping the highest-confidence
 * occurrence) — a provider is free to emit the same tag/category more than
 * once across chunks without producing a duplicated array entry downstream.
 */

import type { ExtractionProposal } from "@kontourai/traverse";
import type { PricingUnit } from "@/lib/types";
import { isValidHttpUrl } from "@/lib/admin/onboarding-validation";
import { citesGrades, gradeEvidenceMatches } from "./grade-evidence";
import { citationContext, isTestimonial, isTrainingProgram } from "./evidence-scope";
import { plainLabel, sessionLabel } from "./plain-label";
import { validAgeBounds } from "@/lib/age-bounds";
import { assignGlobalItemIndices, hasMixedItemIndices } from "./traverse-item-indices";
export { assignGlobalItemIndices } from "./traverse-item-indices";
import { bookingWeek } from "./booking-week";
import { canonicalTime, readTimes, textStatesOnlyRange, textStatesTime } from "./session-time";
import { ownDateLine } from "./session-own-line";
import { numericRangeLine } from "./session-range-line";
import { addressesUnderSameText } from "./repeated-link";
import { hasImpossibleSessionDay, registrationDateInQuote, sessionYearFromPage, statesADate, yearOnADateLine, type YearCitation } from "./session-year";
import {
  CAMP_TARGET_SCHEMA,
  ENUM_ARRAY_SCHEMA_PATHS,
  ITEMS_ARRAY_PREFIX,
  PRICING_UNIT_VALUES,
  SCALAR_SCHEMA_PATHS,
  type EnumArraySchemaPath,
  type ItemFieldPath,
} from "./traverse-schema";

/** One nested array field family this module reconstructs full rows for. */
const NESTED_ARRAY_FIELDS: Record<string, string[]> = {
  "ageGroups[]": ["minAge", "maxAge", "minGrade", "maxGrade"],
  "schedules[]": ["startDate", "endDate", "startTime", "endTime"],
  "pricing[]": ["amount", "unit"],
  "socialLinks[]": ["platform", "url"],
};

/** Schema entry per path relative to one item (`category`, `campTypes[]`, `schedules[].startDate`, ...). */
const SCHEMA_BY_REL_PATH = new Map(
  CAMP_TARGET_SCHEMA.map((field) => [field.path.slice(ITEMS_ARRAY_PREFIX.length), field] as const),
);

/** "HH:MM" on a 24-hour clock, in the stored spelling, or null. */
function twentyFourHourAnswer(value: unknown): string | null {
  const m = typeof value === "string" ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim()) : null;
  if (!m) return null;
  const hour = Number(m[1]);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${m[2]} ${hour >= 12 ? "PM" : "AM"}`;
}

/** The per-session time leaves, relative to one item. */
const SESSION_TIME_PATHS = new Set(["schedules[].startTime", "schedules[].endTime"]);

/** The per-session date leaves, relative to one item. */
const SESSION_DATE_PATHS = new Set(["schedules[].startDate", "schedules[].endDate"]);

/** Where a camp meets. None of these is read from a mailing address. */
const LOCATION_PATHS = new Set(["city", "neighborhood", "address", "state", "zip"]);
const PO_BOX_RE = /\bP\.?\s?O\.?\s*Box\b|\bPost\s+Office\s+Box\b/i;

/** Why a date whose cited text does not state its year is refused. */
const YEAR_NOT_IN_QUOTE = "its year is not stated in the cited text";

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

/** A real calendar date written `YYYY-MM-DD` (optionally followed by a time). "June 1" is not one: it has no year. */
function isIsoCalendarDate(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const day = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

/**
 * Check one proposed value against its schema entry's declared type. Traverse
 * annotates a mismatch (`evidenceMatch.schema`) but never drops the proposal,
 * and the structured-output schema types every value as a plain string, so a
 * provider can return any text for an enum, or "June 1" for a date. This is
 * where such a value is refused: it is never part of a proposed change, and it
 * is reported (see `AssembledItem.refusedValues`).
 *
 * A date must also have its year in the excerpt it cites. A session date
 * refused only for that may still take its year from another excerpt on the
 * page (session-year.ts, applied in `assembleItems`).
 *
 * An enum is matched ignoring case and surrounding space and returned in its
 * declared spelling ("Instagram" is `instagram`); nothing looser than that.
 */
function screenValue(relPath: string, value: unknown, excerpt: string): { ok: true; value: unknown } | { ok: false; why: string } {
  const field = SCHEMA_BY_REL_PATH.get(relPath);
  if (!field) return { ok: true, value };
  // Review apply requires a complete URL. A relative link may refer to a
  // redirected page or a different base, so leave it for staff to check.
  if ((relPath === "applicationUrl" || relPath === "websiteUrl") &&
      (typeof value !== "string" || !value || !isValidHttpUrl(value))) {
    return { ok: false, why: "check the full http or https address on the provider page" };
  }
  // A P.O. Box is where an organisation gets its mail, usually in the page's
  // footer. No camp meets there, so its town is not the camp's town.
  if (LOCATION_PATHS.has(relPath) && PO_BOX_RE.test(excerpt)) {
    return { ok: false, why: "the cited text is a mailing address (a P.O. Box), not where the camp meets" };
  }
  if (SESSION_TIME_PATHS.has(relPath)) {
    // A session time is a clock time with its half of the day, and the text
    // it cites must state that time (session-time.ts); the time-of-day
    // analogue of the year-in-quote rule for dates below.
    // A model answering in 24-hour form ("12:00", "16:00") is read as that
    // clock time; it still counts only when the cited text states it with
    // its am/pm (below), so this reads the answer, it does not guess.
    const canonical = canonicalTime(value) ?? twentyFourHourAnswer(value);
    if (canonical === null) return { ok: false, why: "not a clock time with its am/pm" };
    return textStatesTime(canonical, excerpt)
      ? { ok: true, value: canonical }
      : { ok: false, why: "the time is not stated in the cited text" };
  }
  switch (field.type) {
    case "enum": {
      const allowed = field.enumValues ?? [];
      const wanted = String(value).trim().toLowerCase();
      const canonical = allowed.find((candidate) => candidate.toLowerCase() === wanted);
      return canonical === undefined
        ? { ok: false, why: `not one of the allowed values (${allowed.join(", ")})` }
        : { ok: true, value: canonical };
    }
    case "date":
      if (!isIsoCalendarDate(value)) return { ok: false, why: "not a full calendar date (YYYY-MM-DD)" };
      // A provider asked for YYYY-MM-DD will supply a year the text does not
      // state ("December 21" becomes this year, or next). The cited excerpt
      // must carry the year, or the date is a guess. For a session date the
      // year must be on a line of the excerpt that states a date: a citation
      // stretched up to a heading is not the date's own text, and such a
      // year is taken only by the session-year rules (session-year.ts).
      if (SESSION_DATE_PATHS.has(relPath)) {
        if (hasImpossibleSessionDay(excerpt)) return { ok: false, why: "the source lists an impossible date" };
        return yearOnADateLine(excerpt, value as string, relPath.endsWith("endDate") ? "end" : "start")
          ? { ok: true, value }
          : { ok: false, why: YEAR_NOT_IN_QUOTE };
      }
      if (relPath === "registrationOpenDate" || relPath === "registrationCloseDate") {
        return registrationDateInQuote(excerpt, value as string)
          ? { ok: true, value }
          : { ok: false, why: "the citation does not give this exact registration day, month and year" };
      }
      return excerpt.includes((value as string).slice(0, 4))
        ? { ok: true, value }
        : { ok: false, why: YEAR_NOT_IN_QUOTE };
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? { ok: true, value } : { ok: false, why: "not a number" };
    case "boolean":
      return typeof value === "boolean" ? { ok: true, value } : { ok: false, why: "not true or false" };
    default:
      return { ok: true, value };
  }
}

export interface FieldProposal {
  candidateValue: unknown;
  /** The provider's self-report, absent when it gave none (Traverse 2.0+). Never defaulted. */
  confidence?: number;
  excerpt: string;
  locator: string;
  extractor: string;
  /**
   * Set when `candidateValue` failed its schema type check (see `screenValue`);
   * holds why. The proposal keeps its place so positional pairing of the
   * other sub-fields is not shifted, but its value is never used.
   */
  refused?: string;
}

/** One reconstructed entry of an enum-array family (e.g. one campTypes[] tag). */
export interface EnumArrayEntry {
  value: string;
  confidence?: number;
  excerpt: string;
  locator: string;
}

export interface AssembledItem {
  /** the source item index (pathIndices[0], or 0 when the model didn't index). */
  itemIndex: number;
  /** bare scalar field -> its single proposal (e.g. "name", "city"). */
  scalars: Partial<Record<ItemFieldPath, FieldProposal>>;
  /** each entry is one age band, fully reconstructed from its own excerpt(s). `locator` is where `label` sits in the prepared text. */
  ageGroups: { minAge: number | null; maxAge: number | null; minGrade?: number | null; maxGrade?: number | null; label: string; locator: string; confidence?: number }[];
  /**
   * each entry is one session, fully reconstructed from its own excerpt(s).
   * `label`/`locator` cite its dates. `startTime`/`endTime` are set only when
   * the page states both (each in the text it cites, see `screenValue`), and
   * `timeCitations` then holds that text: one entry per distinct excerpt.
   * A time the page does not state is null, never a default.
   */
  schedules: {
    startDate: string | null;
    endDate: string | null;
    startTime: string | null;
    endTime: string | null;
    timeCitations: { excerpt: string; locator: string }[];
    /** Present when the time is the page's one daily time applied to every session: the page line it was read from. */
    timePageWideLine?: string;
    /**
     * Present when the dates' own text states no year and the year was taken
     * from another excerpt on the page (session-year.ts): that excerpt, verbatim,
     * and its `chars:` locator. The reviewer sees it beside the session.
     */
    yearCitation?: YearCitation;
    /** Short title for an identified booking option. The full heading remains the citation. */
    displayLabel?: string;
    /**
     * Who this session is for, when the page states it under this session
     * alone ("Session 1A ... Fall 2027 Grade 2nd - 6th"). Absent otherwise:
     * the camp's age groups apply.
     */
    minGrade?: number | null;
    maxGrade?: number | null;
    minAge?: number | null;
    maxAge?: number | null;
    label: string;
    locator: string;
    confidence?: number;
  }[];
  /**
   * each entry is one price tier, fully reconstructed from its own excerpt(s).
   * A tier missing its amount or unit is never defaulted (a missing amount is
   * not 0, a missing unit is not PER_WEEK). If ANY tier on the item is
   * missing one, `pricing` is empty: approving a pricing change replaces the
   * camp's whole price list (review-apply deletes and re-inserts), so a
   * partial list would delete the tiers that could not be extracted.
   */
  pricing: { amount: number; unit: PricingUnit; label: string; locator: string; confidence?: number;
    /** Whose fee this is, when the row came from one named session of a combined camp. `label` stays the citation. */
    displayLabel?: string }[];
  /**
   * Values the provider proposed that failed their field's type check (an
   * enum member outside the allowed set, a date with no year), keyed by item
   * field (`campTypes`, `category`, `schedules`, ...). They are never part of
   * a proposed value; each is also an operator warning.
   */
  refusedValues: Record<string, string[]>;
  /**
   * Scalar fields for which the page states more than one distinct value
   * (Traverse 4.1 asks for one proposal per distinct value), with the values.
   * None of them is taken as the field's value: picking the first would hide
   * the disagreement from the reviewer. Each is also an operator warning.
   */
  conflictingValues: Record<string, string[]>;
  /**
   * Entries left out of a proposed list or object because another entry with
   * the same values was kept: a session on the same dates under another label,
   * a second URL for the same social platform. One sentence each, for the
   * review page. Exact repeats are not listed.
   */
  droppedEntries: string[];
  /**
   * The sessions that were read in full when another session entry was
   * dropped and `schedules` was therefore left empty. A partial list must not
   * replace a listing's sessions, but it can fill a listing that has none:
   * nothing is archived. Only the recrawl adapter decides that.
   */
  partialSchedules?: AssembledItem["schedules"];
  /**
   * Present when this one item carries more than one distinct `name`: the
   * page lists several programs and the provider did not separate them.
   * The recrawl adapter rejects this mixed item before computing a diff.
   * `names` are the programs seen. No single program's name
   * is taken as the item's name, and a scalar the programs disagree on is not
   * taken from any one of them (`withheldFields`); list fields combine every
   * program's entries.
   */
  multiProgram?: { names: string[]; withheldFields: string[] };
  /**
   * Notes an operator needs even when no proposal is created: each dropped
   * price tier, and the withheld pricing change. Also included in `warnings`.
   * Crawl pipelines copy these into the run's camp log.
   */
  operatorWarnings: string[];
  /** every distinct camp-type tag proposed for this item (enum-array family, not row objects). */
  campTypes: EnumArrayEntry[];
  /** every distinct category proposed for this item (enum-array family, not row objects). */
  categories: EnumArrayEntry[];
  /** every proposal that contributed to this item, for audit (rawExtraction). */
  allProposals: ExtractionProposal[];
  /** non-fatal notes, e.g. positional-pairing fallback used for an unindexed nested field. */
  warnings: string[];
}

function toFieldProposal(p: ExtractionProposal, relPath: string): FieldProposal {
  const screened = screenValue(relPath, p.candidateValue, p.provenance.excerpt);
  return {
    candidateValue: screened.ok ? screened.value : p.candidateValue,
    ...(screened.ok ? {} : { refused: screened.why }),
    ...(p.confidence === undefined ? {} : { confidence: p.confidence }),
    excerpt: p.provenance.excerpt,
    locator: p.provenance.locator,
    extractor: p.extractor,
  };
}

interface RelativeProposal {
  /** fieldPath with the "items[]." prefix stripped, e.g. "name" or "ageGroups[].minAge". */
  relPath: string;
  /** pathIndices[1] when present — the nested row (or enum-array slot) this belongs to. */
  subIndex?: number;
  proposal: ExtractionProposal;
}

/** Group a full extraction's proposals by their (chunk-rebased) source item. */
function groupByItemIndex(
  proposals: ExtractionProposal[]
): { groups: Map<number, RelativeProposal[]>; chunkBoundaryIndices: Set<number> } {
  const { items, chunkBoundaryIndices } = assignGlobalItemIndices(proposals);
  const groups = new Map<number, RelativeProposal[]>();
  for (const { globalIndex, proposal: p } of items) {
    const relPath = p.fieldPath.slice(ITEMS_ARRAY_PREFIX.length);
    const subIndex = p.pathIndices && p.pathIndices.length > 1 ? p.pathIndices[1] : undefined;
    const list = groups.get(globalIndex) ?? [];
    list.push({ relPath, subIndex, proposal: p });
    groups.set(globalIndex, list);
  }
  return { groups, chunkBoundaryIndices };
}

/**
 * Reconstruct full rows for one nested array family (e.g. ageGroups[]) within
 * one item, from its relative proposals. Indexed entries (pathIndices[1]
 * present) group exactly by that index; un-indexed entries pair positionally
 * per sub-field in encounter order. Returns rows in index order (indexed
 * rows first, by index; then positional rows), plus any warnings.
 */
function assembleNestedRows(
  entries: RelativeProposal[],
  subFields: string[]
): { rows: Map<string, FieldProposal>[]; warnings: string[] } {
  const warnings: string[] = [];
  const indexedRows = new Map<number, Map<string, FieldProposal>>();
  const unindexedQueues = new Map<string, FieldProposal[]>();

  for (const entry of entries) {
    // relPath looks like "ageGroups[].minAge" — the sub-field is the last segment.
    const subField = entry.relPath.split(".").pop() ?? entry.relPath;
    if (!subFields.includes(subField)) continue;
    const fp = toFieldProposal(entry.proposal, entry.relPath);
    if (entry.subIndex !== undefined) {
      const row = indexedRows.get(entry.subIndex) ?? new Map<string, FieldProposal>();
      // A strict answer can still assign two values to the same cell. Never
      // let the last value silently replace the first, even on a third repeat.
      const previous = row.get(subField);
      if (previous && previous.candidateValue !== fp.candidateValue) {
        row.set(subField, { ...previous, refused: "conflicting values for the same row" });
      } else if (!previous || fp.refused) {
        row.set(subField, fp);
      }
      indexedRows.set(entry.subIndex, row);
    } else {
      const q = unindexedQueues.get(subField) ?? [];
      q.push(fp);
      unindexedQueues.set(subField, q);
    }
  }

  const positionalRowCount = Math.max(0, ...subFields.map((f) => (unindexedQueues.get(f) ?? []).length));
  if (positionalRowCount > 0) {
    warnings.push(
      `nested field group [${subFields.join(",")}] had un-indexed proposals — paired ${positionalRowCount} row(s) positionally by encounter order (still item-scoped, not cross-item)`
    );
  }
  const positionalRows: Map<string, FieldProposal>[] = [];
  for (let i = 0; i < positionalRowCount; i++) {
    const row = new Map<string, FieldProposal>();
    for (const f of subFields) {
      const q = unindexedQueues.get(f);
      if (q && q[i]) row.set(f, q[i]);
    }
    positionalRows.push(row);
  }

  const rows = [
    ...[...indexedRows.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row),
    ...positionalRows,
  ];
  return { rows, warnings };
}

/**
 * Reconstruct one enum-array family's entries (e.g. campTypes[]) within one
 * item, from its relative proposals. Unlike {@link assembleNestedRows}, each
 * entry is a single scalar value (no sub-fields) — so indexed proposals
 * (pathIndices[1] present) are keyed directly by that slot index, and
 * un-indexed proposals are appended in encounter order. Identical values
 * (a provider re-affirming the same tag across chunks, or emitting it twice
 * within one chunk) are de-duplicated, keeping the highest-confidence
 * occurrence, so the reconstructed array never carries a repeated tag.
 */
function assembleEnumArrayEntries(
  entries: RelativeProposal[]
): { rows: EnumArrayEntry[]; refused: FieldProposal[]; warnings: string[] } {
  const warnings: string[] = [];
  const indexedRows = new Map<number, FieldProposal>();
  const unindexedRows: FieldProposal[] = [];

  for (const entry of entries) {
    const fp = toFieldProposal(entry.proposal, entry.relPath);
    if (entry.subIndex !== undefined) {
      indexedRows.set(entry.subIndex, fp);
    } else {
      unindexedRows.push(fp);
    }
  }

  if (unindexedRows.length > 0) {
    warnings.push(
      `enum-array field had ${unindexedRows.length} un-indexed proposal(s) — appended in encounter order (still item-scoped, not cross-item)`
    );
  }

  const ordered: FieldProposal[] = [
    ...[...indexedRows.entries()].sort((a, b) => a[0] - b[0]).map(([, fp]) => fp),
    ...unindexedRows,
  ];

  const byValue = new Map<string, EnumArrayEntry>();
  for (const fp of ordered) {
    if (fp.refused) continue;
    const value = String(fp.candidateValue);
    const candidate: EnumArrayEntry = { value, ...(fp.confidence === undefined ? {} : { confidence: fp.confidence }), excerpt: fp.excerpt, locator: fp.locator };
    const existing = byValue.get(value);
    // A later duplicate replaces the kept one only when both reported a
    // confidence and the later one is higher; an unreported confidence is
    // not ranked as low or high.
    if (!existing || (candidate.confidence !== undefined && existing.confidence !== undefined && candidate.confidence > existing.confidence)) {
      byValue.set(value, candidate);
    }
  }

  return { rows: [...byValue.values()], refused: ordered.filter((fp) => fp.refused), warnings };
}

/** One citation per distinct excerpt, in order. */
function distinctCitations(parts: readonly FieldProposal[]): { excerpt: string; locator: string }[] {
  const seen = new Map<string, { excerpt: string; locator: string }>();
  for (const part of parts) {
    const key = `${part.excerpt}\u0000${part.locator}`;
    if (!seen.has(key)) seen.set(key, { excerpt: part.excerpt, locator: part.locator });
  }
  return [...seen.values()];
}

function rowExcerpt(row: Map<string, FieldProposal>): string {
  return [...row.values()][0]?.excerpt ?? "";
}

/** Locator of the same proposal {@link rowExcerpt} takes its excerpt from. */
function rowLocator(row: Map<string, FieldProposal>): string {
  return [...row.values()][0]?.locator ?? "";
}

/** Distinct values in first-seen order, compared case- and whitespace-insensitively; the first spelling is kept. */
function distinctValues(values: readonly unknown[]): string[] {
  const seen = new Map<string, string>();
  for (const value of values) {
    const text = typeof value === "string" ? value.trim() : JSON.stringify(value);
    const key = text.toLowerCase().replace(/\s+/g, " ");
    if (!seen.has(key)) seen.set(key, text);
  }
  return [...seen.values()];
}

/** The operator-facing sentence for {@link AssembledItem.multiProgram}. */
export function multiProgramWarning(multiProgram: { names: readonly string[]; withheldFields: readonly string[] }): string {
  const others = multiProgram.withheldFields.filter((field) => field !== "name");
  return `page lists ${multiProgram.names.length} programs (${multiProgram.names.map((name) => `"${name}"`).join(", ")}) that were not separated into items — the camp name is not proposed from any one program`
    + (others.length > 0 ? `; ${others.join(", ")} not proposed because the programs state different values` : "")
    + "; list fields combine every program's entries";
}

/** The operator-facing sentence for one entry of {@link AssembledItem.conflictingValues}. */
export function conflictingValuesWarning(field: string, values: readonly string[]): string {
  return `${field}: the page states ${values.length} different values (${values.map((value) => `"${value}"`).join(", ")}) — none is proposed; a reviewer must choose`;
}

/** Keep the first row for each key; report how many repeats were dropped. */
function dedupeRows<T extends { label: string }>(
  rows: readonly T[],
  key: (row: T) => string,
): { rows: T[]; dropped: number; droppedLabels: { kept: string; dropped: string }[] } {
  const seen = new Map<string, T>();
  const kept: T[] = [];
  const droppedLabels: { kept: string; dropped: string }[] = [];
  let dropped = 0;
  for (const row of rows) {
    const k = key(row);
    const first = seen.get(k);
    if (first) {
      dropped++;
      // Same values under a different label is a row a reviewer may want
      // (another program's session on the same dates), so it is reported.
      if (first.label !== row.label) droppedLabels.push({ kept: first.label, dropped: row.label });
      continue;
    }
    seen.set(k, row);
    kept.push(row);
  }
  return { rows: kept, dropped, droppedLabels };
}

/**
 * One session listed more than once (a summary line and a card) is one
 * session: rows on the same dates are merged. A time stated by one copy is
 * the session's time. Rows on the same dates with DIFFERENT stated times are
 * different sessions (a morning and an afternoon session), one each; a copy
 * with no time is then not assigned to either.
 */
function mergeSessionCopies(rows: readonly AssembledItem["schedules"][number][]): {
  rows: AssembledItem["schedules"][number][];
  dropped: number;
  droppedLabels: { kept: string; dropped: string }[];
} {
  const groups = new Map<string, AssembledItem["schedules"][number][]>();
  for (const row of rows) {
    const key = JSON.stringify([row.startDate, row.endDate]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const kept: AssembledItem["schedules"][number][] = [];
  const droppedLabels: { kept: string; dropped: string }[] = [];
  let dropped = 0;
  for (const copies of groups.values()) {
    const timed = new Map<string, AssembledItem["schedules"][number]>();
    for (const row of copies) {
      if (row.startTime !== null && row.endTime !== null && !timed.has(`${row.startTime}|${row.endTime}`)) timed.set(`${row.startTime}|${row.endTime}`, row);
    }
    const keep = timed.size > 0 ? [...timed.values()] : [copies[0]!];
    kept.push(...keep);
    for (const row of copies) {
      if (keep.includes(row)) continue;
      dropped++;
      if (row.label !== keep[0]!.label) droppedLabels.push({ kept: keep[0]!.label, dropped: row.label });
    }
  }
  // Keep the page's order.
  kept.sort((a, b) => rows.indexOf(a) - rows.indexOf(b));
  return { rows: kept, dropped, droppedLabels };
}

function parsePricingUnit(fp: FieldProposal | undefined): PricingUnit | null {
  const value = fp && !fp.refused ? fp.candidateValue : undefined;
  return typeof value === "string" && (PRICING_UNIT_VALUES as readonly string[]).includes(value)
    ? (value as PricingUnit)
    : null;
}

function parsePricingAmount(fp: FieldProposal | undefined): number | null {
  const value = fp && !fp.refused ? fp.candidateValue : undefined;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** A sub-field's value, or null when it is absent or was refused. */
function acceptedValue<T>(fp: FieldProposal | undefined): T | null {
  return fp && !fp.refused ? ((fp.candidateValue as T | undefined) ?? null) : null;
}

/**
 * Mean of a set of self-reported confidences, rounded to 2dp — or undefined
 * when the set is empty or any member reported none. Traverse 2.0 made
 * confidence optional; a mean over only the members that reported one would
 * present a number for values the provider never scored.
 */
export function meanReportedConfidence(values: readonly (number | undefined)[]): number | undefined {
  if (values.length === 0 || values.some((value) => value === undefined)) return undefined;
  const known = values as readonly number[];
  return Math.round((known.reduce((sum, value) => sum + value, 0) / known.length) * 100) / 100;
}

function withConfidence(confidence: number | undefined): { confidence?: number } {
  return confidence === undefined ? {} : { confidence };
}

function rowConfidence(row: Map<string, FieldProposal>): number | undefined {
  return meanReportedConfidence([...row.values()].map((value) => value.confidence));
}

/**
 * Attach a stated start and end time to each dated session row, or none.
 *
 * A session gets a time only from text that unambiguously belongs to it, and
 * that is decided from the prepared page text, never from how narrowly the
 * model cut its citation. Without the prepared text no time is attached.
 *
 * A pair is a time only when its start and end are cited from the SAME text,
 * that text states exactly one range, this one, with its end after its start
 * (session-time.ts), and the rest of the text's LINE states no other time
 * ("Half-day 9am-12pm / full-day 9am-3pm" cited as "9am-3pm" is refused).
 *
 * Whose time it is, by the line it is on (a list item, a table row; blank
 * lines are not lines):
 *  - the line of exactly one session's dates: that session's;
 *  - lines below one session's dates and above the next session's, when
 *    the page text shows that layout throughout: no time above the first
 *    session, and one range or none under each (`hoursBelowEachSession`).
 *    The repetition is what says each session has its hours under it;
 *  - any other line is never one session's: one card's time on a line of
 *    its own, above or below its dates, is refused, because position alone
 *    does not say which card it belongs to (the steward-entry guidance
 *    covers it);
 *  - the camp's daily time, for every session without one, only when its
 *    line is before the first session line and not right above it (after or
 *    among the session lines it may be the last card's own time), states no
 *    date and names no session,
 *    neither it nor its heading
 *    reads as office or contact hours, and the whole page outside the
 *    session date lines states exactly one time range, this one. Such a time
 *    carries its line (`pageWideLine`) so the review page shows it as a
 *    page-wide time applied to every session.
 * When in doubt, the time is left out; nothing is filled in from a usual day.
 */
/**
 * The page text from the start of one citation to the end of another, when
 * the second begins on the line straight after the first (blank lines aside).
 * The result is an exact slice of the prepared text with its own locator.
 */
function neighbouringLines(first: FieldProposal, second: FieldProposal, preparedText: string | undefined): { excerpt: string; locator: string } | null {
  const span = (locator: string) => {
    const match = /^chars:(\d+)-(\d+)$/.exec(locator);
    return match ? [Number(match[1]), Number(match[2])] as const : null;
  };
  const a = span(first.locator);
  const b = span(second.locator);
  if (!preparedText || !a || !b || a[1] > b[0]) return null;
  const between = preparedText.slice(a[1], b[0]);
  if (between.trim() !== "" || !between.includes("\n") || between.length > 8) return null;
  if (first.excerpt.includes("\n") || second.excerpt.includes("\n")) return null;
  return { excerpt: preparedText.slice(a[0], b[1]), locator: `chars:${a[0]}-${b[1]}` };
}

function assignSessionTimes(
  rows: readonly { row: Map<string, FieldProposal>; dateParts: Map<string, FieldProposal>; label: string }[],
  undatedTimes: readonly Map<string, FieldProposal>[],
  preparedText: string | undefined,
): { times: ({ start: FieldProposal; end: FieldProposal; pageWideLine?: string } | null)[]; notes: string[] } {
  type Pair = { start: FieldProposal; end: FieldProposal; session?: number };
  const notes: string[] = [];
  const pairs: Pair[] = [];
  const consider = (row: Map<string, FieldProposal>, label: string, session?: number) => {
    const start = row.get("startTime");
    const end = row.get("endTime");
    if (!start && !end) return;
    if (!start || !end || start.refused || end.refused) {
      notes.push(`"${label}": ${start?.refused ?? end?.refused ?? `no ${start ? "end" : "start"} time was extracted`}`);
      return;
    }
    if (start.excerpt !== end.excerpt || start.locator !== end.locator) {
      // "From: 1:00 pm" and "Until: 4:00 pm" on neighbouring lines are one
      // statement of the day's hours. Cite the two lines together, as the
      // page has them, and check that text like any other.
      const joined = neighbouringLines(start, end, preparedText);
      if (joined && textStatesOnlyRange(start.candidateValue, end.candidateValue, joined.excerpt)) {
        pairs.push({ start: { ...start, ...joined }, end: { ...end, ...joined }, session });
        return;
      }
      notes.push(`"${label}": the start and end time are cited from different text ("${start.excerpt}", "${end.excerpt}")`);
      return;
    }
    if (!textStatesOnlyRange(start.candidateValue, end.candidateValue, start.excerpt)) {
      notes.push(`"${start.excerpt}": does not state ${start.candidateValue}–${end.candidateValue} as its one time range`);
      return;
    }
    pairs.push({ start, end, session });
  };
  rows.forEach(({ row, label }, session) => consider(row, label, session));
  undatedTimes.forEach((row) => consider(row, rowExcerpt(row)));
  const none = rows.map(() => null);
  if (pairs.length === 0) return { times: none, notes };
  if (preparedText === undefined) {
    notes.push(`${pairs.length} session time(s) not placed: the page text they were read from is not available`);
    return { times: none, notes };
  }

  // The page's non-blank lines, in order.
  const lines: { start: number; end: number }[] = [];
  for (let at = 0; at <= preparedText.length;) {
    const next = preparedText.indexOf("\n", at);
    const end = next < 0 ? preparedText.length : next;
    if (preparedText.slice(at, end).trim()) lines.push({ start: at, end });
    if (next < 0) break;
    at = next + 1;
  }
  const lineOf = (offset: number) => lines.findIndex((line) => offset >= line.start && offset <= line.end);
  const spanOf = (locator: string): [number, number] | null => {
    const m = /^chars:(\d+)-(\d+)$/.exec(locator);
    return m ? [Number(m[1]), Number(m[2])] : null;
  };
  /** Line indices a cited span covers. */
  const linesOf = (locator: string): number[] => {
    const span = spanOf(locator);
    if (!span) return [];
    const from = lineOf(span[0]);
    const to = lineOf(Math.max(span[0], span[1] - 1));
    if (from < 0 || to < 0) return [];
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  };
  const sessionLines = rows.map(({ dateParts }) => new Set([...dateParts.values()].flatMap((fp) => linesOf(fp.locator))));
  const sessionLineSet = new Set(sessionLines.flatMap((set) => [...set]));
  const sessionsOnLine = (index: number) => sessionLines.flatMap((set, session) => (set.has(index) ? [session] : []));

  // Every range the page states outside the session date lines.
  const outside = new Map<string, number>();
  lines.forEach((line, index) => {
    if (sessionLineSet.has(index)) return;
    // A range a line mentions in parentheses is an aside, not the camp day (session-time.ts).
    for (const range of readTimes(preparedText.slice(line.start, line.end).replace(/\([^()]*\)/g, " ")).ranges) outside.set(`${range.start}|${range.end}`, index);
  });

  // One session, one stated time, and no other time anywhere on the page:
  // the time is that session's, wherever on the page it sits.
  // The session's dates must be placed on the page, and the time must not
  // read as office hours.
  if (rows.length === 1 && pairs.length === 1 && sessionLines[0]!.size > 0) {
    const span = spanOf(pairs[0]!.start.locator);
    if (span && !NOT_CAMP_DAY_RE.test(preparedText.slice(span[0], span[1]))
        && readTimes(preparedText.slice(0, span[0]) + "\n" + preparedText.slice(span[1])).times.size === 0) {
      return { times: [pairs[0]!], notes };
    }
  }

  // A list where each session is followed by its own hours before the next
  // session begins ("Week 1, June 7-11 ... Daily From: 9:00 AM, To: 4:00 PM,
  // Week 2, ..."): each time belongs to the session above it.
  const below = hoursBelowEachSession();
  if (below) return { times: rows.map((_row, index) => below.get(index) ?? null), notes };

  /**
   * Decided from the page text, not from where the model pointed, so a
   * partial answer or a quote that occurs under every session cannot shift a
   * time onto the wrong one:
   *  - no time is stated above the first session (that layout is hours, then
   *    dates, and nothing here applies);
   *  - the text between one session's dates and the next session's states
   *    one time range or no time at all;
   *  - at least two sessions have a range under them. One time under a list
   *    may be the whole camp's, and is left to the rules that follow.
   * The last session has no next one to bound it, so it is read as far as
   * the longest stretch between two earlier sessions.
   * A session takes the range under it only when that is the time the model
   * gave for that session. It is cited from the lines under the session.
   */
  function hoursBelowEachSession(): Map<number, Pair> | null {
    if (rows.length < 2 || sessionLines.some((set) => set.size === 0)) return null;
    const order = sessionLines
      .map((set, session) => ({ session, first: Math.min(...set), last: Math.max(...set) }))
      .sort((a, b) => a.first - b.first);
    if (order.some((entry, index) => index > 0 && entry.first <= order[index - 1]!.last)) return null;
    const text = (from: number, to: number) => (from >= to ? "" : preparedText!.slice(lines[from]!.start, lines[to - 1]!.end));
    if (readTimes(text(0, order[0]!.first)).times.size > 0) return null;
    const reach = Math.max(...order.slice(0, -1).map((entry, index) => order[index + 1]!.first - entry.last - 1));
    const blocks = new Map(order.map((entry, index) => {
      const from = entry.last + 1;
      const to = index + 1 < order.length ? order[index + 1]!.first : Math.min(lines.length, from + reach);
      return [entry.session, { from, to, text: text(from, to) }] as const;
    }));
    let stated = 0;
    for (const block of blocks.values()) {
      const read = readTimes(block.text);
      if (read.ranges.length > 1 || (read.ranges.length === 0 && read.times.size > 0) || NOT_CAMP_DAY_RE.test(block.text)) return null;
      stated += read.ranges.length;
    }
    if (stated < 2) return null;
    const found = new Map<number, Pair>();
    for (const pair of pairs) {
      // A time the model gave without a session's dates settles nothing here.
      if (pair.session === undefined) continue;
      const block = blocks.get(pair.session)!;
      const [start, end] = [pair.start.candidateValue, pair.end.candidateValue];
      // The time the model gave this session is not what the page states under it.
      if (!textStatesOnlyRange(start, end, block.text)) return null;
      // Cite the line, or the two labelled lines, that state it.
      let cited: { excerpt: string; locator: string } | undefined;
      for (let line = block.from; line < block.to && !cited; line++) {
        for (const until of [line + 1, line + 2]) {
          if (until <= block.to && textStatesOnlyRange(start, end, text(line, until))) {
            cited = { excerpt: text(line, until), locator: `chars:${lines[line]!.start}-${lines[until - 1]!.end}` };
            break;
          }
        }
      }
      if (!cited) return null;
      found.set(pair.session, { start: { ...pair.start, ...cited }, end: { ...pair.end, ...cited } });
    }
    return found.size ? found : null;
  }

  const own = new Map<number, Pair>();
  let general: (Pair & { pageWideLine: string }) | null = null;
  for (const pair of pairs) {
    const span = spanOf(pair.start.locator);
    const covered = linesOf(pair.start.locator);
    if (!span || covered.length !== 1) {
      notes.push(`"${pair.start.excerpt}": its place on the page could not be read`);
      continue;
    }
    const index = covered[0]!;
    const line = lines[index]!;
    const rest = preparedText.slice(line.start, span[0]) + " " + preparedText.slice(span[1], line.end);
    // What the rest of the line says in parentheses is an aside ("(optional
    // before care 7:30-9 a.m.)"), as it is when the whole line is cited
    // (session-time.ts). Another time outside them leaves the session's unsettled.
    if (readTimes(rest.replace(/\([^()]*\)/g, " ")).times.size > 0) {
      notes.push(`"${pair.start.excerpt}": its line states other times too, so which one this session has is not settled`);
      continue;
    }
    const lineText = preparedText.slice(line.start, line.end);
    const onLine = sessionsOnLine(index);
    if (onLine.length === 1) {
      // On the session's own date line: that session's time.
      own.set(onLine[0]!, pair);
      continue;
    }
    if (onLine.length > 1) {
      notes.push(`"${pair.start.excerpt}": its line carries several sessions' dates; which one it belongs to is not settled`);
      continue;
    }
    // Not on any session's line. Position near a session (a card's own time
    // line) does not say whose it is, so it is never one session's.
    if (statesADate(lineText) || SESSION_NAME_RE.test(lineText)) {
      notes.push(`"${pair.start.excerpt}": the cited time is not on any one session's own line`);
      continue;
    }
    const sessionIndices = [...sessionLineSet];
    if (sessionIndices.length === 0) {
      notes.push(`"${pair.start.excerpt}": no session's dates could be placed on the page, so a page-wide time cannot be told from a session's`);
      continue;
    }
    // "Dates: June 7-11 or June 21-25" with "Times: 9 a.m. to 4 p.m." on the
    // next line: one line carries every session, so the time under it is not
    // the last card's. It is the time of all of them.
    const oneLine = rows.length > 1 && sessionIndices.length === 1 && sessionsOnLine(sessionIndices[0]!).length === rows.length;
    if (index >= Math.min(...sessionIndices) - 1 && !(oneLine && index === sessionIndices[0]! + 1)) {
      // Only text BEFORE the session list (and not right above it) can be the
      // camp's daily time. After or among the session lines it may be the
      // last card's own time. Refused, never attributed.
      notes.push(`"${pair.start.excerpt}": it is not above the session list; whether it is one session's time or every session's is not settled`);
      continue;
    }
    const heading = lines.slice(0, index).reverse().find((candidate) => preparedText.slice(candidate.start, candidate.end).trimStart().startsWith("#"));
    const headingText = heading ? preparedText.slice(heading.start, heading.end) : "";
    if (NOT_CAMP_DAY_RE.test(lineText) || NOT_CAMP_DAY_RE.test(headingText)) {
      notes.push(`"${pair.start.excerpt}": it reads as office or contact hours, not the camp day`);
      continue;
    }
    const key = `${pair.start.candidateValue}|${pair.end.candidateValue}`;
    if (outside.size !== 1 || !outside.has(key)) {
      notes.push(`"${pair.start.excerpt}": the page states ${outside.size} different time ranges outside the session lines; none is applied to every session`);
    } else {
      general ??= { ...pair, pageWideLine: lineText.trim() };
    }
  }
  const times = rows.map((_row, index) => own.get(index) ?? general);
  return { times, notes };
}

/** How many dollar amounts a text states, through any Markdown around the sign. */
function dollarAmounts(text: string): number {
  return (text.replace(/[*_#`]/g, "").match(/\$\s*\d/g) ?? []).length;
}

/**
 * The page text under each session's dates, up to the next session's, in
 * the order of `dated`. Null unless the page is a list of at least two
 * sessions, each placed and none overlapping, with no dollar amount above
 * the first: a fee above its dates would otherwise be read as the fee of
 * the session before. The last session has no next one to bound it, so it
 * runs as far as the longest stretch between two earlier sessions.
 */
function textUnderEachSession(
  dated: readonly { dateParts: Map<string, FieldProposal> }[], preparedText: string | undefined,
): { from: number; to: number; text: string }[] | null {
  if (!preparedText || dated.length < 2) return null;
  const spans = dated.map(({ dateParts }) => {
    const cited = [...dateParts.values()].map((fp) => /^chars:(\d+)-(\d+)$/.exec(fp.locator)).filter((match) => match !== null);
    return cited.length ? { from: Math.min(...cited.map((m) => Number(m[1]))), to: Math.max(...cited.map((m) => Number(m[2]))) } : null;
  });
  if (spans.some((span) => span === null)) return null;
  const order = spans.map((span, session) => ({ session, ...span! })).sort((a, b) => a.from - b.from);
  if (order.some((entry, index) => index > 0 && entry.from < order[index - 1]!.to)) return null;
  if (dollarAmounts(preparedText.slice(0, order[0]!.from)) > 0) return null;
  const reach = Math.max(...order.slice(0, -1).map((entry, index) => order[index + 1]!.from - entry.to));
  const blocks: { from: number; to: number; text: string }[] = [];
  order.forEach((entry, index) => {
    const to = index + 1 < order.length ? order[index + 1]!.from : Math.min(preparedText.length, entry.to + reach);
    blocks[entry.session] = { from: entry.to, to, text: preparedText.slice(entry.to, to) };
  });
  return blocks;
}

/** Words that make a rate something other than the session's price: a period, an extra, a part payment or a discount. */
const NOT_A_SESSION_RATE = /\b(?:per|each|every|weekly|daily|hourly|monthly|weeks?|days?|hours?|months?|nights?|deposit|registration|materials?|supply|supplies|lunch|extended|aftercare|before care|after care|discount|sibling|early|late|from|starting|up to|payment|installment)\b|\//i;

/**
 * The tier a fee's own text names once its amount is taken out: "$6015
 * Standard" is the Standard rate, "$5215 Temple Emanuel Member" the member
 * rate. Empty when the text states more or fewer than one amount, names
 * nothing else, or names a period, an extra, a part payment or a discount.
 */
export function feeTierName(excerpt: string): string {
  const text = plainLabel(excerpt);
  if (dollarAmounts(text) !== 1) return "";
  const name = text.replace(/\$\s*\d[\d,]*(?:\.\d{2})?/, "").replace(/^[\s:–—-]+|[\s:–—-]+$/g, "").trim();
  return name && !NOT_A_SESSION_RATE.test(name) ? name : "";
}

/**
 * Rates a page lists under each session, more than one a session: "Session 1
 * ... Rates $6015 Standard $5215 Temple Emanuel Member". A session's rates
 * count only when every dollar amount under it was read as a fee with no
 * unit, each names a different tier, and no name says it is something other
 * than the session's price. Either every session has its rates, or none is
 * proposed (`withheld` counts them): rates for two sessions of nine would
 * read as if the rest had none. `skip` is rows already counted as withheld.
 */
function sessionTiers(
  rows: readonly Map<string, FieldProposal>[],
  under: readonly { from: number; to: number; text: string }[] | null,
  sessions: number,
): { byRow: Map<Map<string, FieldProposal>, { session: number; name: string }>; skip: Set<Map<string, FieldProposal>>; withheld: number; sessions: number } {
  const none = { byRow: new Map(), skip: new Set<Map<string, FieldProposal>>(), withheld: 0, sessions: 0 };
  if (!under) return none;
  const bySession = new Map<number, { row: Map<string, FieldProposal>; name: string }[]>();
  for (const row of rows) {
    const stated = row.get("amount");
    // A rate with any unit, even one refused, is left to the unit rules.
    if (!stated || stated.refused || row.has("unit") || parsePricingAmount(stated) === null) continue;
    const at = /^chars:(\d+)-\d+$/.exec(stated.locator);
    const session = at ? under.findIndex((block) => Number(at[1]) >= block.from && Number(at[1]) < block.to) : -1;
    if (session < 0) continue;
    bySession.set(session, [...(bySession.get(session) ?? []), { row, name: feeTierName(stated.excerpt) }]);
  }
  const tiered = [...bySession].filter(([session, fees]) =>
    fees.length >= 2 && dollarAmounts(under[session]!.text) === fees.length &&
    fees.every((fee) => fee.name) &&
    new Set(fees.map((fee) => fee.name.toLowerCase())).size === fees.length);
  if (!tiered.length) return none;
  if (tiered.length < sessions) {
    const skip = new Set(tiered.flatMap(([, fees]) => fees.map((fee) => fee.row)));
    return { byRow: new Map(), skip, withheld: skip.size, sessions: tiered.length };
  }
  return {
    byRow: new Map(tiered.flatMap(([session, fees]) => fees.map((fee) => [fee.row, { session, name: fee.name }] as const))),
    skip: new Set(), withheld: 0, sessions: tiered.length,
  };
}

/**
 * A quoted fee that names the camp's price and no narrower unit: "Tuition:
 * $310", "Cost: $310". Anything that names a period, a person, an extra or a
 * part payment is left to the unit the page states.
 */
function wholeCampFee(excerpt: string): boolean {
  const text = excerpt.replace(/[*_#`]/g, "");
  return /\b(?:tuition|cost|price)\b/i.test(text) && dollarAmounts(text) === 1 &&
    !/\b(?:per|each|a|an|every|weekly|daily|hourly|monthly|week|day|hour|month|sibling|member|registration|deposit|materials?|supply|supplies|lunch|extended|aftercare|before care|after care|discount|early|late|from|starting|up to)\b|\/|[-–—]\s*\$/i.test(text);
}

/**
 * Words that mark a time as the office's, not the camp day's. A page-wide
 * time on such a line, or under such a heading, is not applied.
 */
const NOT_CAMP_DAY_RE = /\b(office|phone|call us|contact|business hours|hours of operation|front desk|reception|customer service)\b/i;

/** "Week 2", "Session 1", "Wk 3", "Term B": text that names one session. */
// A separator is required ("sessions", "weeks" do not name one), and a
// number followed by a time ("week 9 am") is a time, not a session number.
const SESSION_NAME_RE = /\b(week|wk|session|term|block)\s+(?:#\s*)?(?:\d+(?![\d:]|\s*[ap]\.?\s?m\b)|[a-z](?![\w.])|(?:one|two|three|four|five|six|seven|eight|nine|ten)\b)/i;

/** Whether two `chars:<start>-<end>` locators overlap. False when either cannot be parsed. */
function spansOverlap(a: string, b: string): boolean {
  const pa = /^chars:(\d+)-(\d+)$/.exec(a);
  const pb = /^chars:(\d+)-(\d+)$/.exec(b);
  if (!pa || !pb) return false;
  return Number(pa[1]) < Number(pb[2]) && Number(pb[1]) < Number(pa[2]);
}

/**
 * Group a full traverse extraction's proposals into one {@link AssembledItem}
 * per source item, ordered by item index.
 */
export function assembleItems(
  proposals: ExtractionProposal[],
  options: {
    /**
     * The prepared text the proposals' `chars:` locators point into. Session
     * times are placed by the line they are on; without it only the cited
     * spans are compared and no daily time is applied to every session.
     */
    preparedText?: string;
  } = {},
): AssembledItem[] {
  if (hasMixedItemIndices(proposals)) return [];
  const { groups: byItem, chunkBoundaryIndices } = groupByItemIndex(proposals);
  const items: AssembledItem[] = [];

  for (const [itemIndex, rawEntries] of [...byItem.entries()].sort((a, b) => a[0] - b[0])) {
    const scalars: Partial<Record<ItemFieldPath, FieldProposal>> = {};
    const warnings: string[] = [];
    const operatorWarnings: string[] = [];
    // Screen before conflict detection or positional pairing. A review
    // cannot contradict a provider fact. Never splice a partial list back
    // together after removing individual cells.
    const fromReview = rawEntries.filter(({ proposal: p }) =>
      isTestimonial(citationContext(p.provenance.excerpt, p.provenance.locator, options.preparedText)) ||
      (typeof p.candidateValue === "string" && isTestimonial(p.candidateValue)));
    const reviewLists = new Set(fromReview.filter(e => e.relPath.includes("[]")).map(e => e.relPath.split("[]")[0]));
    const excluded = new Set(fromReview);
    const entries = rawEntries.filter(e => !excluded.has(e) && !reviewLists.has(e.relPath.split("[]")[0]));
    if (fromReview.length) {
      operatorWarnings.push("Ignored testimonial evidence for " +
        [...new Set(fromReview.map(e => e.relPath.split("[]")[0]))].join(", ") + ".");
    }
    const refusedValues: Record<string, string[]> = {};
    const refusalWarnings: string[] = [];
    const droppedEntries: string[] = [];
    const conflictingValues: Record<string, string[]> = {};
    /**
     * Record every refused proposal under `field`, with one warning per
     * distinct reason. `warn: false` for a list family whose dropped rows are
     * already reported (the refusal would only repeat that note).
     */
    const refuse = (field: string, refused: readonly FieldProposal[], warn = true) => {
      if (refused.length === 0) return;
      const values = distinctValues(refused.map((fp) => fp.candidateValue));
      refusedValues[field] = distinctValues([...(refusedValues[field] ?? []), ...values]);
      if (!warn) return;
      for (const why of distinctValues(refused.map((fp) => fp.refused))) {
        const affected = distinctValues(refused.filter((fp) => fp.refused === why).map((fp) => fp.candidateValue));
        refusalWarnings.push(`${field}: ${affected.map((value) => `"${value}"`).join(", ")} not proposed — ${why}`);
      }
    };
    const refusedIn = (rows: readonly Map<string, FieldProposal>[]) =>
      rows.flatMap((row) => [...row.values()].filter((fp) => fp.refused));
    const allProposals: ExtractionProposal[] = [];

    if (chunkBoundaryIndices.has(itemIndex)) {
      warnings.push(
        `item index ${itemIndex} was rebased across a traverse chunk boundary (the request identifier was unavailable). Check that these fields belong together.`
      );
    }

    const programNames = distinctValues(entries.filter((e) => e.relPath === "name").map((e) => e.proposal.candidateValue));
    const collapsedPrograms = programNames.length > 1;
    const withheldProgramFields: string[] = [];

    // Individual bookings can open on different dates or send families to a
    // separate host. A window for one option cannot set camp-wide alerts.
    const scopedRegistration = /^Registration for this schedule starts on /im.test(options.preparedText ?? "");
    const registrationFields = ["registrationOpenDate", "registrationCloseDate", "registrationStatus"];
    for (const scalarPath of SCALAR_SCHEMA_PATHS) {
      const matches = entries.filter((e) => e.relPath === scalarPath).map((e) => toFieldProposal(e.proposal, e.relPath));
      if (matches.length === 0) continue;
      refuse(scalarPath, matches.filter((fp) => fp.refused));
      const valid = matches.filter((fp) => !fp.refused);
      if (valid.length === 0) continue;
      if ((scalarPath === "applicationUrl" || scalarPath === "websiteUrl") && valid.length !== matches.length) continue;
      // One of several links under the same words ("Register Now" on every
      // row of a session table) is one session's sign-up, not the camp's.
      const shared = scalarPath === "applicationUrl" ? addressesUnderSameText(String(valid[0]!.candidateValue), options.preparedText) : null;
      if (shared && shared.addresses >= 2) {
        refuse(scalarPath, valid.map(fp => ({
          ...fp, refused: `the page has ${shared.addresses} different “${shared.text}” links, one for each session or option, so none is the camp's one registration link`,
        })));
        continue;
      }
      if (scopedRegistration && registrationFields.includes(scalarPath)) {
        refuse(scalarPath, valid.map(fp => ({
          ...fp, refused: "registration is listed by booking option. Check the host before changing camp-wide registration",
        })));
        continue;
      }
      // Several programs collapsed into this item: a value is the item's only
      // when every program states the same one. The name never is.
      if (collapsedPrograms && (scalarPath === "name" || distinctValues(valid.map((fp) => fp.candidateValue)).length > 1)) {
        withheldProgramFields.push(scalarPath);
        continue;
      }
      // One program, several distinct values for one field: a conflict the
      // reviewer must see, not a choice to make for them.
      const stated = distinctValues(valid.map((fp) => fp.candidateValue));
      if (stated.length > 1) {
        conflictingValues[scalarPath] = stated;
        operatorWarnings.push(conflictingValuesWarning(scalarPath, stated));
        continue;
      }
      scalars[scalarPath] = valid[0];
    }

    const ageGroupEntries = entries.filter((e) => e.relPath.startsWith("ageGroups[]."));
    const scheduleEntries = entries.filter((e) => e.relPath.startsWith("schedules[]."));
    const pricingEntries = entries.filter((e) => e.relPath.startsWith("pricing[]."));

    const ageGroupResult = assembleNestedRows(ageGroupEntries, NESTED_ARRAY_FIELDS["ageGroups[]"]);
    // Filter whole rows after pairing, before both camp and session grades
    // are built. A separately named training program keeps its own bands.
    if (programNames.length !== 1 || !isTrainingProgram(programNames[0])) {
      const camperRows = ageGroupResult.rows.filter(row => ![...row.values()].some(fp =>
        isTrainingProgram(citationContext(fp.excerpt, fp.locator, options.preparedText))));
      if (camperRows.length !== ageGroupResult.rows.length) {
        operatorWarnings.push("Training eligibility is separate from camper ages and grades. Check the training program separately.");
        ageGroupResult.rows = camperRows;
      }
    }
    const scheduleResult = assembleNestedRows(scheduleEntries, NESTED_ARRAY_FIELDS["schedules[]"]);
    const pricingResult = assembleNestedRows(pricingEntries, NESTED_ARRAY_FIELDS["pricing[]"]);
    warnings.push(...ageGroupResult.warnings, ...scheduleResult.warnings, ...pricingResult.warnings);
    for (const [field, result] of [["ageGroups", ageGroupResult], ["schedules", scheduleResult], ["pricing", pricingResult]] as const) {
      if (refusedIn(result.rows).some(fp => fp.refused === "conflicting values for the same row")) {
        operatorWarnings.push(`Check ${field}. The crawler returned conflicting values for the same row.`);
      }
    }
    refuse("ageGroups", refusedIn(ageGroupResult.rows));
    refuse("pricing", refusedIn(pricingResult.rows), false);

    // A provider may report the same band, session or tier more than once
    // (a repeated card, or the same text read by two overlapping chunks).
    // Approving a list writes one row per entry, so repeats are dropped here.
    // Check before deduplication. Dropping one questionable band would
    // replace the entire eligibility list with a partial answer on approval.
    const ambiguousGrades = ageGroupResult.rows.some(row => {
      const min = acceptedValue<number>(row.get("minGrade"));
      const max = acceptedValue<number>(row.get("maxGrade"));
      if (min === null && max === null) return [...row.values()].some(field => citesGrades(field.excerpt));
      return row.has("minAge") || row.has("maxAge") ||
        [...row.values()].some(field => field.excerpt !== rowExcerpt(row)) ||
        !gradeEvidenceMatches(rowExcerpt(row), min, max);
    });
    const ageGroupRows = dedupeRows(
      ageGroupResult.rows
        .map((row) => ({
          minAge: acceptedValue<number>(row.get("minAge")),
          maxAge: acceptedValue<number>(row.get("maxAge")),
          minGrade: acceptedValue<number>(row.get("minGrade")),
          maxGrade: acceptedValue<number>(row.get("maxGrade")),
          label: rowExcerpt(row),
          locator: rowLocator(row),
          ...withConfidence(rowConfidence(row)),
        }))
        .filter((row) => row.minAge !== null || row.maxAge !== null || row.minGrade !== null || row.maxGrade !== null),
      (row) => JSON.stringify([row.minAge, row.maxAge, row.minGrade, row.maxGrade]),
    );
    // Approval replaces the whole list. Never drop just the unsupported
    // bound or round a minimum stated in months to the nearest birthday.
    const monthCutoff = /\b\d+\s+years?\s+(?:and\s+)?\d+\s+months?\b/i;
    const invalidAges = ambiguousGrades || ageGroupRows.rows.some(row => !validAgeBounds(row) || monthCutoff.test(row.label)) ||
      refusedIn(ageGroupResult.rows).length > 0 ||
      (ageGroupEntries.length > 0 && (byItem.size === 1 || scopedRegistration) && monthCutoff.test(options.preparedText ?? ""));
    if (invalidAges) {
      operatorWarnings.push(ambiguousGrades
        ? "Eligibility change withheld. Check each grade range separately from ages in years."
        : "Age group change withheld. Check the age ranges and keep any month cutoff in the label.");
    }
    const ageGroups = invalidAges ? [] : ageGroupRows.rows;

    // A session is its dates. One with no usable start date, or an unusable
    // end date, is dropped, and then the whole change is withheld: approving a
    // session list reconciles the camp's sessions against it, so a partial
    // list would archive the sessions that could not be extracted.
    //
    // A session's time never decides whether the session is proposed: it is
    // attached by `assignSessionTimes` only when the page states it, and is
    // otherwise left out (null), which leaves the time requirement open.
    const datedRows: { row: Map<string, FieldProposal>; dateParts: Map<string, FieldProposal>; startDate: string; endDate: string | null; label: string; yearCitation?: YearCitation }[] = [];
    const droppedScheduleLabels: string[] = [];
    const undatedTimes: Map<string, FieldProposal>[] = [];
    const yearNotes: string[] = [];
    const yearResolvedRows = scheduleResult.rows.map((original) => {
      // A session date refused only because its cited text states no year may
      // take its year from another excerpt on the page (session-year.ts).
      const start = original.get("startDate");
      const end = original.get("endDate");
      const parts = [start, end].filter((fp): fp is FieldProposal => fp !== undefined);
      if (!parts.some((fp) => fp.refused === YEAR_NOT_IN_QUOTE)) return { row: original };
      if (parts.some((fp) => fp.refused !== undefined && fp.refused !== YEAR_NOT_IN_QUOTE)) return { row: original };
      const found = sessionYearFromPage(parts.map((fp) => ({ value: String(fp.candidateValue), locator: fp.locator })), options.preparedText);
      if (!found.ok) {
        yearNotes.push(`"${rowExcerpt(original)}": ${found.why}`);
        return { row: original };
      }
      const row = new Map(original);
      for (const subField of ["startDate", "endDate"]) {
        const fp = row.get(subField);
        if (fp?.refused === YEAR_NOT_IN_QUOTE) {
          const { refused: _refused, ...kept } = fp;
          row.set(subField, kept);
        }
      }
      return { row, yearCitation: found.citation };
    });
    // One day of a session can arrive without the other: the text given for
    // it was not on the page, so it was discarded. When the day that did
    // arrive cites a line writing both in full ("06/07/27 - 06/11/27"), the
    // other is read from that same line (session-range-line.ts).
    const completedFromLine: string[] = [];
    for (const entry of yearResolvedRows) {
      const [start, end] = [entry.row.get("startDate"), entry.row.get("endDate")];
      const known = start && !end ? start : end && !start ? end : undefined;
      if (!known || known.refused || typeof known.candidateValue !== "string") continue;
      const range = numericRangeLine(known.excerpt);
      if (!range || (start ? range.start : range.end) !== known.candidateValue.slice(0, 10) || range.start === range.end) continue;
      const row = new Map(entry.row);
      row.set(start ? "endDate" : "startDate", { ...known, candidateValue: start ? range.end : range.start });
      entry.row = row;
      completedFromLine.push(known.excerpt.trim());
    }
    if (completedFromLine.length > 0) {
      operatorWarnings.push(
        `${completedFromLine.length} session${completedFromLine.length === 1 ? "" : "s"} arrived with one day only. The other day was read from the same line (e.g. "${completedFromLine[0]}"). Check ${completedFromLine.length === 1 ? "it" : "them"} against the page.`,
      );
    }
    // Sessions that all cite one text (a section heading) are each given the
    // line that states their own days, when exactly one line does
    // (session-own-line.ts). The shared text stays as the source of the year.
    const cited = new Map<string, Set<string>>();
    for (const { row } of yearResolvedRows) {
      const [start, end] = [row.get("startDate"), row.get("endDate")];
      const quote = (start ?? end)?.excerpt;
      if (quote && start && !start.refused) cited.set(quote, (cited.get(quote) ?? new Set()).add(`${start.candidateValue}|${end?.candidateValue ?? ""}`));
    }
    let ownLines = 0;
    if (options.preparedText) {
      for (const entry of yearResolvedRows) {
        const [start, end] = [entry.row.get("startDate"), entry.row.get("endDate")];
        if (!start || start.refused || end?.refused || (cited.get(start.excerpt)?.size ?? 0) < 2) continue;
        if (end && end.excerpt !== start.excerpt) continue;
        const own = ownDateLine(options.preparedText, String(start.candidateValue), end ? String(end.candidateValue) : null);
        if (!own || own.excerpt === start.excerpt) continue;
        const row = new Map(entry.row);
        row.set("startDate", { ...start, ...own });
        if (end) row.set("endDate", { ...end, ...own });
        entry.row = row;
        (entry as { yearCitation?: YearCitation }).yearCitation ??= { excerpt: start.excerpt, locator: start.locator };
        ownLines++;
      }
    }
    if (ownLines > 0) {
      operatorWarnings.push(`${ownLines} session${ownLines === 1 ? "" : "s"} cited the same text as another session. Each is shown with the page line that states its own dates.`);
    }
    const refusedScheduleFields = refusedIn(yearResolvedRows.map(({ row }) => row));
    refuse("schedules", refusedScheduleFields, false);
    if (refusedScheduleFields.some(fp => hasImpossibleSessionDay(fp.excerpt))) {
      operatorWarnings.push("The provider lists an impossible date. Confirm the correct day before entering the schedule.");
    }
    if (yearNotes.length > 0) {
      operatorWarnings.push(
        `${yearNotes.length} session date${yearNotes.length === 1 ? "" : "s"} not given a year from another excerpt on the page (e.g. ${yearNotes.slice(0, 3).join("; ")}) — a year the page does not settle for that session is not filled in`
      );
    }
    for (const { row, yearCitation } of yearResolvedRows) {
      if (row.size === 0) continue;
      const dateParts = new Map([...row].filter(([subField]) => subField === "startDate" || subField === "endDate"));
      if (dateParts.size === 0) {
        undatedTimes.push(row);
        continue;
      }
      const label = rowExcerpt(dateParts);
      const startDate = acceptedValue<string>(row.get("startDate"));
      const endDate = acceptedValue<string>(row.get("endDate"));
      if (startDate === null || row.get("endDate")?.refused) {
        droppedScheduleLabels.push(label);
        continue;
      }
      if (endDate !== null && endDate.slice(0, 10) < startDate.slice(0, 10)) {
        // A session never ends before it starts, wherever its year came from.
        operatorWarnings.push(`session "${label}" dropped: its end date (${endDate}) is before its start date (${startDate})`);
        droppedScheduleLabels.push(label);
        continue;
      }
      datedRows.push({ row, dateParts, startDate, endDate, label, ...(yearCitation ? { yearCitation } : {}) });
    }
    // "Starts: 08/09/27" with no last day. A session cannot be saved without
    // one, and the page's "5-day camp" is not a date to quote. Say so plainly.
    const openEnded = datedRows.filter((dated) => dated.endDate === null && /^\W*(?:starts?|begins?|start date|first day)\b/i.test(dated.label));
    if (openEnded.length > 0) {
      const length = options.preparedText?.match(/\b(?:\d{1,2}|one|two|three|four|five|six|seven)[- ](?:day|week)\b(?:\s+(?:camp|program|session|class|clinic))?/i)?.[0].trim();
      operatorWarnings.push(
        `${openEnded.length === 1 ? "A session gives" : `${openEnded.length} sessions give`} a first day and no last day (e.g. "${openEnded[0]!.label.replace(/\s+/g, " ").slice(0, 60)}"). ` +
        `A session needs both to be saved. ${length ? `The page says "${length}". ` : ""}Add the last day with Edit suggestion, or under Edit sessions.`,
      );
    }
    const timed = assignSessionTimes(datedRows, undatedTimes, options.preparedText);
    const completeSchedules: AssembledItem["schedules"] = datedRows.map((dated, index) => {
      const time = timed.times[index];
      return {
        startDate: dated.startDate,
        endDate: dated.endDate,
        startTime: time ? (time.start.candidateValue as string) : null,
        endTime: time ? (time.end.candidateValue as string) : null,
        timeCitations: time ? distinctCitations([time.start, time.end]) : [],
        ...(time?.pageWideLine ? { timePageWideLine: time.pageWideLine } : {}),
        ...(dated.yearCitation ? { yearCitation: dated.yearCitation } : {}),
        label: dated.label,
        locator: rowLocator(dated.dateParts),
        ...withConfidence(rowConfidence(dated.row)),
      };
    });
    // If the model split attendance options into programs, a single
    // option cannot be offered as a replacement for the entire week.
    const grid = options.preparedText && !droppedScheduleLabels.length
      ? bookingWeek(options.preparedText, completeSchedules, byItem.size === 1 && !collapsedPrograms) : undefined;
    if (grid !== undefined) {
      operatorWarnings.push(grid.length
        ? "Check the three booking options against their weekday hours before applying."
        : "Schedule change withheld. Check the dates and daily hours for every booking option.");
    } else if (timed.notes.length > 0) {
      operatorWarnings.push(
        `${timed.notes.length} session time${timed.notes.length === 1 ? "" : "s"} not proposed (e.g. ${timed.notes.slice(0, 3).join("; ")}) — a time the page does not state for that session is left out, and the session is proposed without it`
      );
    }
    const scheduleRows = mergeSessionCopies(grid ?? completeSchedules);
    const droppedSchedules = droppedScheduleLabels.length;
    if (droppedSchedules > 0) {
      // One note for the family, not one per row: a listing page can carry dozens.
      const examples = distinctValues(droppedScheduleLabels).slice(0, 3).map((label) => `"${label}"`).join(", ");
      operatorWarnings.push(
        `${droppedSchedules} session entr${droppedSchedules === 1 ? "y" : "ies"} dropped (e.g. ${examples}): no full calendar date (YYYY-MM-DD) was extracted — a date the page does not state in full is not emitted`
      );
    }
    if (droppedSchedules > 0 && scheduleRows.rows.length > 0) {
      operatorWarnings.push(
        `sessions change withheld: ${scheduleRows.rows.length} complete session(s) not proposed because ${droppedSchedules} session(s) could not be fully extracted — approving a partial list would archive the camp's other sessions`
      );
    }
    const schedules = droppedSchedules > 0 ? [] : scheduleRows.rows;
    const partialSchedules = droppedSchedules > 0 && scheduleRows.rows.length > 0 ? scheduleRows.rows : undefined;

    const complete: AssembledItem["pricing"] = [];
    let droppedPricing = 0;
    // A fee under each session's dates, with no unit to quote, is that
    // session's tuition ("Week 1, June 7-11 ... Tuition: $754"). Only where
    // the page is such a list and the text under the session states that
    // one amount and no other.
    const under = textUnderEachSession(datedRows, options.preparedText);
    const perSession: AssembledItem["pricing"] = [];
    const tiers = sessionTiers(pricingResult.rows, under, datedRows.length);
    if (tiers.withheld) {
      droppedPricing += tiers.withheld;
      operatorWarnings.push(
        `Rates were read under ${tiers.sessions} of ${datedRows.length} sessions. None is proposed. Check the rates for each session.`,
      );
    }
    for (const row of pricingResult.rows) {
      if (row.size === 0) continue;
      const tier = tiers.byRow.get(row);
      if (tier) {
        // One of several rates the page lists under this session alone
        // ("$6015 Standard", "$5215 Member"): that session's, by its name.
        const dated = datedRows[tier.session]!;
        const stated = row.get("amount")!;
        complete.push({
          amount: parsePricingAmount(stated)!, unit: "PER_SESSION", label: stated.excerpt, locator: stated.locator,
          displayLabel: `${sessionLabel(dated.label, dated.startDate, dated.endDate)} · ${tier.name}`.slice(0, 160),
          ...withConfidence(rowConfidence(row)),
        });
        continue;
      }
      if (tiers.skip.has(row)) continue;
      // A fee is labelled by the text that states its amount. The unit may be
      // read from another line ("Total Camp Hours 145"), and that line is not
      // the fee's name.
      const stated = row.get("amount");
      const label = stated && !stated.refused ? stated.excerpt : rowExcerpt(row);
      const locator = stated && !stated.refused ? stated.locator : rowLocator(row);
      const amount = parsePricingAmount(row.get("amount"));
      const unit = parsePricingUnit(row.get("unit"));
      // A deposit reserves a place. Treat it as neither tuition nor a
      // second program price, even when a model gave it a valid unit.
      if (/\bdeposits?\b/i.test(row.get("amount")?.excerpt ?? "")) {
        droppedPricing++;
        operatorWarnings.push("Pricing withheld. Check the total tuition separately from the deposit.");
        continue;
      }
      // One session, one fee, labelled as the tuition and nothing narrower:
      // the page has no unit to state, because the fee is for the camp.
      if (amount !== null && unit === null && scheduleRows.rows.length === 1 && pricingResult.rows.filter((entry) => entry.size > 0).length === 1 &&
          wholeCampFee(row.get("amount")?.excerpt ?? "")) {
        complete.push({ amount, unit: "PER_CAMP", label, locator, ...withConfidence(rowConfidence(row)) });
        operatorWarnings.push(`The page gives one tuition ("${label.replace(/\s+/g, " ").slice(0, 60)}") for its one session and no unit. It is proposed as the price of the camp. Check it is not a weekly or daily rate.`);
        continue;
      }
      const at = /^chars:(\d+)-\d+$/.exec(row.get("amount")?.locator ?? "");
      const session = at && under ? under.findIndex((block) => Number(at[1]) >= block.from && Number(at[1]) < block.to) : -1;
      if (amount !== null && unit === null && session >= 0 && dollarAmounts(under![session]!.text) === 1 &&
          wholeCampFee(row.get("amount")?.excerpt ?? "") && !perSession.some((fee) => fee.displayLabel === `${session}`)) {
        // `displayLabel` holds the session's place until every fee is read.
        perSession.push({ amount, unit: "PER_SESSION", label, locator, displayLabel: `${session}`, ...withConfidence(rowConfidence(row)) });
        continue;
      }
      if (amount === null || unit === null) {
        droppedPricing++;
        const missing = [amount === null ? "amount" : null, unit === null ? "unit" : null].filter(Boolean).join(" and ");
        operatorWarnings.push(`pricing entry "${label}" dropped: no ${missing} was extracted — a price the page does not state is not emitted`);
        continue;
      }
      complete.push({ amount, unit, label, locator, ...withConfidence(rowConfidence(row)) });
    }
    if (perSession.length > 0) {
      // One amount wherever a fee was read is one tuition. Different amounts
      // are each named for the session they sit under, and only when every
      // session has one: named fees for two weeks of nine would read as if
      // the other seven had none.
      const same = perSession.every((fee) => fee.amount === perSession[0]!.amount);
      if (!same && perSession.length < datedRows.length) {
        droppedPricing += perSession.length;
        operatorWarnings.push(
          `Fees were read under ${perSession.length} of ${datedRows.length} sessions and they differ (${[...new Set(perSession.map((fee) => `$${fee.amount}`))].join(", ")}). None is proposed. Check the tuition for each session.`,
        );
      } else {
        for (const fee of same ? perSession.slice(0, 1) : perSession) {
          const { displayLabel: place, ...stated } = fee;
          const dated = datedRows[Number(place)]!;
          complete.push(same ? stated : { ...stated, displayLabel: `${sessionLabel(dated.label, dated.startDate, dated.endDate)} · tuition`.slice(0, 160) });
        }
        operatorWarnings.push(
          `${perSession.length} fee${perSession.length === 1 ? " was" : "s were"} read from under ${perSession.length === 1 ? "a session" : "each session"} and proposed as that session's tuition. The page gives no unit, so check ${perSession.length === 1 ? "it is" : "they are"} not weekly or daily rates.`,
        );
      }
    }
    if (tiers.byRow.size > 0) {
      operatorWarnings.push(
        `${tiers.byRow.size} rates were read under their sessions (${tiers.byRow.size / datedRows.length} a session) and proposed as each session's rate. The page gives no unit, so check they are not weekly or daily rates.`,
      );
    }
    const pricingRows = dedupeRows(complete, (row) => JSON.stringify([row.amount, row.unit, row.label, row.displayLabel ?? null]));
    for (const [family, result] of [["ageGroups", ageGroupRows], ["schedules", scheduleRows], ["pricing", pricingRows]] as const) {
      if (result.dropped > 0) warnings.push(`${family}: ${result.dropped} repeated entr${result.dropped === 1 ? "y" : "ies"} dropped`);
      for (const pair of result.droppedLabels) {
        droppedEntries.push(`${family}: "${pair.dropped}" was left out because it has the same values as "${pair.kept}"`);
      }
    }
    if (droppedPricing > 0 && pricingRows.rows.length > 0) {
      operatorWarnings.push(
        `pricing change withheld: ${pricingRows.rows.length} complete tier(s) (${pricingRows.rows.map((p) => `"${p.label}"`).join(", ")}) not proposed because ${droppedPricing} tier(s) could not be fully extracted — approving a partial list would delete the camp's other price tiers`
      );
    }
    const pricing = droppedPricing > 0 ? [] : pricingRows.rows;

    // Grades or ages stated under each session alone are that session's.
    // Every session must have exactly one, read from text under it; the
    // camp's age groups are proposed as they always were.
    if (!invalidAges && under && grid === undefined) {
      const bands = ageGroupResult.rows
        .map((row) => ({
          minAge: acceptedValue<number>(row.get("minAge")), maxAge: acceptedValue<number>(row.get("maxAge")),
          minGrade: acceptedValue<number>(row.get("minGrade")), maxGrade: acceptedValue<number>(row.get("maxGrade")),
          at: /^chars:(\d+)-\d+$/.exec(rowLocator(row)),
        }))
        .filter((band) => band.at && (band.minGrade !== null || band.minAge !== null));
      const placed = datedRows.map((_, session) => bands.filter((band) =>
        Number(band.at![1]) >= under[session]!.from && Number(band.at![1]) < under[session]!.to));
      if (placed.every((found) => found.length === 1) && new Set(placed.map(([band]) => JSON.stringify([band!.minGrade, band!.maxGrade, band!.minAge, band!.maxAge]))).size > 1) {
        placed.forEach(([band], session) => {
          const row = completeSchedules[session]!;
          if (band!.minGrade !== null && band!.maxGrade !== null) Object.assign(row, { minGrade: band!.minGrade, maxGrade: band!.maxGrade });
          if (band!.minAge !== null && band!.maxAge !== null) Object.assign(row, { minAge: band!.minAge, maxAge: band!.maxAge });
        });
        operatorWarnings.push(`Each session's own grades or ages were read from the text under it. Check them against the page.`);
      }
    }

    const enumArrayResults: Record<EnumArraySchemaPath, EnumArrayEntry[]> = {
      campTypes: [],
      categories: [],
    };
    for (const enumField of ENUM_ARRAY_SCHEMA_PATHS) {
      const fieldEntries = entries.filter((e) => e.relPath === `${enumField}[]`);
      const result = assembleEnumArrayEntries(fieldEntries);
      refuse(enumField, result.refused);
      // The list replaces the stored one when approved. With any member
      // refused, the remainder is not the page's list, so nothing is proposed.
      if (result.refused.length > 0) {
        if (result.rows.length > 0) {
          operatorWarnings.push(
            `${enumField} change withheld: ${result.rows.map((row) => `"${row.value}"`).join(", ")} not proposed because other value(s) for this list were not valid — approving a partial list would replace the stored one`
          );
        }
      } else {
        enumArrayResults[enumField] = result.rows;
      }
      warnings.push(...result.warnings);
    }

    // socialLinks[] rows fold into the one `{ platform: url }` object the Camp
    // column stores. A row needs both halves, and a platform outside the
    // allowed set is refused like any other enum value.
    const socialResult = assembleNestedRows(
      entries.filter((e) => e.relPath.startsWith("socialLinks[].")),
      NESTED_ARRAY_FIELDS["socialLinks[]"],
    );
    warnings.push(...socialResult.warnings);
    refuse("socialLinks", refusedIn(socialResult.rows));
    const socialLinks: Record<string, string> = {};
    const socialProposals: FieldProposal[] = [];
    for (const row of socialResult.rows) {
      const platform = acceptedValue<string>(row.get("platform"));
      const url = row.get("url");
      if (row.get("platform")?.refused) continue;
      if (platform === null || !url || typeof url.candidateValue !== "string" || !url.candidateValue.trim()) {
        if (row.size > 0) warnings.push(`socialLinks entry "${rowExcerpt(row)}" dropped: it needs both a platform and a url`);
        continue;
      }
      if (platform in socialLinks) {
        if (socialLinks[platform] !== url.candidateValue.trim()) {
          droppedEntries.push(`socialLinks: a second ${platform} link (${url.candidateValue.trim()}) was left out; ${socialLinks[platform]} was kept`);
        }
        continue;
      }
      socialLinks[platform] = url.candidateValue.trim();
      socialProposals.push(url);
    }
    if (socialProposals.length > 0) {
      scalars.socialLinks = {
        candidateValue: socialLinks,
        ...withConfidence(meanReportedConfidence(socialProposals.map((fp) => fp.confidence))),
        excerpt: socialProposals[0].excerpt,
        locator: socialProposals[0].locator,
        extractor: socialProposals[0].extractor,
      };
    }
    operatorWarnings.push(...refusalWarnings);

    const multiProgram = collapsedPrograms ? { names: programNames, withheldFields: withheldProgramFields } : undefined;
    if (multiProgram) operatorWarnings.push(multiProgramWarning(multiProgram));
    warnings.push(...operatorWarnings);

    for (const e of rawEntries) allProposals.push(e.proposal);

    items.push({
      itemIndex,
      scalars,
      ageGroups,
      schedules,
      pricing,
      campTypes: enumArrayResults.campTypes,
      categories: enumArrayResults.categories,
      allProposals,
      warnings,
      operatorWarnings,
      refusedValues,
      conflictingValues,
      droppedEntries,
      ...(partialSchedules ? { partialSchedules } : {}),
      ...(multiProgram ? { multiProgram } : {}),
    });
  }

  return items;
}
