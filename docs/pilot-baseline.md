# Pilot baseline

The read-only measurement for roadmap package A ([plan](./campfit-planning-roadmap.md#a--baseline-and-release-controls--23-days)). Rerun it for the same cohort before and after each pilot release, and record each run's output in the private review workflow. It reads the public camp projection (`publicAvailability`), so it counts only what a family can see. It writes nothing and prints only aggregate counts.

Code: [lib/pilot-baseline.ts](../lib/pilot-baseline.ts), [scripts/pilot-baseline.ts](../scripts/pilot-baseline.ts), [tests](../tests/unit/pilot-baseline.test.ts). Fixtures: [tests/fixtures/pilot-baseline](../tests/fixtures/pilot-baseline).

## Commands

```sh
# Dry run: synthetic fixture, no database, no network
pnpm exec tsx scripts/pilot-baseline.ts --fixture tests/fixtures/pilot-baseline/synthetic-camps.json --as-of 2026-12-21

# Read-only against the database in DATABASE_URL (projects today)
pnpm exec tsx scripts/pilot-baseline.ts --community denver --cohort ~/private/pilot-cohort.json

# Full aggregate report as JSON
pnpm exec tsx scripts/pilot-baseline.ts ... --json

# Tests
pnpm exec vitest run --config vitest.unit.config.ts tests/unit/pilot-baseline.test.ts
```

`--community` takes a lower-case slug and can be repeated or comma-separated. A repeated slug counts once, and an empty value is an error. The default is every public community. `--cohort` is a JSON array of camp ids or slugs for a selected pilot cohort. Keep it outside the repository; the report gives only its size. `--fixture` accepts any JSON array of camp projections, so a privately saved projection can be replayed offline in the same way. `--recent-days` (default 14) sets how old a provider calendar observation can be and still count. `--year` defaults to the summer season of `--as-of`. Every scenario must fall inside that year, so `--year 2028` with the frozen 2027 scenarios is an error, not an empty result. Dates must be real calendar days: `2027-02-30` is rejected.

### Public CI

With `GITHUB_ACTIONS=true` the output follows [public workflow privacy](./public-workflow-privacy.md). Community slugs appear only as a count (`"communities": { "requested": 1 }`). A custom `--scenarios` file gives totals without per-scenario rows, because its ids are free text. The frozen repository scenarios keep their rows. A failure prints one fixed line, so rerun locally to see the reason.

## What it counts

**Cohort.** Public listings whose primary type is summer day camp, within the scope. Providers are grouped by provider record, then organization name, then website host. A listing with none of these still counts as an option, but never as a separate provider toward the two-provider rule. The report counts these listings as `campsWithoutProvider`.

**Sessions.** Each projected session starting in the season year is a dated session, which matches the December 19 public count of 1,069 rows. For each one, the report counts a standard time range (start before end), a dollar signal (any session or listing-wide amount), both, unambiguous tuition (the existing `sessionEstimate`; $0 counts as a known amount, and also as a dollar signal), late pickup and early drop-off fields, care after regular hours, stated ages or grades, and a recent provider calendar offer. Each row that lacks a fact is counted under an unknown reason.

**Scenarios.** There are 20 fixed synthetic family needs in `scenarios.json`. Each has a rising grade, an age, dates, weekdays and drop-off and pickup times. Each listing is checked as one option against each need, in this order:

| Stage | Passes when | Otherwise |
|---|---|---|
| Dates | A session covers every requested day | `no-session-on-date` |
| Eligibility | Session ages or grades fit, else listing-wide groups; grades decide over ages | `ineligible`, `eligibility-unknown` |
| Hours | Regular hours cover the window, or listed early drop-off and late pickup do | `hours-short`, `hours-unknown` |
| Tuition | `sessionEstimate` resolves to one amount | `tuition-unknown` |
| Required charges | A reviewed care sheet exists and the shared quote ([care quotes](./care-quotes.md)) for the scenario's dates is complete. With a sheet, that quote also decides the hours stage | `required-charges-not-recorded`, `extended-care-charge-not-recorded`, `quote-incomplete` |

A scenario meets a measure when at least three options from at least two providers qualify:

- `scheduleFit`: dates, eligibility and hours.
- `scheduleFitWithTuition`: schedule fit plus tuition.
- `completeQuote`: the core measure from the plan, with known required charges.
- `…RecentlyAvailable`: the subset where every requested day has a session the provider's calendar offered within `--recent-days` before the as-of date and no later than it (`rules.recentSince` to `rules.recentUntil`).

A scenario that misses the core measure keeps a **missing fact**. This is the most common reason options stopped at the first stage where the scenario fell short, or `single-provider` when there were enough options but too few providers.

## Known limits

- `completeQuote` stays at 0 until reviewed care sheets exist. That is the honest baseline, not a defect. The database run reads published sheets. A fixture run takes `--care-rules <file>`. The synthetic sheets in `care-rules.json` give 9 of 20 scenarios a complete quote, and `tests/unit/pilot-baseline-care.test.ts` locks this.
- Availability evidence is only the session `booking` observation from a provider calendar. A camp-wide registration status does not count. The public projection already hides sessions the calendar no longer offers. When a fixture is projected for an earlier `--as-of`, observations made after that date are dropped first, so they neither offer a session nor hide one.
- Date coverage uses each session's date range. It cannot tell whether a camp is closed on a holiday inside that range.
- A bare `12:00` does not say which half of the day it is, so the shared time parser treats it as unknown. Write `noon` in scenarios.
- The database run uses today's projection, so `--as-of` is accepted only with `--fixture`. To compare dates, keep the JSON output of each run.
- Fixtures are synthetic (`example.test` hosts, generic program names). Do not add live exports, review evidence or participant records to the repository.

The synthetic dry run should report 10 listings from 8 providers, 74 dated sessions, 12 of 20 scenarios with schedule fit and 0 with a complete quote. The unit test locks these numbers.
