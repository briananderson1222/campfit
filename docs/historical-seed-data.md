# Historical seed data

The `data/Denver Camps <year>*.xlsx.csv` files are public. `npm run seed` reads
them as described in [Spreadsheet imports](admin-launch-audit.md#spreadsheet-imports).
They hold program facts only. Every import becomes an unverified draft for staff review.

## What a seed file may contain

Keep the source sheet's header row and column order so the CSV adapter reads the file
unchanged. Fill only these program facts:

- program name and category
- hours, early drop-off and late pickup
- registration date, time and status
- weeks run and the weekly session columns
- area of town and venue address
- price, published discounts and lunch
- age and grade columns
- provider link

Leave these columns blank but keep their headers:

- `Updater Initials OR Update Complete`
- `Details to Confirm` or `Details to Be Verified`
- `… Info Released Yet?`
- `Description`
- `Notes`
- `Interesting Camp Sessions`

Before adding a file:

- Remove any instruction or notes rows above the header row.
- Remove email addresses, phone numbers and other contact details, including those
  of a provider's staff.
- Remove referral names and codes, family anecdotes and reviewer comments.
- A `Link` cell holds only provider URLs. Remove click-tracking parameters such as
  `fbclid` and `gclid`.
- Do not commit side sheets such as tips. Only the six seeded types belong in
  `data/`: the main summer file plus `sleepaway`, `family`, `winter`, `break` and
  `virtual`.
- The content boundary guard (`scripts/check-content-boundary.cjs`) allows only the
  approved file names. A new season's file needs review and an entry in its
  `HISTORICAL_DATA` list. See [Public workflow privacy](public-workflow-privacy.md#content-boundary-guard).

Edit only the cells that need it. Re-saving the whole file from a spreadsheet can
change quoting and line endings throughout.

## Original workbooks

Keep unredacted exports outside the repository, or in the ignored
`artifacts/season-<year>/` folder with owner-only permissions (`chmod 700` on the
folder and `600` on files). Never paste their contents into issues, pull requests or logs.

## Validation

`tests/unit/historical-seed-data.test.ts` checks every CSV in `data/`. It fails when:

- a file is not one of the seeded types
- content appears above the header row
- a blanked column has a value
- a cell contains an email address, phone number or referral
- a link is not a URL or carries a tracking parameter

Failures name the row and column, not the value. The test also runs the CSV adapter
against each 2026 sheet and checks the expected program counts. Update those counts
when you intentionally add or remove rows.

These tests do not need a database. The default Vitest config resets the integration
database first, so set `TEST_DATABASE_URL` to a throwaway Postgres database before running it.
