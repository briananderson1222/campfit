# Pilot readiness

The decision aid for roadmap package P ([plan](./campfit-planning-roadmap.md#p--release-verification-and-expansion-decision--24-days)). You enter aggregate counts from the private review workflow. It returns one decision for each of the five pilot areas, using P's thresholds. It runs offline: no database, no network, no server, and no app page. It refuses to run in public CI.

Code: [lib/pilot-readiness.ts](../lib/pilot-readiness.ts), [scripts/pilot-readiness.ts](../scripts/pilot-readiness.ts), [tests](../tests/unit/pilot-readiness.test.ts). It pairs with the [pilot baseline](./pilot-baseline.md) from package A.

## Commands

```sh
# 1. Start from a blank input. Every count is null, which means "not measured". Keep the file outside the repository.
pnpm exec tsx scripts/pilot-readiness.ts --template > ~/private/pilot-readiness.json

# 2. Fill in the counts you have, then score them
pnpm exec tsx scripts/pilot-readiness.ts --input ~/private/pilot-readiness.json

# Take planning coverage from package A's JSON report instead of typing it in
pnpm exec tsx scripts/pilot-baseline.ts --community denver --json > ~/private/baseline.json
pnpm exec tsx scripts/pilot-readiness.ts --input ~/private/pilot-readiness.json --baseline ~/private/baseline.json

# JSON output, and a self-contained visual report
pnpm exec tsx scripts/pilot-readiness.ts --input ... --json --html ~/private/pilot-readiness-2027-08-15.html

# Tests
pnpm exec vitest run --config vitest.unit.config.ts tests/unit/pilot-readiness.test.ts
```

The input accepts only the template's fields. Each one is a whole number or `null`, except `asOf` (a date) and `medianMinutesToDetect`. An unknown field is an error, so a misspelt key cannot silently count as "not measured", and names, URLs and notes cannot get into a report. Impossible counts are rejected, such as more matches than quotes checked or more returning directors than submitting ones. `--baseline` must be a report over A's 20 fixed scenarios, with `completeQuote` between 0 and 20. A typed planning count that disagrees with it is an error. A `scenarios` value other than 20 is rejected wherever it comes from.

`--html` must end in `.html`, sit in an existing folder and resolve outside the repository after symlinks. A destination that is a symlink or a folder is refused. The report is written to a new temporary file (exclusive create, mode 600) and renamed into place, so an existing world-readable report is replaced by a private one and a symlink is never written through. The page shows one card per area: its decision, a pill per check (glyph and count, such as `Match 49/50`) and a short next step. A safety stop also gets a banner at the top. Full labels, goals, P's exact response and the glossary sit in native disclosures, which print expanded in browsers that support `::details-content`. The file has no scripts, links or remote resources, and its content security policy blocks all network loads.

## How it decides

| Area | Required checks (P's numbers) | Evidence |
|---|---|---|
| #1 Cost | `quotesMatched` ≥ 48 of 50 `quotesChecked` · `providers` ≥ 10 · `mandatoryChargeOmitted` = 0. `incompleteQuotes` is reported only. | Sample |
| #2 Deadlines | `eventsChecked` ≥ 30 · `timeZones` ≥ 2 · 0 duplicate, wrong-audience or wrong-time sends in `replay` and in `pilot` | Sample, Replay, Live |
| #3 Planning | `scenariosMet` ≥ 14 of A's 20 (`completeQuote`) · `householdsFoundGap` ≥ 8 of 10 `households` | Coverage, Sample |
| #4 Availability | `live`: `agreed` ≥ 19 of 20 `reopenings` · 0 `duplicateAlerts` in `alerts` sent. `shadow` has the same fields and is supporting. `medianMinutesToDetect` is reported only. | Live, Shadow |
| #5 Providers | Of `invited` (10): `submittedOrConfirmed` ≥ 5 · `returned` ≥ 3 · `willingToPay` ≥ 2 | Live, Sample |

**Check status**

- ✓ **Pass**: the target is met at P's sample size. A larger sample must reach the same rate. For example, 96 of 100 quotes pass and 95 of 100 miss.
- … **Insufficient**: the count is null, or the sample is smaller than P asks for. Zero errors out of zero sends is insufficient, not a pass.
- ✕ **Missed**: the target is missed at P's sample size. A smaller sample counts as missed early only when each item is already settled and the planned sample can no longer reach the target. For example, 3 mismatches among 10 checked quotes is already missed. Provider counts never miss early, because directors can still act.
- ■ **Safety stop**: a count P requires to be zero is above zero. One is enough, at any sample size.

**Area decision.** The worst required check sets the decision: **Safety stop**, then **Target missed**, then **Insufficient evidence**, then **Targets met**. The report shows P's response for a missed target or a safety stop. For insufficient evidence, it lists what to collect. Shadow checks can stop an area or mark it missed, but they can never satisfy one. With shadow evidence alone, availability stays insufficient. When the shadow targets pass, the report says to start opt-in alerts for selected participants. For planning, it states whether the miss comes from missing supply (coverage), a confusing interaction (households) or both. Whether to stop a missed pilot for good remains a product decision.

**Evidence kinds.** Only **Live** counts are pilot outcomes. **Replay** counts come from synthetic or recorded events where nothing was sent. **Shadow** counts come from projected alerts. **Coverage** counts come from A's fixed scenarios. **Sample** counts come from staff checks or observed participants. The report labels every row, so a reader can see which decisions rest on live outcomes.

## Release checklist

Work through this list before each pilot release. Record the result in the private review workflow, not in this repository.

- [ ] Unit tests for pricing, date math, eligibility and transition rules pass.
- [ ] Migration, ownership, concurrent delivery, stale review and deletion tests pass on a disposable [local database](./local-dev.md).
- [ ] The summer plan, fee linkage and registration suites cover the change.
- [ ] Browser checks pass for small screens, keyboard-only use, status text that does not rely on colour, English and Spanish labels, calendar downloads and sign-in recovery.
- [ ] Old saved plans, invites, digest controls, provider feedback and unsaved-camp deletion still work.
- [ ] Type checks, lint and the affected suites pass, with fake dates and fake mail adapters.
- [ ] No production data or private identifiers appear in [public workflow logs](./public-workflow-privacy.md).
- [ ] Pilot pages and exports match the previous version before activation.
- [ ] The [pilot baseline](./pilot-baseline.md) has been rerun for the cohort, and its JSON is saved privately.

## Rollout and rollback

Each feature has its own server-side switch in [lib/rollout.ts](../lib/rollout.ts). A switch is set to `off`, `staff` or `on`, with optional `_LISTINGS`, `_COMMUNITIES` and `_ACCOUNTS` scopes. Changing a switch needs a redeploy.

- [ ] **Staff first**: set the switch to `staff` and preview on scoped listings.
- [ ] **Selected participants**: stay in `staff` and add their IDs to `_ACCOUNTS`.
- [ ] **One community**: set the switch to `on` with `_COMMUNITIES` set to one slug. Expand only when the area's decision is **Targets met**.
- [ ] **On a safety stop**: pause the affected sends or imports independently, by setting that switch to `off` or `staff`. Preserve the delivery ledger, then apply P's response for the area.
- [ ] **Before removing an old read path**: complete a rollback drill. Turn the switch off and confirm that private choices, delivery history and reviewed evidence survive. Then turn it back on.
- [ ] Tell affected families plainly that a rollback cannot recall email that was already sent or retract a calendar file they downloaded.
- [ ] **Weekly**: rescore with fresh counts and keep each JSON output privately, so you can compare runs.

## Known limits

- The thresholds are P's proposals for a small pilot. Changing one means changing the code and its tests.
- The tool trusts the counts it is given. It cannot check a count against source evidence. Keep the working behind each count in the review workflow.
- A rate above P's sample size is compared to P's ratio. A sample larger than planned can therefore pass with more misses in absolute terms, for example 4 of 100 against 2 of 50.
- The sample-size rules for providers and time zones count distinct values, but only as numbers you enter. The tool cannot see which providers or zones were covered.
- Checklist items are not scored. Track them in the review workflow.
