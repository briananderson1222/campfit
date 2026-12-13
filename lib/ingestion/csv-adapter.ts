/**
 * CSV Ingestion Adapter — parses Denver Camps CSV files into normalized CampInput records.
 *
 * The Denver export uses different columns for each type of camp.
 * - Main (summer day camps) — 40+ columns with week availability
 * - Sleepaway and family camps — named sessions and pricing
 * - Winter break — holiday-specific date columns
 * - School break — single-day off columns
 * - Virtual — program details only
 */

import { CampType, summerWeeks } from "@/lib/types";
import { CampInput, DataIngestionAdapter, IngestionResult, SourceType } from "./adapter";
import { isDenverMetro, normalizeCity } from "./discovery/denver-metro";
import { parsePricing } from "./price-parser";
import { parseAgeGroups, parseColumnAgeMarker } from "./age-parser";
import { parseHours, parseEarlyDropOff, parseLatePickup, parseWeekColumns, parseWeeksRunField } from "./schedule-parser";
import { classifyCategory, inferCategoryFromText } from "./category-classifier";
import { parseRegistrationStatus, parseRegistrationDate } from "./registration-parser";
import { looksLikeArtifactName, containsEditorialMarker } from "./content-guards";

/**
 * Which type of CSV file is being parsed.
 * Determines column mapping and camp type.
 */
export type CsvFileType = "summer" | "sleepaway" | "family" | "winter" | "break" | "virtual";

const FILE_TYPE_TO_CAMP_TYPE: Record<CsvFileType, CampType> = {
  summer: "SUMMER_DAY",
  sleepaway: "SLEEPAWAY",
  family: "FAMILY",
  winter: "WINTER_BREAK",
  break: "SCHOOL_BREAK",
  virtual: "VIRTUAL",
};

export class CsvIngestionAdapter implements DataIngestionAdapter {
  readonly sourceType: SourceType = "CSV";

  constructor(
    private rows: Record<string, string>[],
    private fileType: CsvFileType,
    private seasonYear: number,
  ) {}

  async fetch(): Promise<Record<string, string>[]> {
    return this.rows;
  }

  normalize(row: Record<string, string>): CampInput | null {
    const name = findColumn(row, ["Name", "name"])?.trim();
    if (!name) return null;

    // Skip header/instruction rows
    if (/^20\d\d notes/i.test(name) || name.toLowerCase().includes("updater")) {
      return null;
    }

    // Reject scrape/spreadsheet artifact names (audit F-03), e.g.
    // "Caresplit … - Now Grasshopper Kids, see that row." Throwing (rather than
    // returning null) surfaces the rejection in the ingestion error report /
    // seed error list instead of silently dropping the row.
    if (looksLikeArtifactName(name)) {
      throw new Error(
        `Rejected camp: name looks like an import artifact: ${JSON.stringify(name)}`
      );
    }

    const campType = FILE_TYPE_TO_CAMP_TYPE[this.fileType];

    // ── Category ──
    const rawCategory = findColumn(row, ["Category", "category"]) || "";
    let category = classifyCategory(rawCategory);
    const description = findColumn(row, ["Description", "description"]) || "";
    if (category === "OTHER") {
      category = inferCategoryFromText(name, description);
    }

    // ── Location ──
    const neighborhood = findColumn(row, ["Part of Town", "part of town"]) || "";
    const address = findColumn(row, ["Location", "location"]) || "";

    // ── Hours ──
    const rawHours = findColumn(row, ["Hours", "hours"]) || "";
    const hours = parseHours(rawHours);

    // ── Early drop off / Late pickup ──
    const rawEarlyDropOff = findColumn(row, [
      "Early Drop Off (8-9 am) Y/N or time",
      "Early Drop Off",
      "early drop off",
    ]) || "";
    const rawLatePickup = findColumn(row, [
      "Late Pick up (after 4) (Y/N or latest time)",
      "Late Pick up",
      "late pick up",
    ]) || "";
    const earlyDropOff = parseEarlyDropOff(rawEarlyDropOff);
    const latePickup = parseLatePickup(rawLatePickup);

    // ── Pricing ──
    const rawCost = findColumn(row, [
      "Cost Per Week, if Blue 2025 info",
      "Cost Per Week",
      "cost per week",
    ]) || "";
    const rawDiscounts = findColumn(row, ["Discounts Offered", "discounts offered"]) || "";
    const pricing = parsePricing(rawCost, rawDiscounts);

    // ── Ages ──
    // Drop any age group whose label carries an editorial marker (audit F-10):
    // "** VERIFY ** Pre-K …" reached the age-parser's raw-text fallback and
    // shipped to a live camp card. Better to omit the age field than render the
    // marker; the record itself still imports.
    const ageGroups = this.parseAges(row).filter(
      (ag) => !containsEditorialMarker(ag.label)
    );

    // ── Registration ──
    const rawRegStatus = findColumn(row, [
      "Registration Status",
      "registration status",
    ]) || "";
    const registrationStatus = parseRegistrationStatus(rawRegStatus);

    const rawRegDate = findColumn(row, [
      "Registration Date",
      "registration date",
    ]) || "";
    const { date: registrationOpenDate, time: registrationOpenTime } =
      parseRegistrationDate(rawRegDate, findColumn(row, ["Registration Time"]));

    // ── Schedule ──
    const schedules = this.parseSchedules(row, hours, earlyDropOff, latePickup);

    // ── Other fields ──
    const rawLunch = findColumn(row, ["Lunch", "lunch"]) || "";
    const lunchIncluded = /^(?:y|yes|(?:lunch )?(?:included|provided))$/i.test(rawLunch.trim());

    const websiteUrl = findColumn(row, ["Link", "link"]) || "";
    const notes = findColumn(row, ["Notes", "notes"]) || null;
    const interestingDetails = findColumn(row, [
      "Interesting Camp Sessions",
      "interesting camp sessions",
    ]) || null;

    // ── Slug ──
    const slug = slugify(name);

    // ── City ──
    // A partial header match for City would also match Capacity.
    const cityColumn = Object.keys(row).find(key => key.trim().toLowerCase() === "city");
    const suppliedCity = cityColumn && row[cityColumn]?.trim();
    const city = suppliedCity && !/^(?:TBD|TBA|unknown|n\/?a|-+)$/i.test(suppliedCity)
      ? suppliedCity : extractCity(address);

    return {
      slug,
      name,
      description,
      notes,
      campType,
      category,
      websiteUrl,
      interestingDetails,
      city,
      region: null,
      neighborhood,
      address,
      latitude: null,
      longitude: null,
      lunchIncluded,
      registrationOpenDate,
      registrationOpenTime,
      registrationStatus,
      sourceType: "CSV",
      sourceUrl: null,
      dataConfidence: "PLACEHOLDER",
      ageGroups,
      schedules,
      pricing,
    };
  }

