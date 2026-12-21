# Referral rewards and growth counts

## Referral rewards

Free accounts get **5 saves**, plus **5 for each distinct qualified referral connection**, for both families, up to **25** in all (`lib/save-limits.ts`, `lib/tier.ts`).

- A connection is a `ParentReferral` row the account is part of, as inviter or as the invited parent, counted by distinct other account. An invited parent's own incoming reward counts toward the same 25.
- It qualifies when the invited parent has a verified email and has saved a published camp (`qualifyReferral`). Removing that camp later never takes the reward back.
- Limits are computed from the rows on every check, so rewards earned before this change count with no backfill.
- Guards (`recordReferral`): only an account created within 24 hours of a signed visit to the invite link; one referral per new account (primary key) and per signed visit (unique nonce), so a replayed proof adds nothing; no self-referral by account ID or by the same mailbox (case, `+tags` and Gmail dots ignored).
- `savePlan()` keeps its shape `{ isPremium, freeSaveLimit }`. Premium uses `premiumSql()` (subscription, complimentary or season pass). A successful save that qualifies returns `{ rewarded: true, freeSaveLimit }`.
- UI: `InviteRewards` (`components/invite-rewards.tsx`, `id="invite"`) shows the progress bar, the next reward and the invite button. Copy is in English and Spanish (`components/invite-copy.ts`).

Caveats: deleting either account deletes the referral and its reward for both. Mailbox matching cannot catch two unrelated addresses owned by one person; the 25 cap and the verified-email-plus-save requirement bound that.

## Growth counts

Two kinds of figures, shown apart on **Admin → Insights → Growth** (admins only):

| Kind | Source | What it means |
| --- | --- | --- |
| Verified | `ParentInvite`, `ParentReferral`, billing tables (`billingMetrics()`) | Distinct accounts or subscriptions. A browser cannot add to them. |
| Browser | `GrowthActivity` daily totals (`lib/growth-events.ts`) | Attempts, not people. Never a conversion. |

