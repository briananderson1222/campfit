# Public workflow privacy

The repository is public, so anyone can read its GitHub Actions logs. The
directory refresh workflow (`.github/workflows/scrape.yml`) and the browser
crawls workflow (`.github/workflows/browser-crawls.yml`) read production
data, so their logs may contain only aggregate operations data.

## What public logs may contain

- Counts and totals, such as listings, reviews, failures, proposals and
  model calls.
- Fixed category names from code, such as `TIMEOUT`, `Finish review`,
  `redirect`, `older` and `reviewer-work`. Stored values outside a known
  vocabulary are reported as `other`.
- Configuration that is already in the repository, such as model names,
  batch sizes and response budgets.
- Crawl run start times, so an operator can use `retry-cutoffs`.
- Error codes from explicit lists only: the application's own codes
  (`APPLICATION_ERROR_CODES`, such as `INVALID_DISCOVERY_TARGETS`), generic
  network codes (`NETWORK_ERROR_CODES`, such as `ECONNREFUSED`) and Postgres
  SQLSTATEs with a documented class (`23505`). Every other value becomes
  `unknown`, even when it looks like a constant: an upper-case string can
  still be a provider name, slug or secret.

## What public logs must never contain

- Camp slugs, names, IDs or any other identifiers. This includes
  deterministic hashes of them: anyone can hash the public directory's slugs
  and reverse the hash.
- URLs, including provider pages, booking links and snapshot references.
- Proposal values, quotes, page text, model output or private review
  observations.
- Combinations of several attributes for the same record. A joined key such
  as `mismatch/older/public/opened/changed-source` can single out one review
  when its count is 1. Public output reports each dimension separately.
- Raw error messages or stack traces. These can include URLs, camp names or
  database details.
- Operator inputs, such as `camp_slugs`, `source` and `cutoff_run`.
- Per-selection inspection lines. `inspect-dates` and `inspect-sources` run
  on an operator's private camp list, so a line per position would tie each
  outcome to a known slug.

## How the scripts enforce it

`scripts/public-report.ts` holds the shared helpers:

- `enterPublicReporting()`: when `GITHUB_ACTIONS=true`, keeps one writer for
  the script's deliberate lines and silences every other `console` method,
  which stops library logs from reaching the job log. Local runs print
  everything.
- `publicErrorCode()`, `fixedCategory()`, `countCategories()` and
  `marginalCounts()` reduce values to safe categories.
- `publicIngestionSummary()` turns the source sweep report into totals.
- `inspectionReport()` handles `inspect-dates` and `inspect-sources`. In
  public CI it prints one totals line per run (`inspected` and a count per
  fixed reason) and drops positions, readers, link counts and capture traces.
  Locally it also prints a detail line per selection, and `inspect-dates`
  prints its schedule capture trace.
- When you add an error code, add it to `APPLICATION_ERROR_CODES`. A test
  fails when a `{ code: '...' }` in `scripts/` or `lib/` is missing.

Scripts covered: `crawl-queue-report.ts`, `audit-crawl-evidence.ts`,
`inspect-dates.ts`, `inspect-sources.ts`, `refresh-directory.ts` and
`scrape.ts`.

The workflow's first step, **Mask operator selections**, reads every
free-text input (`camp_slugs`, `source` and `cutoff_run`) from the event file
and registers each value, and each comma-separated item, with `::add-mask::`.
Each step prints its `env:` block in the log, so these values must be masked
before any step gets them in its environment. The step never echoes a value
itself.

A mask covers a single line. When an input has more than one line, the step
masks each line and its items, then fails with a fixed message before any
other step runs. Scheduled runs have no inputs, so the step does nothing.
Free-text inputs are never interpolated into `run:` scripts. When you add a
free-text input, add it to the step's key list; a test checks that every
`type: string` input is masked.

## Where to find details privately

- Admin pages for crawl failures, the refresh plan and reviews show the
  affected listings.
