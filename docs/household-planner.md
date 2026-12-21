# Household planner

Packages I–K of the [summer 2027 plan](./campfit-planning-roadmap.md): the school days off each camper needs covered, which saved sessions each camper attends, and one weekly grid that shows gaps, conflicts and the combined cost. It lives at **/dashboard/household**, reached from one link on Saved (**Plan for 2+ campers**). The one-camper **Summer plan** on Saved is unchanged.

Nothing reads or writes household data while the switch is off.

## What a parent sees

| Width | View |
|---|---|
| Desktop | A week strip (`1✕ 2✓` per week), then that week as a table: one row per camper, Monday to Friday, and a **Pickups** row when two pickups clash. Clicking a day opens it below. |
| Phone | One day at a time with every camper, stepped with **Previous day** and **Next day**. |

Each day says its status in words and a symbol, with an edge or hatching as well, so nothing depends on color:

| Symbol | Status | Meaning |
|---|---|---|
| ✓ | Covered | Registered sessions (or reviewed care enrolled with them) cover the whole window. |
| ◐ | Planned | Covered only once planned sessions or separately enrolled care are counted. |
| ◑ | Part covered | Some of the window is open. The open times are shown. |
| ✕ | Gap | Nothing covers this day. Waitlisted and backup sessions never count. |
| ? | Check | Something could cover it but is unresolved: a moved session, unknown eligibility (no age or grade, or a session that lists others), hours not listed, or an early dismissal with no published time. |
| ⌂ | Outside care | The parent marked family care or travel. |

The page also shows **Needs a look** (moved, withdrawn and ineligible sessions, a new district calendar revision with its changed days, missing dates, partial district lists) and four totals: gap days, checks, conflicts and the planned cost.

**Temporary first.** The plan stays in the tab until the parent presses **Keep in my account** under a short disclosure. Then it is saved for this summer only and deleted after September 30. **Delete household plan** removes every camper, day and assignment. Saved camps and selections stay.

## Rules (lib/household-plan.ts)

