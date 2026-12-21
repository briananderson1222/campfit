# Registration dates and reminders

Packages C and D of the [summer 2027 plan](./campfit-planning-roadmap.md). Staff record the dated steps of a listing's season from the provider's own page: general and priority-group openings, closings, aid deadlines, and lottery entry and result dates. Families see them as one short list on the camp page, in Saved, in Compare and in the registration calendar file. Families can ask for an email a week before and a day before each date.

The existing daily seven-day opening email keeps running for everyone it reaches today. Nothing changes until a switch is turned on.

## Switches

Server-side environment variables. Redeploy after changing any of them. Both switches are off by default and work independently.

| Variable | Values | Effect |
|---|---|---|
| `CAMPFIT_REGISTRATION_EVENTS` | unset/`off`, `staff`, `on` | **Off:** no reads or writes, no admin panel, and the staff API answers 404. **Staff:** staff record dates and preview them, marked **Staff preview**. Accounts in `_ACCOUNTS` see them too. **On:** families in scope see them. |
| `CAMPFIT_REGISTRATION_REMINDERS` | unset/`off`, `staff`, `on` | **Off:** no reminder button and no new emails. **Staff:** only accounts in `_ACCOUNTS` can ask and receive. Staff do not receive emails unless they are listed. **On:** every account in scope that asks. |
| `…_LISTINGS`, `…_COMMUNITIES`, `…_ACCOUNTS` | comma separated | Scope and pilot accounts, the same as [registration prep](./registration-prep.md). Use account IDs, not email addresses. |
| `CAMPFIT_REGISTRATION_REMINDERS_TRANSPORT` | `log` | Dry run. Sends nothing and logs a count. The ledger records those reminders as `SKIPPED` (`dry-run`), so they will not be sent later. |

A reminder reaches an account only when **both** switches include it: the date must be one they see as a family (a staff preview does not count) and the reminder switch must name them. The rules are in `reminderAudience` (`lib/registration-events.ts`).

## Rollout

1. **Migration `061_registration_events.sql`** is applied by the release step (`scripts/deploy-invitations.ts`). That step stops unless all six new tables have row-level security and no `anon` or `authenticated` access. Locally, run `pnpm db:migrate`. If a switch is on before the migration, pages lose only the dates and the admin panel says the migration is missing.
2. **Staff only.** Set `CAMPFIT_REGISTRATION_EVENTS=staff`. On each pilot camp's admin page, open **Details → Registration dates** and record the dates. Check them on the camp page, in Saved and in Compare, including on a phone.
3. **Reminder dry run.** Set `CAMPFIT_REGISTRATION_REMINDERS=staff` with two staff test accounts in `_ACCOUNTS`, and either set `_TRANSPORT=log` or point `RESEND_FROM_EMAIL` at a private test mailbox. Read `registration` in the notify job's response.
4. **Pilot families.** Add their account IDs to both `_ACCOUNTS` variables. Limit the scope with `_LISTINGS` or `_COMMUNITIES`.
5. **One community**, then **everyone:** set `on` with a community scope, then clear the scope.

**Before switching a cohort's reminders on**, run `SELECT count(*) FROM "Notification" WHERE type='REGISTRATION_OPENS' AND status='SENT' AND "scheduledFor" > now() - interval '7 days'`. Openings the legacy email already covered are recorded as skipped (`legacy`) instead of being sent again.

**Rollback.** Set a switch to `off` and redeploy. Events, their history, family reminder requests and the delivery ledger are kept. The legacy email still skips anyone the new sender has already emailed about the same opening. A rollback cannot recall an email or change a calendar file someone has already downloaded.

## Recording a date

**Registration dates → New date** on the camp's admin page:

- **Kind:** opening, closing, aid deadline, lottery entry due or lottery results.
- **Group:** the provider's own words ("Members", "Austin residents"). Leave it blank for everyone.
- **Date**, **Time** and **Provider's time zone**. Leave the time blank when the page gives none, and the date stays date-only everywhere. A time that falls in a daylight-saving gap or repeat cannot be published. It can be saved as a draft with a note.
- **Applies to:** **All sessions**, or chosen current sessions. A date never moves to another session on its own. If every chosen session is archived, the date is hidden (**Recheck · no current session**).
- **Provider page you checked**, an optional **Registration link**, and the check box confirming you checked it today.

