/**
 * seed.ts — CSV → Postgres seeder
 *
 * Reads the Denver Camps CSV files, normalizes each row using
 * CsvIngestionAdapter, then stages new drafts for staff review.
 *
 * Run with npm run seed or npm run seed -- --year=2027 for a new set of CSVs.
 */

import * as fs from "fs";
import * as path from "path";
import { parse } from "csv-parse/sync";
import { Client } from "pg";
import { CsvIngestionAdapter, CsvFileType } from "@/lib/ingestion/csv-adapter";
import { stageCsvDraft } from "@/lib/ingestion/csv-draft";
import { resolvePgConfig } from "@/lib/db-config";
import { loadLocalEnv } from "./load-env";

loadLocalEnv();

// ─── Config ──────────────────────────────────────────────────

const DATA_DIR = path.join(process.cwd(), "data");

function inputFiles(year: number) {
  const types: CsvFileType[] = ["summer", "sleepaway", "family", "winter", "break", "virtual"];
  return types.map(type => ({
    type, file: `Denver Camps ${year}${type === "summer" ? "" : "." + type}.xlsx.csv`,
  }));
}

// ─── DB Connection ───────────────────────────────────────────

function getClient(): Client {
  const config = resolvePgConfig();
  if (!config) {
    throw new Error("Missing database env vars for seed script");
  }

  return new Client({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: config.ssl === false ? false : { rejectUnauthorized: false },
  });
}

// ─── CSV Reader ───────────────────────────────────────────────

function readCsv(filePath: string): Record<string, string>[] {
  const content = fs.readFileSync(filePath, "utf-8");

  // Skip the first row if it's a notes/instructions row (not a header)
  // The main CSV has a notes row before the actual header
  const lines = content.split("\n");
  let startLine = 0;

  // Find the actual header row (contains "Name" and "Category")
  for (let i = 0; i < Math.min(5, lines.length); i++) {
    if (lines[i].includes('"Name"') || lines[i].includes(",Name,")) {
      startLine = i;
      break;
    }
  }

  const csvContent = lines.slice(startLine).join("\n");

  try {
    const records = parse(csvContent, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
      bom: true,
    }) as Record<string, string>[];

    return records;
  } catch (e) {
    process.exitCode = 1;
    console.error(`  Parse error: ${e}`);
    return [];
  }
}

// ─── Main ─────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const year = args.length ? Number(args[0].match(/^--year=(20\d{2})$/)?.[1]) : 2026;
  if (!year || args.length > 1) throw new Error("Use npm run seed -- --year=2027 or omit the year for the 2026 files.");
  const files = inputFiles(year);
  if (!files.some(({ file }) => fs.existsSync(path.join(DATA_DIR, file)))) {
    throw new Error(`No CSV files found for ${year} in the data directory.`);
  }
  console.log(`Staging ${year} camp drafts for review.`);

  const client = getClient();

  try {
    await client.connect();
    console.log("✓ Connected to Postgres\n");
  } catch (e) {
    console.error("✗ Connection failed:", e);
    process.exit(1);
  }

  let totalCreated = 0;
  let totalSkipped = 0;
  const allErrors: { file: string; name: string; error: string }[] = [];

  for (const { file, type } of files) {
    const filePath = path.join(DATA_DIR, file);

    if (!fs.existsSync(filePath)) {
      console.log(`⚠️  Skipping ${file} — not found`);
      continue;
    }

    console.log(`📄 Processing ${file} (${type})...`);

    const rows = readCsv(filePath);
    console.log(`   ${rows.length} rows read`);

    const adapter = new CsvIngestionAdapter(rows, type, year);
    let created = 0;
    let skipped = 0;

    for (let i = 0; i < rows.length; i++) {
      try {
        const camp = adapter.normalize(rows[i]);

        if (!camp) {
          skipped++;
          continue;
        }
        if (!(await stageCsvDraft(client, camp))) {
          console.warn(`   Record ${i + 1} matches slug ${camp.slug}. Check the program and season in Directory review.`);
          skipped++;
          continue;
        }

        created++;

        if (created % 25 === 0) {
          process.stdout.write(`   ${created} camps written...\r`);
        }
      } catch (e) {
        const name = rows[i]["Name"] || rows[i]["name"] || `Row ${i}`;
        const error = e instanceof Error ? e.message : String(e);
        allErrors.push({ file, name, error });
        skipped++;
      }
    }

    console.log(`   ✓ ${created} drafts created, ${skipped} skipped`);
    totalCreated += created;
    totalSkipped += skipped;
  }

  await client.end();

  console.log(`\nImport summary`);
  console.log(`   ${totalCreated} drafts created`);
  console.log(`   ${totalSkipped} rows skipped`);

  if (allErrors.length > 0) {
    console.log(`\n⚠️  ${allErrors.length} errors:`);
    allErrors.slice(0, 10).forEach((e) =>
      console.log(`   [${e.file}] ${e.name}: ${e.error}`)
    );
    if (allErrors.length > 10) {
      console.log(`   ... and ${allErrors.length - 10} more`);
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
