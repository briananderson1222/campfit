# Session availability and reopen alerts

Packages L–M of the [summer 2027 plan](./campfit-planning-roadmap.md). Each supported session shows the provider's last observed status, when it was checked, the provider's link and, when full or waitlisted, **Tell me if it reopens**. The three facts it keeps apart are in the [registration-status decision](./decisions/registration-status.md).

**Status today:** built and off. No operator has granted feed permission and no pilot is running. Nothing has been fetched, imported or sent.

It never changes `SessionBooking`, the holiday calendar sync, a camp's registration status or dates, opening reminders, saves, follows, plans or verification.

## Switches

Server-side; redeploy after a change. Modes and scope as in `lib/rollout.ts` (`_LISTINGS`, `_COMMUNITIES`, `_ACCOUNTS`).

| Variable | Off (default) | `staff` | `on` |
|---|---|---|---|
| `CAMPFIT_AVAILABILITY` | No reads, nothing shown | Staff preview + listed accounts | Families in scope |
| `CAMPFIT_AVAILABILITY_INGEST` | No imports, no fetches; admin API 404 | Admin imports and staff checks | Also scheduled feed fetches |
| `CAMPFIT_AVAILABILITY_ALERTS` | No watches, no deliveries; watch API 404 | Staff + listed accounts may watch | Families in scope |
| `CAMPFIT_AVAILABILITY_ALERTS_SEND` | Shadow: deliveries recorded as `SHADOW` | — | `live` emails |
| `CAMPFIT_AVAILABILITY_CRON_SECRET` | Job answers 401 | | |

Per source: **Pause** is the source's own stop switch (no imports, fetches or alerts; its statuses hide). A source in **Test** records everything, shows only to staff (as a preview) and never alerts. **Go live** shows it to families: a feed after 14 days of successful runs, an export after one import staff reviewed.

**Alerts need a sub-daily feed.** Only a live feed with a permitted refresh under 24 hours offers **Tell me if it reopens** or sends. Daily or slower feeds and operator exports show the status and when it was checked, nothing more.

## Sources (admins: `/admin/availability`)

A source needs the operator's **written permission** (where it is kept), a **named contact**, **status definitions** (`provider label = OPEN | FULL | WAITLIST | CLOSED | COMING_SOON | UNKNOWN`; anything else reads Unknown), an observation **expiry**, a time zone and the **listings** it may describe. Kind and feed address never change after creation.

- **Operator export.** Its own path (feeds are never imported). Paste the CSV (`id,status[,observed_at][,start_date][,end_date]`), say where the file is kept, set the export's expiry and confirm the operator sent it.
- **Feed.** JSON `{ "generatedAt", "sessions": [{ "id", "status", "observedAt"?, "startDate"?, "endDate"? }] }` at a fixed https address, fetched no faster than the permitted refresh, no redirects, through the egress guard. Failures back off (up to a day, never sooner than the permitted refresh) and change nothing.
- **Binding.** Every external ID is bound by staff to one session on a bound listing (**Needs a binding** suggests same-dated sessions with city and ages). Nothing binds automatically. A reused ID (other dates), a retired ID, a changed session or an unbound listing is quarantined.
- **Record a check.** A staff check of the provider's page, counted as a correction. It can confirm a weaker source's first open read.

## Rules

`lib/session-availability.ts` (pure, replayable); storage and delivery in `lib/session-availability-repository.ts`.

- Observations are append-only with their outcome: applied, out of order, stale, unmatched, quarantined.
- Expired → **Check provider**. Session change → state cleared and binding quarantined.
- Reopening = fresh **full/waitlist → open**: one authoritative event, or two reads from different runs. One ID until the next non-open state.
- Delivery: one row per watch and reopening; transactional claim; per-family lock; recheck watch (active since before detection, not expired), consent, public listing, source active, still open and fresh, same reopening; 24-hour cooldown per session, 3 emails per family per day; up to 3 attempts with one idempotency key.
- Cards: a small **Mixed availability** mark when a listing's fresh, live sessions differ (one batched query per directory page, only with the display switch fully `on`; no per-card or per-viewer reads).
- Premium parents can start watches on several saved sessions at once from the household plan (`POST /api/household/watches`, [household planner](./household-planner.md#premium)); each still goes through `setWatch`.
- Watches expire at the session's first day, local midnight in the source's time zone. Pause, resume and stop on the camp page, at `/alerts`, or one-click from the email.

## Rollout

1. Migration `065_session_availability.sql` (release step `scripts/deploy-invitations.ts` checks RLS and no `anon`/`authenticated` access).
2. `INGEST=staff`, `AVAILABILITY=staff`. Add the source in Test, bind, import. Check camp pages on a phone and in Spanish.
3. `INGEST=on` and schedule `/api/cron/session-availability` (Bearer secret) only after confirming hosting cadence and cost. Not in `vercel.json`.
4. Run at least two weeks. Read the tiles: runs ok, match failures, freshness, reopenings, staff checks, projected emails. No reopenings = accuracy unproven.
5. `ALERTS=staff` with pilot accounts, still shadow. Compare projected sends with independent checks (plan P: 19 of 20).
6. Activate the source, then `ALERTS_SEND=live`. Widen scope.

**Rollback:** set the switch off or pause the source. History, watches and deliveries are kept. Sent email cannot be recalled.

## Verify

```sh
pnpm exec vitest run --config vitest.unit.config.ts tests/unit/session-availability.test.ts
TEST_DATABASE_URL=postgresql://… pnpm exec vitest run tests/integration/session-availability.test.ts
pnpm exec tsx scripts/availability-replay.ts   # acceptance replay, no DB
TEST_DATABASE_URL=…/campfit_audit_test pnpm exec playwright test --config=playwright.audit.config.ts tests/admin-browser/session-availability.spec.ts
```
