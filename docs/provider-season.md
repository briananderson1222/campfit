# Provider season view and insights

Roadmap packages H and N–O. A director with approved listing access corrects many sessions in one reviewed batch, and sees privacy-protected referral and area-demand counts.

## What it does

| Surface | Path | Who |
|---|---|---|
| Season view: listings, sessions, missing or aging details, next registration date, filters, multi-select, exceptions, before/after preview, receipt, "Confirm unchanged" | `/provider/season` | Directors with active, approved `ListingAccess` |
| Insights: four-week registration-link clicks per listing, area searches without matches, missing-detail links into the season view | `/provider/insights` | Same |
| Staff decision: apply, reject or ask to clarify | `/admin/provider-season/<reportId>` (linked from Corrections) | Admins and community moderators |

- **Nothing publishes on submission.** Each camp in a batch becomes one ordinary pending `CampReport` plus typed per-session changes (`ProviderSeasonChange`). The existing pending-report protection applies: one open correction per grant.
- **Rechecked at every step.** Preview, submission and staff apply each reread the grant (active, approved, same site, owner and community), rollout scope, season sessions and a version of every value the change depends on. A revoked grant is `rejected`; a camp that changed since preview is `stale`; neither writes anything. Each camp commits on its own.
- **Retries are safe.** A submission key per preview: a retry returns the stored receipt and never adds a second report. Reusing a key for different changes is refused.
- **No self-approval.** Staff can't decide a submission from their own account or email.
- **Apply** writes hours, early drop-off, late pickup and the official link under the camp's claim lock, logs to `CampChangeLog`, and withdraws verification of what changed, like a manual edit. It adds no verification caller: times go through the season editor's withdrawal-only `applyLockedSessionTimes` and the link through `updateLockedCampFields`, both already allowed refresh-only paths. Neither records evidence, so verification can stay or fall, never rise. Apply is refused if any value moved since submission or the grant ended.
- **Deadlines and care fees** go through `applyReviewedRegistrationDate` (C) and `applyReviewedCareFee` (E), each only while `CAMPFIT_REGISTRATION_EVENTS` / `CAMPFIT_CARE_QUOTES` is on. Otherwise, or when the result is not public yet (a queued time, a draft care sheet), the change is marked `ACCEPTED` for entry in Camp Data, and the director never reads "applied".
- **"Confirm unchanged"** is a dated `ProviderAttestation`, separate from staff verification. It never changes a badge. A listing reads as aging 120 days after its last confirmation or staff verification.

## Insights privacy

- Counted only while `CAMPFIT_PROVIDER_INSIGHTS_COLLECT=on`, within its scope; never with Do Not Track, Global Privacy Control, automation or a declined analytics choice. `/api/activity` is unchanged.
- The browser sends nothing unless the root layout rendered `data-insights="on"` on `<html>`, which it does only while that switch is `on`. Off, missing or any other value sends no request. The marker carries no scope, IDs or other settings; the server still checks scope and refuses when off. Like the other switches, a change needs a redeploy.
- Signals carry allowlisted values in headers, no body: a public listing slug (and a session only if the clicked link names one), or a community plus summer week and activity for a structured search with no matches. Free-text, nearby and other-filter searches are not counted. Server checks same origin, public listing, session ownership and scope, with a per-instance limit (one count per listing per half hour per visitor key, 20 signals per 10 minutes). The key is a salted daily hash held only in memory.
- Stored as daily totals only (`ListingReferralDaily`, `AreaDemandDaily`). Deleted after 90 days by the daily cleanup.
- Shown for the latest complete fixed block of four Monday–Sunday weeks. Blocks never overlap, so two published totals can't be subtracted to reveal one week. Under 10 reads "Under 10". A breakdown appears only if every part reaches 10. Area lists show only combinations of 10 or more, with no totals. A zero appears only for a listing or area collected on every day of the window (`InsightCollectionDay` records each day's scope, intersecting if it changes mid-day); otherwise "not enough data".
- Grants are reread on every request; pages are not cached.

## Switches (all off by default, server-side, redeploy to change)

| Variable | Meaning |
|---|---|
| `CAMPFIT_PROVIDER_SEASON` (+ `_ACCOUNTS`, `_LISTINGS`, `_COMMUNITIES`) | `staff`: only the listed account IDs see the season view. `on`: every approved director in scope. |
| `CAMPFIT_PROVIDER_INSIGHTS` (+ same) | Who sees the insights view. |
| `CAMPFIT_PROVIDER_INSIGHTS_COLLECT` (+ `_LISTINGS`, `_COMMUNITIES`) | Only `on` counts. A listings-only scope collects no area searches. |

## Rollout

1. Deploy with migrations `063_provider_season` and `066_provider_insights` (registered in `scripts/deploy-invitations.ts`, RLS on, no `anon`/`authenticated` access). Everything stays off.
2. `CAMPFIT_PROVIDER_SEASON=staff` with two pilot director account IDs. Have staff apply one batch end to end, including one exception and one rejected camp.
3. Turn on `CAMPFIT_PROVIDER_INSIGHTS_COLLECT=on` for the pilot listings. The first full block takes four to eight weeks to complete; until then the view says "not enough data".
4. `CAMPFIT_PROVIDER_INSIGHTS=staff` for the same accounts. Then widen by community.
5. Rollback: set any switch off. Reports, decisions, attestations and counts are kept; nothing public reverts.

## Known limits

- Session-specific referrals: no public link names a session yet, so clicks are per listing. `data-session` on a link enables it.
- Area demand comes from the directory search only (not the calendar).
- A day counts toward coverage if collection was on at a heartbeat that day (any write, plus the daily cleanup); a mid-day switch-off still counts that day.
- The in-memory limit is per server instance.
- Public pages pick up applied values on their normal refresh; nothing here forces revalidation.

## Tests

`tests/unit/provider-season.test.ts`, `tests/unit/insight-signals.test.ts`, `tests/integration/provider-season.test.ts`, `tests/integration/provider-insights.test.ts`, `tests/admin-browser/provider-season.spec.ts`.
