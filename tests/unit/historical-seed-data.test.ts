// Guards the public historical seed CSVs in data/ against personal or internal
// spreadsheet content, and checks that the CSV adapter still reads programs
// from them. See docs/historical-seed-data.md.
import fs from "node:fs";
import path from "node:path";
import { parse } from "csv-parse/sync";
import { describe, expect, it } from "vitest";
import { CsvIngestionAdapter, type CsvFileType } from "@/lib/ingestion/csv-adapter";

const DATA_DIR = path.join(process.cwd(), "data");
const FILE_PATTERN = /^Denver Camps (20\d{2})(?:\.(sleepaway|family|winter|break|virtual))?\.xlsx\.csv$/;
const seedFiles = fs.readdirSync(DATA_DIR).filter(file => file.endsWith(".csv")).sort();

// Spreadsheet columns that held updater metadata, workflow status or freeform
// narrative. Their headers stay so the column layout matches the source sheet.
const BLANK_COLUMNS = [
  /^Updater Initials/i,
  /^Details to (Confirm|Be Verified)$/i,
  /Info Released Yet\?$/i,
  /^Description$/i,
  /^Notes$/i,
  /^Interesting Camp Sessions$/i,
];
const EMAIL = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
const PHONE = /\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/;
const REFERRAL = /\breferr(al|ed|er)\b/i;
const TRACKING_PARAM = /[?&](fbclid|gclid|utm_[a-z]+|mc_eid)=/i;
const LINK_TOKEN = /^(?:https?:\/\/|www\.)\S+$|^[\w-]+(?:\.[\w-]+)+(?:\/\S*)?$/i;

function readSheet(file: string) {
  const rows = parse(fs.readFileSync(path.join(DATA_DIR, file)), {
    relax_column_count: true,
    bom: true,
  }) as string[][];
  const headerIndex = rows.findIndex(row => row.includes("Name"));
  return { rows, headerIndex, headers: rows[headerIndex] ?? [] };
}

// Mirrors readCsv in scripts/seed.ts, which cannot be imported without
// connecting to a database.
function readSeedRows(file: string): Record<string, string>[] {
  const lines = fs.readFileSync(path.join(DATA_DIR, file), "utf-8").split("\n");
  let startLine = 0;
  for (let i = 0; i < Math.min(5, lines.length); i++) {
    if (lines[i].includes('"Name"') || lines[i].includes(",Name,")) {
      startLine = i;
      break;
    }
  }
  return parse(lines.slice(startLine).join("\n"), {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
    bom: true,
  }) as Record<string, string>[];
}

describe("historical seed CSVs", () => {
  it("only tracks files the seed command reads", () => {
    expect(seedFiles.length).toBeGreaterThan(0);
    expect(seedFiles.filter(file => !FILE_PATTERN.test(file))).toEqual([]);
  });

  describe.each(seedFiles)("%s", file => {
    const { rows, headerIndex, headers } = readSheet(file);
    const body = rows.slice(headerIndex + 1);
    const cells = body.flatMap((row, r) =>
      row.map((value, c) => ({ row: headerIndex + 2 + r, column: headers[c] ?? `#${c}`, value: value.trim() })),
    ).filter(cell => cell.value);
    // Report locations only, so a failure never echoes a private value.
    const where = (list: typeof cells) => list.map(cell => `row ${cell.row} [${cell.column}]`);

    it("has a header row with no freeform rows above it", () => {
      expect(headerIndex).toBeGreaterThanOrEqual(0);
      expect(headerIndex).toBeLessThan(5);
      const filled = rows.slice(0, headerIndex).filter(row => row.some(value => value.trim()));
      expect(filled.length).toBe(0);
    });

    it("leaves updater, workflow and narrative columns blank", () => {
      const blocked = cells.filter(cell => BLANK_COLUMNS.some(pattern => pattern.test(cell.column.trim())));
      expect(where(blocked)).toEqual([]);
    });

    it("contains no email addresses, phone numbers or referral content", () => {
      expect(where(cells.filter(cell => EMAIL.test(cell.value)))).toEqual([]);
      expect(where(cells.filter(cell => PHONE.test(cell.value)))).toEqual([]);
      expect(where(cells.filter(cell => REFERRAL.test(cell.value)))).toEqual([]);
    });

    it("keeps Link cells to provider URLs without click-tracking parameters", () => {
      const links = cells.filter(cell => /^Link$/i.test(cell.column.trim()));
      const invalid = links.filter(cell =>
        cell.value.split(/\s+/).some(token => !LINK_TOKEN.test(token) || TRACKING_PARAM.test(token)));
      expect(where(invalid)).toEqual([]);
    });
  });
});

describe("CSV adapter on the 2026 historical seeds", () => {
  // Expected programs per sheet. The summer sheet also has one artifact row
  // the adapter rejects on purpose (see content-guards).
  const expected: Record<CsvFileType, { programs: number; rejected: number }> = {
    summer: { programs: 107, rejected: 1 },
    sleepaway: { programs: 14, rejected: 0 },
    family: { programs: 1, rejected: 0 },
    winter: { programs: 16, rejected: 0 },
    break: { programs: 19, rejected: 0 },
    virtual: { programs: 0, rejected: 0 },
  };

  it.each(Object.entries(expected) as [CsvFileType, { programs: number; rejected: number }][])(
    "parses the %s sheet",
    (type, counts) => {
      const file = `Denver Camps 2026${type === "summer" ? "" : `.${type}`}.xlsx.csv`;
      const rows = readSeedRows(file);
      const adapter = new CsvIngestionAdapter(rows, type, 2026);
      const programs = [];
      let rejected = 0;
      for (const row of rows) {
        try {
          const program = adapter.normalize(row);
          if (program) programs.push(program);
        } catch {
          rejected++;
        }
      }
      expect({ programs: programs.length, rejected }).toEqual(counts);
      for (const program of programs) {
        expect(program.slug).toMatch(/^[a-z0-9-]+$/);
        expect(program.description).toBe("");
        expect(program.notes).toBeNull();
        expect(program.interestingDetails).toBeNull();
        expect(program.websiteUrl).not.toMatch(EMAIL);
      }
      if (programs.length) {
        expect(programs.filter(program => program.websiteUrl).length).toBeGreaterThan(programs.length / 2);
      }
    },
  );
});