  async ingest(): Promise<IngestionResult> {
    const rows = await this.fetch();
    const result: IngestionResult = {
      total: rows.length,
      created: 0,
      updated: 0,
      skipped: 0,
      errors: [],
    };

    for (let i = 0; i < rows.length; i++) {
      try {
        const camp = this.normalize(rows[i]);
        if (camp) {
          result.created++;
        } else {
          result.skipped++;
        }
      } catch (error) {
        const name = findColumn(rows[i], ["Name", "name"]) || `Row ${i}`;
        result.errors.push({
          row: i,
          name,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return result;
  }

  private parseAges(row: Record<string, string>): CampInput["ageGroups"] {
    // First, try the main "Ages/Grades" column
    const rawAges = findColumn(row, ["Ages/Grades", "ages/grades"]) || "";
    const mainAges = parseAgeGroups(rawAges);

    if (mainAges.length > 0) return mainAges;

    // If no main ages, try individual grade columns (summer CSV)
    const gradeColumns = [
      "PreK",
      "Kindergarten (ages 5-6)",
      "1st-2nd Grades (Ages 6-8)",
      "3-4th Grades (Ages 8-10)",
      "5th-6th Grades (ages 9-11)",
      "7th-8th Grades (ages 11-13)",
      "9th and 10th Grades (ages 13-16)",
      "11th and 12th Grades (ages 16-18)",
    ];

    const columnAges: CampInput["ageGroups"] = [];
    for (const col of gradeColumns) {
      const value = row[col];
      if (value) {
        const parsed = parseColumnAgeMarker(col, value);
        if (parsed) columnAges.push(parsed);
      }
    }

    // Merge contiguous grade ranges into a single group
    if (columnAges.length > 0) {
      return mergeContiguousAgeGroups(columnAges);
    }

    return [];
  }

  private parseSchedules(
    row: Record<string, string>,
    hours: { startTime: string | null; endTime: string | null },
    earlyDropOff: string | null,
    latePickup: string | null
  ): CampInput["schedules"] {
    if (this.fileType === "summer") {
      const weeks = summerWeeks(this.seasonYear);
      const keys = Object.keys(row);
      const weekColumnNames = weeks.map(week =>
        keys.find(key => key.trim().replace(/\b(June|July|August)\b/g, m => m.slice(0, 3)).replace("–", "-")
          .replace(/\s*\(Holiday Week\)$/i, "") === week.label) ?? week.label);
      return parseWeekColumns(row, weekColumnNames, hours, earlyDropOff, latePickup, weeks);
    }

    if (this.fileType === "sleepaway" || this.fileType === "family") {
      const rawWeeks = findColumn(row, ["Weeks Run", "weeks run"]) || "";
      return parseWeeksRunField(rawWeeks, hours, this.seasonYear);
    }

    // The new winter sheet also has a stale January date. Only accept the
    // two week headings that match its December 2026 calendar.
    if (this.seasonYear === 2027 && this.fileType === "winter") {
      return this.parseDateColumns(row, hours, earlyDropOff, latePickup, [
        { col: "Dec 21-25 (Holiday Week)", start: "2026-12-21", end: "2026-12-25" },
        { col: "Dec 28-Jan 1 (Holiday Week)", start: "2026-12-28", end: "2027-01-01" },
      ]);
    }
    // These fixed break columns belong only to the original 2025–26 sheet.
    if (this.seasonYear !== 2026) return [];
    if (this.fileType === "winter") {
      return this.parseDateColumns(row, hours, earlyDropOff, latePickup, [
        { col: "Dec 22-26 (Holiday Week)", start: "2025-12-22", end: "2025-12-26" },
        { col: "Dec 29-Jan 2 (Holiday Week)", start: "2025-12-29", end: "2026-01-02" },
        { col: "Dec 30-31", start: "2025-12-30", end: "2025-12-31" },
        { col: "Jan 2-3", start: "2026-01-02", end: "2026-01-03" },
        { col: "Jan 5-7", start: "2026-01-05", end: "2026-01-07" },
      ]);
    }

    if (this.fileType === "break") {
      return this.parseDateColumns(row, hours, earlyDropOff, latePickup, [
        { col: "January 19th - MLK day", start: "2026-01-19", end: "2026-01-19" },
        { col: "Feb 16th - President's Day", start: "2026-02-16", end: "2026-02-16" },
        { col: "Feb 27th - Prof dev day", start: "2026-02-27", end: "2026-02-27" },
        { col: "May 1 - Prof dev day", start: "2026-05-01", end: "2026-05-01" },
      ]);
    }

    return [];
  }

  private parseDateColumns(
    row: Record<string, string>,
    hours: { startTime: string | null; endTime: string | null },
    earlyDropOff: string | null,
    latePickup: string | null,
    dateColumns: { col: string; start: string; end: string }[]
  ): CampInput["schedules"] {
    const schedules: CampInput["schedules"] = [];

    for (const dc of dateColumns) {
      const value = row[dc.col]?.trim().toLowerCase() || "";
      if (/^(y|yes|x)$/.test(value)) {
        schedules.push({
          label: dc.col,
          startDate: dc.start,
          endDate: dc.end,
          startTime: hours.startTime,
          endTime: hours.endTime,
          earlyDropOff,
          latePickup,
        });
      }
    }

    return schedules;
  }
}

// ─── Helpers ─────────────────────────────────────────────

function findColumn(row: Record<string, string>, candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    // Exact match
    if (row[candidate] !== undefined) return row[candidate];
  }
  // Case-insensitive match
  const keys = Object.keys(row);
  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    const match = keys.find((k) => k.toLowerCase() === lower);
    if (match) return row[match];
  }
  // Partial match
  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    const match = keys.find((k) => k.toLowerCase().includes(lower));
    if (match) return row[match];
  }
  return undefined;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

// The Denver workbook also lists mountain camps and nearby municipalities.
// Keep these separate from the discovery area's eligibility rules.
const OTHER_CAMP_CITIES = new Set([
  "bailey", "black forest", "boulder", "colorado springs", "deckers", "durango",
  "estes park", "evergreen", "florissant", "fort collins", "granby", "indian hills",
  "keystone", "lafayette", "longmont", "louisville", "superior", "ward", "woodland park",
]);

function extractCity(address: string): string {
  // Match a locality before a state, ZIP or the end of an address. A venue
  // containing "Court", "Country" or "Community" is not a Colorado suffix.
  const found = new Set<string>();
  for (const line of address.split(/[;\n()/]|\s+and\s+|(?<=\bCO),\s+/i)) {
    const locality = line.trim()
      .replace(/[,\s]+\d{5}(?:-\d{4})?$/, "")
      .replace(/[,\s]+CO(?:lorado)?\.?$/i, "");
    const part = normalizeCity(locality).split(/[,|.]/).at(-1)?.trim() ?? "";
    // Allow an omitted comma after a street address, but never extract
    // "Denver" just because the venue name ends in "of Denver".
    const name = part.replace(/^\d+ .+ \b(?:ave|avenue|st|street|blvd|boulevard|dr|drive|rd|road|ct|court|way|ln|lane) /, "");
    if (isDenverMetro(name) || OTHER_CAMP_CITIES.has(name)) found.add(name);
  }
  // Drafts with conflicting or missing locations need staff input.
  return found.size === 1 ? [...found][0].replace(/\b[a-z]/g, letter => letter.toUpperCase()) : "";
}

function mergeContiguousAgeGroups(
  groups: CampInput["ageGroups"]
): CampInput["ageGroups"] {
  if (groups.length <= 1) return groups;

  // Sort by minAge
  const sorted = [...groups].sort((a, b) => (a.minAge ?? 0) - (b.minAge ?? 0));

  const merged: CampInput["ageGroups"] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];

    // If contiguous or overlapping, merge
    if (
      prev.maxAge !== null &&
      curr.minAge !== null &&
      curr.minAge <= (prev.maxAge ?? 0) + 2
    ) {
      prev.maxAge = Math.max(prev.maxAge ?? 0, curr.maxAge ?? 0);
      prev.maxGrade = Math.max(prev.maxGrade ?? 0, curr.maxGrade ?? 0);
      prev.label = `Ages ${prev.minAge}-${prev.maxAge}`;
    } else {
      merged.push(curr);
    }
  }

  return merged;
}