Browser steps: `growth(event)` from `@/components/growth` sends one allowlisted event name in a header to `/api/growth`, with no body, cookies (except the private preview's gate cookie), referrer or page address, so private pages can count a step without exposing their URL. Nothing goes to a third party. It sends nothing for Do Not Track, Global Privacy Control, automation or a declined analytics choice (`cf:analytics:v2`), and the server refuses DNT and GPC too. The server counts a repeat of the same step from the same browser once per 30 minutes (an in-memory, per-day hashed key, never stored), and at most 20 steps per ten minutes.

Search feedback: after settled search or filter results (including none), `ResultsFeedback` (`components/results-feedback.tsx`) asks "Did you find what you needed?" with thumbs up or down, in English and Spanish. It appears only after the search stops changing for 1.2 seconds, once per tab session, and records only `feedback_yes` or `feedback_no`. `sendGrowth()` confirms the server answered before showing thanks; a browser that declined analytics sees only a link to send a private note (`/contact?topic=feedback`). Admin → Insights → Growth shows the two 30-day totals.

Retention: 90 days, in the daily cleanup (`prunePrivateData` → `pruneGrowth`).

Windows: the Growth section reads the last 30 days for browser steps and windowed outcomes, matching `billingMetrics()`; "all time" and "now" are marked. Referred signups by window start with migration 068 (`ParentReferral."createdAt"`); older referrals count in all-time totals only.

## Registration preview

Every signed-in family has Premium free from **Jan 1 through Feb 28 2027**, Denver time (`lib/registration-preview.ts`: `PREVIEW_START` inclusive, `PREVIEW_END` exclusive, `previewPhase()`). **Admin → Insights → Registration preview** (admins only, `app/admin/registration-preview.tsx`, `lib/admin/preview-metrics.ts`) shows whether families use Premium during it. Premium use covers just the preview window. Reach starts December 20, 2026. Both are separate from paid conversions.

Use **Create a local campaign link** in that section. Choose a directory and channel, then copy the URL. A school newsletter can link to [Austin](https://camp.fit/c/austin?utm_campaign=registration_2027&utm_source=pta&utm_medium=email). In GA4, filter Traffic acquisition by session campaign `registration_2027` and break it down by session source. Only consenting public pages send Google events. Keep personal information, school names and invite codes out of tags.

The three totals in Insights open the admin-only Users directory. Date totals use confirmed Auth accounts by creation time in Denver. The campaign total overlaps those groups. A family has to allow analytics and create and confirm an account in the same browser within 24 hours of its first tagged visit or preview click. This misses cross-device signups and cannot establish causation. Compare channels by signups alongside meaningful use, such as saves beyond the free limit. Avoid drawing conclusions from small differences.

GA4 sends the configured directory slug as `area` and its state as `directory_state`. Register these as event-scoped custom dimensions if needed. Both refer to the directory visited, independent of a visitor’s home or a camp’s venue. Migration 070 stores one allowlisted source and optional directory per account in `RegistrationSignup`. Only site admins can see that association. It expires after 90 days or when the account is deleted. Google receives no signup identities. The browser discards the marker on use, sign-out, opt-out or expiry.

| Figure | Kind | Source |
| --- | --- | --- |
| Preview notice views · details opens | Browser | `preview_seen`, `preview_open` |
| Accounts saving past their free limit (of accounts saving) | Records | `SavedCamp`: distinct accounts not on paid or complimentary Premium now with a save of a public camp made in the window and ranked past their free limit |
| Saves past the free limit | Records | Same saves, counted |
| Planner suggestions added · conflicts opened | Browser | `planner_suggestion_used`, `planner_conflict_opened` |
| Watch full sessions succeeded | Browser | `bulk_watch_success` |
| Saves blocked at the limit | Browser | `limit_reached`; should be about 0 while the preview runs |

Counting rules:

- Records figures rank each account's saves of public camps by time (as the save limit counts them). A save ranked past the account's free limit (5, plus 5 per qualified referral, up to 25) and made in the window is one only Premium allowed. The limit uses today's referrals, which only grow, so these can undercount, never overcount.
- Paid means `User.tier = 'PREMIUM'` or a paid, unexpired season pass, read directly rather than through `premiumSql()`, so the preview's free Premium never counts as paid. Paid members are left out of the records figures; members who joined after the window are left out too.
- Removed saves, unpublished camps and deleted accounts drop out: records figures are lower bounds from what still exists. No snapshot is stored, so nothing new is kept about any family.
- Browser figures sum `GrowthActivity` for the Denver days starting December 20 for reach and January 1 for use (`growthTotalsBetween()`). They count attempts, not families, include paid members, and miss browsers with Do Not Track, Global Privacy Control or declined analytics. They are kept 90 days: from about March 20, 2027 the first days of promotion fall off, and the section says so. Read the final totals before then.
- The anonymous browser totals stay separate from the optional signup association.

## Migration 068

`prisma/migrations/068_growth_activity.sql`: creates `"GrowthActivity"` (RLS on, no client access) and adds `"ParentReferral"."createdAt"` (nullable, default `now()`). The code works before it is applied: counts are skipped and windowed signups show "—". Add `068_growth_activity` to the release list in `scripts/deploy-invitations.ts` and `GrowthActivity` to its protected tables.

## Admin work and coverage

Work alerts show failures awaiting staff, items waiting over seven days and pending changes in the current community scope. The counts overlap. Each link opens the highest priority matching action without prefetching a review. Scheduled retries stay in Being handled. A complete, unchanged read of the current source is required before extending a routine check to 21 or 28 days. Review holds and the daily budget still apply.

Insights follows correction reports opened in the last 30 days through review or dismissal. The coverage count uses distinct camps with reviewed reports and checks whether they are public with current or upcoming summer dates today. This does not establish which edit made a listing complete. Site-wide search actions stay admin-only. No new visitor identifiers are collected.