Changing kind, group, date, time, zone or sessions on a shown date starts a new **revision**. That cancels pending reminders and sends at most one labelled correction per revision to anyone who was already reminded. Link and review-date edits never resend.

**Mark unconfirmed** keeps the date visible as **Unconfirmed**, sends no reminder and cancels pending ones. **Confirm** brings it back. **Withdraw** hides it. Each card shows its state, any review note and its last five actions.

The listing's own opening and closing fields still show as general dates until a reviewed **general, all-sessions** date of the same kind is live. A priority-group or single-session date appears beside them. A passed opening says the date has arrived. Only the listing's registration status can say enrollment is open.

## Reminders

- The **Remind me** bell (camp page and Saved) asks for a week-before and a day-before email. It appears only on confirmed, reviewed dates of camps the family saved with email on, and only while both switches reach them.
- A general opening's week-before email also goes to families who saved the camp with email on, because the legacy job would otherwise send it. For accounts in the reminder cohort, the new sender takes over that opening from the legacy job ("one sender per opening").
- Timing: the job still runs once a day at 14:00 UTC. It sends week reminders from seven days to two days before, and day reminders the day before. Nothing is sent on or after the date, and an opening that has already passed is never backfilled.
- Every send is a ledger row keyed by account, event, revision, channel and lead time. One email per account per run covers all its due rows. The batch ID is the Resend idempotency key, and the batch payload is stored. Before sending, the job claims the batch with a row lock and lease, then rechecks consent, saved state, both switches, freshness and the exact batch membership. It retries at most four times, with the same key and payload. If a batch that may already have been accepted can no longer be sent as stored, its rows are cancelled (`uncertain`) rather than regrouped under a new key.

## Package H: applying a reviewed session date

`applyReviewedRegistrationDate(client, input)` in `lib/registration-events-repository.ts`:

- Pass a `pg` `PoolClient` with an open transaction. The function never begins, commits or rolls back. If it throws, roll back.
- `input`: `campId`, `sessionId` (a current session of that camp), `season`, `kind` (`OPENING` or `CLOSING`), `localDate`, optional `localTime` (`HH:MM`), `timeZone` (defaults to the camp's existing events, then Colorado's), `audience`, `sourceUrl`, optional `officialUrl`, `reviewedBy` and optional `reviewedOn`.
- Call it only after staff approve the change. It publishes immediately and logs `APPLY`. It owns one event per camp, season, kind, audience and session. It never edits a camp-wide event or another session's event. A camp-wide event of the same kind with a different date is flagged `conflict` for staff and returned in `conflicts`.
- Returns `{ eventId, revision, outcome, reason?, conflicts }`. `outcome` is `created`, `updated` (new revision), `unchanged` (a retry, so no correction is sent) or `queued` (the time is ambiguous or nonexistent: saved as a draft, or noted on the live event, with `reason`).
- It throws `EventInvalid` for bad input and `EventConflict` for an archived camp or session, or a session from another camp.

## Verify

```sh
pnpm exec vitest run --config vitest.unit.config.ts tests/unit/registration-events.test.ts
TEST_DATABASE_URL=postgresql://… pnpm exec vitest run tests/integration/registration-events.test.ts tests/integration/registration-alerts.test.ts
pnpm test:admin-browser tests/admin-browser/registration-events.spec.ts
```

The integration suite replays membership openings on Feb 1, 2 and 4, Austin resident and nonresident times, and a date-only lottery closing. It also covers overlapping runs, a timeout after acceptance, a time corrected on the same day, revoked consent, an unsaved camp, season rollover, out-of-cohort accounts under either switch, a disputed date, a withdrawn date inside a failed grouped email, legacy reconciliation and the package H helper.

Code: [rules](../lib/registration-events.ts), [storage](../lib/registration-events-repository.ts), [delivery](../lib/registration-reminders.ts), [email](../lib/notifications/registration-reminder-email.ts), [family UI](../components/registration-timeline.tsx), [staff UI](../app/admin/camps/[campId]/registration-events.tsx).
