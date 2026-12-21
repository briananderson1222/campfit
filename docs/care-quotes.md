# Care quotes: the cost of a full workday

Packages E–G of the [summer 2027 plan](./campfit-planning-roadmap.md#1--cost-of-a-full-workday). A family picks drop-off, pickup and weekdays once. Camp detail, comparison and Saved then show the same estimate for those hours, in this order: a pickup or drop-off gap, the known subtotal, then the itemized charges behind **What's included**. The badge is about cost only: **Price complete** / **Precio completo** when every charge is known, or **Price incomplete · known so far**. It shows a green tick only when the requested hours are covered too; beside a gap it stays neutral. Coverage is shown by the gap callout and the time bar.

Tuition still comes from `CampPricing`, and payment instructions still come from `Camp.paymentTerms`. Nothing here changes listing values, verification, the tuition filter, browse results or saved plans. Nothing reads or writes these tables while the switch is off.

| Code | What it does |
|---|---|
| [lib/care-quote.ts](../lib/care-quote.ts) | The pure quote, basket and shared types. No server imports, so client code and household planning (K) use it directly. |
| [lib/care-sheet.ts](../lib/care-sheet.ts) | Validates staff input and says whether a sheet is live. |
| [lib/care-quote-repository.ts](../lib/care-quote-repository.ts) | Rollout-gated reads, staff writes, and `applyReviewedCareFee` for H. |
| [components/care-quote.tsx](../components/care-quote.tsx) | Time bar, gap callout, summary, controls, and the detail, comparison and Saved blocks. Labels in English and Spanish. |
| [app/admin/camps/[campId]/care-quotes.tsx](../app/admin/camps/%5BcampId%5D/care-quotes.tsx) | Staff authoring under **Sessions → Care and fees**, with a live preview. |
| [062_care_quotes.sql](../prisma/migrations/062_care_quotes.sql) | `CareSheet`, `CareOption`, `FeeRule`, `CareRuleSession` and `CareSheetLog`, with row-level security and no `anon` or `authenticated` access. |

## The switch

| Variable | Values | Effect |
|---|---|---|
| `CAMPFIT_CARE_QUOTES` | unset or `off` (default), `staff`, `on` | **Off:** no reads, no writes, no admin panel, and the staff API answers 404. **Staff:** admins and moderators can author sheets and see a **Staff preview**. **On:** families see quotes within the scope below. |
| `CAMPFIT_CARE_QUOTES_LISTINGS` | camp IDs | Limits families to these listings, plus any communities listed in the next variable. |
| `CAMPFIT_CARE_QUOTES_COMMUNITIES` | community slugs | Limits families to these communities, plus any listings listed above. |
| `CAMPFIT_CARE_QUOTES_ACCOUNTS` | user IDs | In `staff` mode, these accounts also see quotes, within the scope. |

These follow the same rules as registration prep (`lib/rollout.ts`), and a change needs a redeploy. For an in-scope listing, the panel shows even without a reviewed sheet. In that case it gives tuition with **Check fees** and never a complete total.

**Rollout.** Apply migration 062. The release step (`scripts/deploy-invitations.ts`) does this and also checks row-level security and grants. Then go from `staff` to pilot accounts, to one community with `on`, to everyone. **Rollback:** set the switch to `off`. Sheets and their history are kept. To pull one listing at once, withdraw its sheet.

## Staff: writing a sheet

There is one sheet per listing and summer season. Copy only what the provider's own page states:

- **Runs on** and **Closed days.** These are the operating week and any closures inside session dates. A date range alone never shows that a camp runs on a holiday.
- **Care options.** Each one is early, late, or before + after (a bundle, entered as the whole extended day). Mark each as offered, not offered or unclear, with its times. You can add days of the week, dates with no care, specific sessions, and whether it is enrolled separately. Care never bridges a gap between the regular day and the option's start.
- **Fees.** Give each one a kind, a name and an amount in dollars. **Leave the amount blank when the page doesn't give it:** it then shows as unknown, never as free. Then set:
  - How it's charged: per attended day, per full week (never prorated), per session, once per camper per season, once per camper per year, or once per household.
  - Required or optional.
  - Who pays: everyone, members or residents. The family is asked only when the answer changes the price.
  - Sessions, plus optional dates and days.
  - For a deposit, whether it is **credited to tuition**.
  - A **shared billing key**, only when the provider bills listings together. It is never inferred from a website.
- Tick **I checked every amount and time** and **Publish**. A draft is never quoted. A published change to an option, fee, closure or scope starts a new revision. A sheet hides itself if the listing's website changes, until staff publish again.

## The calculation

The quote is `quoteSession` for one session, or `quoteBasket` for a whole selection.

1. **Tuition.** Use the existing `sessionEstimate`: the session's own rate first, then one unambiguous camp price. A member or discount rate is never assumed.
2. **Care.** Try every compatible combination: at most one early and one late option, or one bundle alone. Rank them by most requested time covered, then fully priced, then cheapest, then fewest options. Care is priced day by day, so a day the option is used that no fee covers leaves it unpriced, not free.
3. **Days.** Each requested day is covered, a gap, unknown (care availability unclear) or closed.
4. **Charges.** Each fee is charged in its own billable unit. A session-specific fee replaces a camp-wide one only when they are the same charge: same care option (or role and name), unit, eligibility and billing key. Otherwise both apply.
5. **Totals.** The known total excludes credited deposits and anything unknown. Deposits are owed at signup. The status is **complete**, **partial** (a known subtotal plus listed reasons) or **none** (no tuition).
6. **Baskets.** Items are ordered by start date. A once-per-season or household fee is charged on the earliest item that owes it. Recompute after every edit; never add up separate quotes. `basketSavings` and `withinBudget` answer only for complete baskets.

The family's hours are kept in their browser under `campfit:care-request:v1` and never sent to CampFit. They sync across tabs and pages.

### For other packages

- **Household planning (K).** Use `quoteBasket` with a `child` ordinal per item, and `request.dates` for specific dates. Use `rulesForSession(listing, session)` to pick the sheet. Annual fees are charged per camper; household fees once.
- **Provider season updates (H).** `applyReviewedCareFee(client, { campId, scheduleId, care: 'early'|'late', cents, unit: 'day'|'week', by, sourceUrl? })` takes a `pg` `PoolClient` with `BEGIN` already issued, and never commits or rolls back. The caller has already recorded the staff decision. The helper:
  - checks the session ID belongs to the camp and is not archived;
  - finds or creates the session's care option, from its listed early drop-off or late pickup;
  - writes a session-scoped care fee;
  - bumps the revision of a published sheet, or starts a draft when the season has none, because one fee never makes a complete quote;
  - sets a recheck reason when the fee differs from a camp-wide fee;
  - changes nothing when called again with the same amount.

  It throws `CareQuoteConflict` or `CareQuoteInvalid`, and the caller rolls back.
- **Optimizer.** `careWeek(…, { totals: basketTotals(care, request) })` compares final basket totals for savings and budget claims. It claims nothing unless both baskets are complete. Without `totals`, behaviour is unchanged.

## Baseline

`scripts/pilot-baseline.ts --fixture … --care-rules tests/fixtures/pilot-baseline/care-rules.json` replays reviewed sheets. The database run reads published sheets read-only. An option counts toward `completeQuote` when the shared quote, restricted to the scenario's dates, covers every requested minute with every charge known.

## Verify

```sh
pnpm exec vitest run --config vitest.unit.config.ts tests/unit/care-quote.test.ts tests/unit/care-sheet.test.ts tests/unit/care-plan-totals.test.ts tests/unit/pilot-baseline-care.test.ts
TEST_DATABASE_URL=postgresql://… pnpm exec vitest run tests/integration/care-quotes.test.ts
TEST_DATABASE_URL=…/campfit_audit_test pnpm exec playwright test --config=playwright.audit.config.ts tests/admin-browser/care-quotes.spec.ts
```

The unit tests cover the plan's fixtures:

- two weeks at $1,018 + $939 = $1,957, with a second camper owing their own annual fee;
- $700 for 8–5 with a 30-minute gap at 5:30;
- $830 for a full week, with a short week asking for confirmation;
- $500 known plus a $100 deposit, never $600;
- the $660 bundle instead of $685, and a 15-minute gap between a 3:30 end and 3:45 aftercare;
- care priced on only some of the days it is used.

## Known limits

- Fees and care are reviewed by hand. There is no extraction yet.
- Seasons are summers, named for the start year of the session.
- The tuition filter and browse cards still use tuition only. There is no total-cost filter yet.
- Comparison quotes each camp's next session. A family can pick another one.
- Spanish covers the care quote's own labels. Staff-entered fee names stay as written.
