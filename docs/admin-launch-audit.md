# CampFit staff and family workflow audit

December 2026 · Local Chromium and PostgreSQL 16 · Synthetic Denver and Boulder listings

The browser suite drives the Next.js app with a site admin, a Denver moderator and a parent. A local stand-in answers Supabase Auth requests. The app handles cookies, role checks, data entry, database writes and calendar downloads. The mail tests exercise the cron handler and email template with a simulated Resend client. No hosted records or inboxes are needed.

## What the walkthrough covers

| Area | Actions and expected outcome |
| --- | --- |
| Admin navigation | Load 21 routes or tabs at 1280 and 375 pixels. Check headings, layout overflow and page exceptions. Open the phone menu as a moderator. A signed-in parent who visits the admin area returns to the dashboard. |
| Survey review | Change a proposed waitlist status to closed. Fail the first save, retry, reload and apply two fields. Check the actual camp, human evidence and locked fields. Keep a third field, resolve and revisit the closed proposal. |
| Batch approval | Accept two city changes on separate proposals. Check the remaining description stays pending across reload, finish it in Survey and check that each field was written once. |
| Concurrent review | Open the same proposal in two sessions. Reject stale apply, reject and autosave requests. Reload and add a second decision. Check both authors in the journal. |
| Provider directory | Check both header actions and the table at 320 and 375 pixels. Filter by community, pending status, crawl history and domain. Follow a pending count to the matching camp queue, switch archive views and open the creation form. |
| Provider review | Reject empty and unknown selections. Edit an address, leave city out, apply once and check the provider and change log. Reopening shows a closed proposal. |
| Moderation | Record an internal report note. Retain a flag draft after a failed request. Resolve, reopen and dismiss a flag. Check community scope and grant and revoke a moderator assignment. |
| Camp, provider and people | Create a provider and a camp, add a person and accreditation, cancel an archive, archive and restore, edit a biography and remove a role. Check the archived camp disappears from browse and calendar export. |
| Record tools and trust | Edit and attest the current city. Open related camps, cancel a restore and confirm a flag. Retry a failed legacy attestation update, mark stale, recheck, invalidate and confirm reactivation. |
| Crawl administration | Change priority, batch size and schedule status, reload, restore the toggle and open a failed run. Decline and revisit source terms, check the discovery gate and onboard a candidate. |
| Family dashboard | Save a closed listing, refresh, export its active session both ways, change registration email preferences, reload and remove the save. Check the closed listing directs visitors to the provider without offering registration. |
| Public navigation | Search by camp name, reset a zero-result search, compare in two communities, reload and remove a selection. Check ten mobile routes, canonical links for community pages, visible images, crawler resources and app icons. |
| Email processing | Run overlapping and repeated jobs. Exercise a changed opening date, failed delivery, an interrupted job, opt-outs and archived camps and providers. |

The screen inventory is a rendering check. The action rows describe the workflows actually exercised. Opening a page alone does not verify every action on it.

## Review workflow for moderators

1. Open a proposal from the queue and compare the current and proposed values with the supplied evidence. Open the source snapshot when needed.
2. Keep the current value, use the proposal or correct a supported scalar field before accepting it. Structured values stay read-only in Survey. Use the record editor for changes to those values.
3. Wait for the saved-decision count. A retry keeps local decisions after a failed save. A conflict requires reloading the other reviewer's decisions and re-entering any unsaved work.
4. Use **Apply & Keep Reviewing** to write selected changes and leave the proposal open. Applied fields lock. **Apply & Resolve** closes a completed review. Rejecting remaining changes preserves earlier writes. Notes are submitted with the action.
5. A correction is attributed to the reviewer. It does not inherit a crawler citation or automatic verification. Check the effective value in the camp editor before attesting it. Trust Ops manages legacy attestations separately from current Surface verification.

CampFit uses Survey 8.4.0 with six fields per page and one set of submission controls owned by CampFit. The server owns the session and applies validated decisions. Survey currently replaces field controls on re-render, so CampFit also restores their disabled state after paging and filtering. A per-item locked state in Survey would remove that DOM dependency. Evaluate verification changes separately before adopting Survey 9.

## Running the checks

**Both database suites drop and recreate the public schema.** Create two empty, disposable databases on loopback. The browser harness requires the exact database name below, explicit credentials and port, and free ports 3198 and 54349. Substitute local test credentials in these examples.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/campfit_audit_test?sslmode=disable' npm run test:admin-browser
TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/campfit_test?sslmode=disable' npm test
npm run lint
npm run verify:survey-session
npm run verify:survey-apply
npm run verify:survey
npm run verify:survey-value-descriptor
npm run verify:survey-review-items
```

The separate manual command `verify:survey-browser` can change real pending proposals. CI uses the isolated browser harness for this walkthrough.

## Decisions and remaining launch checks

- Registration alerts use one delivery key per account, camp and opening date within the existing seven-day window. Changing the date permits another alert. A failed attempt can retry, and a pending attempt can be reclaimed after 30 minutes. A provider acceptance followed by a database outage still relies on Resend's idempotency window. Verify the sending domain, reply address and delivery to a controlled inbox before promoting alerts.
- The dashboard exposes email preferences. Push and SMS delivery are inactive. The privacy page remains a draft. Confirm the policy, contact mailbox and data practices before publishing a final version.
- Hosted Google sign-in, recovery emails, Stripe checkout and billing changes require separate service checks. This run did not launch an external discovery crawl, retry a live failed crawl or change production schedules. Check those operations with an approved source and a controlled account.
- Review the [public launch criteria](launch-readiness-bar.md) against current listings. In particular, sample live provider links, verify camp descriptions and trust labels, and set the verified-coverage target. Fixture results cannot establish live data quality.