- **Required care (I).** Summer weekdays from the district's published summer dates, or dates the parent enters, within the camper's weekday mask and hours. Closures and teacher workdays need the whole window; an early dismissal needs only dismissal to pickup. The parent's overrides win: needs care (optionally other hours), no care, family care, travel. A new calendar revision keeps overrides and lists the changed days until the parent switches.
- **Siblings (J).** Campers are ordinals 1–4 with optional age or fall grade, hours, weekdays and a calendar. No names, birth dates, schools or addresses. An assignment points at the parent's own `SavedSession` (the parent selection) with a status: planned, registered, waitlisted or backup. Two campers can share one session. Removing a camper leaves the other camper's assignments. Unsaving a camp removes its assignments.
- **Coverage (K).** A session counts only on its own dates, with its listed hours, when it has not moved since the parent last confirmed it and the camper is known to be eligible (session ages or grades first, then the camp's). Reviewed care from the camp's care sheet extends coverage. Care with separate enrollment counts as planned only. A reviewed closure covers nothing. Overlaps within a camper and pickups within 15 minutes at different camps across campers are flagged. The parent can mark a day as having two adults for pickups.
- **Cost.** One shared quote (`quoteBasket` in `lib/care-quote.ts`) per camper, with charges already counted passed across campers. A household fee is charged once, a per-camper season fee once per camper, and two campers in one session pay tuition twice. Registered and planned totals are separate. Backups and waitlists cost nothing. Without a reviewed care sheet (or with `CAMPFIT_CARE_QUOTES` off) the total is tuition only and marked not final (`+`).

## Premium

Two additions for Premium accounts (`getUserTier` = `PREMIUM`, read on the server; a failed read counts as Free). Everything above stays Free, and both only exist where the planner itself is switched on for the account.

| Benefit | What the parent sees | Built on |
|---|---|---|
| **Fill the gaps** | Under the totals: each camper's open week (`[1] Jun 16–20 · ✕ 5 open days`) with up to three of the parent's own saved sessions that would fill it, best first, and one **Plan for Camper N** button each. Then every overlap and unresolved pickup across campers, each with **Show day**. | `householdFixes` in `lib/household-premium.ts`, pure, from `householdView`. |
| **Watch full sessions** | Each alternative shows its observed status (Open, Full, Waitlist…, or *Not tracked*). **Watch N full sessions** starts reopen alerts on all of them in one click; each row also has **Watch**. Running alerts link to `/alerts`. | `POST /api/household/watches` → existing `setWatch`. |

**Ranking.** More open days filled, then hours known to cover every open stretch (unlisted hours rank lower and say so), then no overlap with what the camper attends, then availability (open › coming soon › not tracked › waitlist › full; closed is never offered), then known eligibility. Ineligible sessions, sessions the camper already attends and half days that leave part of the window open are left out. Waitlisted and backup sessions stay in, labelled. Nothing outside the parent's saved camps is suggested.

**Availability is never invented.** Statuses come from `sessionAvailabilityFor`, so the page sees exactly what camp pages show this viewer: display switch and scope, test sources for staff only, expiry shown as *Check provider*. With `CAMPFIT_AVAILABILITY` off nothing is read and every row says *Not tracked*.

**Alerts.** The route answers 404 unless `CAMPFIT_AVAILABILITY` and `CAMPFIT_AVAILABILITY_ALERTS` are on and the account is in the household rollout, 401 signed out, 403 for Free (`{ premium: '/premium' }`). It accepts 1–40 distinct session IDs, skips any that are not on the account's saved camps (`not-saved`) and passes each through `setWatch`, which still requires a live sub-daily feed, alerts and display in scope and a session not yet started (`unavailable` otherwise). It only creates watches: whether an email is sent stays with the alert job, its consent and caps, and `CAMPFIT_AVAILABILITY_ALERTS_SEND` (shadow by default). The single-session **Tell me if it reopens** on camp pages stays Free.

**Free.** When the plan has a gap or conflict, one dashed line says what Premium adds and links to **See Premium** (`/premium`); `/alerts` shows a similar line to Free parents in the planner rollout. Opening either counts `planner_premium` or `availability_premium` (`components/growth.tsx`).

## The switch

| Variable | Values | Effect |
|---|---|---|
| `CAMPFIT_HOUSEHOLD_PLANNER` | unset or `off` (default), `staff`, `on` | Off: the page and API answer 404, the Saved link is hidden, nothing is read. Staff: admins, moderators and the accounts below. On: every signed-in parent. |
| `CAMPFIT_HOUSEHOLD_PLANNER_ACCOUNTS` | user IDs | Pilot parents in `staff` mode. |
| `CAMPFIT_HOUSEHOLD_PLANNER_COMMUNITIES` | community slugs | Limits which district calendars non-staff parents can choose. Dates entered by hand work everywhere. |

## Rollout

1. **Migration `064_household_planner.sql`** runs in the release step (`scripts/deploy-invitations.ts`), which also checks the new columns, both triggers, row-level security on all five tables and no `anon`/`authenticated` access. It adds tables and two triggers only:
   - `keep_assigned_selection` stops a direct `SavedSession` delete while a camper is assigned (the one-camper **Remove from plan**, or a replay of an old request, now gets a 409 with a message). Unsaving the camp or deleting the session still removes the selection and its assignments.
   - `household_assignment_owner` refuses an assignment whose saved camp belongs to another account.
2. **Import the Denver calendar as a draft** (below), check it, then publish.
3. `CAMPFIT_HOUSEHOLD_PLANNER=staff` with `CAMPFIT_HOUSEHOLD_PLANNER_ACCOUNTS` for pilot parents and `CAMPFIT_HOUSEHOLD_PLANNER_COMMUNITIES=denver`. Check desktop and phone.
4. `on` for one community, then clear the scope.

**Rollback.** Switch to `off` and redeploy. Plans, calendars and the triggers stay, so the one-camper plan still cannot clear an assigned session. A downloaded calendar cannot be recalled.

## District calendars

Staff import a reviewed JSON file. Write only what the district's own calendar states; leave out a time or zone it does not give; keep `"partial": true` unless every closure for the year is listed. The page tells parents when a list is partial and lets them add days.

```sh
pnpm tsx scripts/import-school-calendar.ts data/school-calendars/denver-dps-2026-27.json     # check only
pnpm tsx scripts/import-school-calendar.ts <file> --write --reviewed-by "<reviewer>"         # draft
pnpm tsx scripts/import-school-calendar.ts --publish-draft <calendar id>                     # publish
```

Publishing withdraws the previous revision. Parents on it keep their days and see **Use update** with the changed dates.

`data/school-calendars/denver-dps-2026-27.json` is checked against dpsk12.org's published 2026-27 and 2027-28 calendars (December 20, 2026): summer care June 7–August 20, 2027 (last day June 4, an early release with no published time; classes resume August 23); teacher workdays January 4, February 26 and April 30, 2027. Other closures are not entered yet, so it is partial. It has not been imported or published. `data/school-calendars/austin-isd-2026-27.json` (Austin ISD standard calendar, Central time) has summer care May 28–August 11, 2027 (last day May 27, first day August 12) and spring break March 15–19 as closures, from the district's 2026–27 and 2027–28 PDFs. It is also partial and unpublished. Albuquerque Public Schools, New Mexico (not Aurora, Colorado) has two files, each a separate district slug so both can be published and each name says who it covers: entering grades 1–12 (summer care May 28–August 5, 2027, plus the 2026–27 closures marked "schools closed" on aps.edu) and entering kindergarten (May 28–August 9, summer only). Virtual conference days are school days and are not listed; early-release times are not published, so both files are partial and unpublished. If a district has not yet published its next first day, import only the confirmed days with `summerStart` and `summerEnd` set to `null`: the planner then assumes no summer, and parents enter their own dates. Unit tests check every file's boundaries. Every other test uses synthetic districts (`tests/fixtures/household`).

## Privacy and data requests

The disclosure is in the [privacy policy](../app/privacy/page.tsx) under *Information we collect*. Household data is visible only to its account: never joined to Plan together (`lib/family-plans.ts`), invitations, public counts, analytics events or email. The calendar file (`/api/household/calendar`) includes each planned or registered session once, and camper numbers only with `?campers=1`. It never includes ages, grades, districts or notes.

- **Access request:** `exportHouseholdData(userId)` in `lib/household-repository.ts` returns every stored season for the account.
- **Deletion request:** `DELETE FROM "PlannerHousehold" WHERE owner = '<user id>'` (cascades to campers, days and assignments). Deleting the account cascades too.
- **Expiry:** plans past `expiresOn` (September 30 of their summer) are deleted by the daily private-data cleanup (`prunePrivateData` in the notify cron), whether or not the switch is on, and also on any planner read. Before migration 064 the cleanup skips them.

## Tests

- `tests/unit/household-plan.test.ts`: required care, revisions, coverage safety, cost through the shared quote, time zones, validation and the reviewed Denver file.
- `tests/unit/household-planner.test.tsx`: the temporary planner in jsdom, Keep, and Spanish.
- `tests/integration/household-planner.test.ts`: the migration, owner and season checks, Plan together isolation, the legacy guard, sibling-safe deletion, archived and moved sessions, expiry, calendar revisions and the routes.
- `tests/unit/household-premium.test.ts`, `tests/unit/household-premium-planner.test.tsx`, `tests/unit/household-watches-route.test.ts`: ranking, Free and Premium panels, and every route gate.
- `tests/admin-browser/household-planner.spec.ts`: desktop, phone width, keyboard, Spanish, Keep, export, the legacy guard and deletion. `HOUSEHOLD_SCREENSHOTS=<dir>` saves screenshots.