- `CrawlRun` rows keep per-camp logs and errors.
- Running a script locally, without `GITHUB_ACTIONS=true`, prints the full
  diagnostics. For example, `audit-crawl-evidence.ts` prints the combined
  breakdown, and `scrape.ts` prints the per-source report with URLs and
  errors. Keep that output off public issues, pull requests and commits.

## Content boundary guard

`pnpm check:content-boundary` (`scripts/check-content-boundary.cjs`, run by
`pnpm lint` in CI) checks every **tracked** file, so it also catches files
added with `git add -f` past `.gitignore`. It rejects:

- `.flow-agents/` runtime files.
- Local output directories: `artifacts/`, `.kontourai/`, `.d1-replay-sample/`,
  `.omx/`, `test-results/`, `playwright-report/`, `.playwright/`, `.vercel/`,
  `.next/` and `blob-report/`.
- Environment files (`.env`, `.env.*`) except `*.example`, `*.sample` and
  `*.template`.
- Key material and credential files (`*.pem`, `*.key`, `*.p12`, `*.pfx`,
  `id_rsa`, `credentials.json`, `service-account*.json`, `.pgpass` and
  similar).
- Data exports (`.csv`, `.tsv`, `.xlsx`, `.jsonl`, `.ndjson`, `.parquet`,
  `.har`) and files named as exports, audits, evidence, observations,
  proposals or production data. This rule skips `tests/fixtures/`,
  `examples/` and the six approved historical spreadsheets, listed by exact
  name: `data/Denver Camps 2026.xlsx.csv` and its `sleepaway`, `family`,
  `winter`, `break` and `virtual` variants. Any other name or folder under
  `data/` fails, including side sheets such as `tips` and later years.
- In any directory, fixtures and examples included:
  - database dumps and backups (`.dump`, `.pgdump`, `.bak`, `.backup`,
    `.sqlite`, `.sqlite3`, `.db`);
  - compressed or archived files (`.gz`, `.tgz`, `.bz2`, `.xz`, `.zst`,
    `.zip`, `.tar`, `.7z`, `.rar`), which the content scan cannot read;
  - `.sql` files other than `prisma/migrations/*.sql` and `scripts/sql/*.sql`;
  - data files (`.json`, `.csv`, `.sql`, `.txt`, `.yaml` and similar) inside a
    folder named for exports, dumps, backups or production data, at any depth,
    such as `data/exports/` or `tests/fixtures/prod-dump/`. Route folders such
    as `app/api/calendar/export/` hold source and pass.
- Anything in `public/`, which the site serves verbatim, other than static web
  assets: images, fonts, `.js`, `.css`, `.webmanifest`, `manifest.json` and
  `robots.txt`.
- Run logs and Playwright traces.
- High-confidence secret formats in any tracked text file: private keys,
  GitHub, Anthropic, OpenAI, AWS, Slack, Stripe live, Supabase secret and
  Vercel tokens, Supabase `service_role` JWTs, and Postgres URLs with an
  inline password on a non-local host. Placeholders such as `${PGPASSWORD}`,
  `<password>` or `localhost` URLs pass.

Findings name the file and rule only, never the matched value.

Fixtures and examples must still be synthetic or already public. If a real
need for a new data file appears, add a narrow path rule with a reason,
not a broad allowance.

## Tests

- `tests/unit/public-report.test.ts` covers redaction helpers, the error code
  lists (including upper-case values that must become `unknown`), inspection
  totals in public CI and detail locally, console silencing in public CI,
  source checks that the public scripts don't hash or print slugs, and the
  workflow mask step. It runs the mask step against sample event payloads,
  including `cutoff_run`, multi-line values and a scheduled run.
- `tests/unit/content-boundary.test.ts` covers path and secret rules,
  including exact historical names, `public/` assets, loose SQL, archives and
  nested exports, plus placeholder handling, forced tracking in a throwaway
  repository and a passing run on this repository.

Run both with:

```sh
pnpm exec vitest run --config vitest.unit.config.ts tests/unit/public-report.test.ts tests/unit/content-boundary.test.ts
```
