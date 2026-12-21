# CampFit implementation plan for summer 2027

December 20, 2026 · Proposed delivery plan · Product, engineering and operations

**First release decision.** Start with registration preparation while families still have time to act in January. Keep the existing opening emails running. Then put the price of a full workday on camp details, comparison and Saved. Use those two releases to recruit families and providers for the remaining work.

The goal is for a parent to answer four questions in one visit. Which days are covered for each child? How much will those days cost? What must I do before enrollment opens? What is my backup if a session fills? Directors should be able to correct the answers once across their listings and see whether families act on them.

## Delivery sequence

The numbers refer to the opportunity ranking. Letters identify independently testable work packages in the proposed build order. Each package includes tests and can be split into smaller reviews.

| Release | Packages | What becomes usable | Days of engineering | Cumulative weeks |
|---|---|---|---:|---:|
| January preparation · #2 | A–B | Reviewed signup instructions on selected listings, with the current reminder path intact | 4–6 | 1–2 |
| Registration windows · #2 | C–D | Eligible opening and closing dates, private reminders and calendar export | 8–12 | 3–5 |
| Cost of care · #1 | E–G | An itemized estimate for selected hours, reused across the site | 11–17 | 6–9 |
| Provider updates · #5 | H | A director can correct multiple listings in one review | 4–6 | 7–11 |
| Household planning · #3 | I–K | District days off, sibling assignments, care gaps and household cost | 13–19 | 10–15 |
| Reopened sessions · #4 | L–M | A monitored source, then opt-in alerts after accuracy checks | 9–14 | 13–19 |
| Provider insights · #5 | N–O | Privacy-protected interest and referral counts, plus a season review | 7–11 | 14–22 |
| Release review | P | Measured decision to expand, revise or stop each pilot | 2–4 | 15–23 |

**Capacity assumption.** 58–89 engineer-days at four focused days per week for one experienced full-stack engineer, with part-time help for data review, provider recruitment and family research. Budget roughly 6–10 hours a week for that help initially and track actuals. Weeks are rounded up and run from kickoff. Vendor approval, low traffic, holidays and waiting for actual openings can extend elapsed time. These ranges cover a limited pilot, not national data collection or paid subscriptions.

**Start external dependencies immediately.** In week one, ask prospective pilot operators for a sample public session export, stable session IDs, status definitions, permitted refresh rate and permission to redisplay observations. Recruit ten directors and 30 planning households as targets. Prepare one Denver-area district calendar and one Austin-area calendar for testing. If a reliable availability source is delayed, advance N–O while L–M remain in test mode.

**Hard dependencies.** A establishes the test data and rollout controls. B can ship without C. C precedes D. E precedes F and G. H uses the reviewed fields from C and E. I and J can start independently after A. K needs F, I and J. L can start with a sample feed after A. M needs D’s delivery safeguards and L’s evidence. N needs the privacy design and existing access checks. O needs H and N.

### What I would put in the first sprint

| When | Engineering deliverable | Parallel operations work |
|---|---|---|
| Focus days 1–2 | Build replay fixtures, baseline queries and the first read-only pilot switch. Confirm which opening emails have already gone out. | Recheck the four priority sources in B. Record exact scope, prerequisite links and missing times. |
| Focus days 3–4 | Finish A. Add preparation instructions to one camp page, then Saved. Keep the normal reminder job untouched. | Preview what a returning family and a first-time family would see. Check published instructions on a phone. |
| Focus days 5–6 | Finish B, test expired instructions and safe links, then enable only reviewed listings. | Review remaining January sources in opening-date order. Route urgent corrections through the current staff workflow even if B is still in development. |
| Focus days 7–8 | Begin C with one general opening and two membership windows. Compare them with existing date fields in a dry run. | Collect two provider schedules with fee exceptions and one sample of availability data. |

**If capacity is limited to 90 days**, prioritize A–G and H. At four focused days per week, that leaves roughly 10–24 engineering days for I–K, pilot support and learning. Keep the availability partnership moving and defer a public promise of reopened-spot alerts.

## A · Baseline and release controls · 2–3 days

- Freeze a small set of synthetic test cases using the public examples below. Keep live exports, review evidence and participant records outside the public repository. Record source, check date and unresolved questions in the private review workflow.
- Recompute the baseline for the pilot cohort. The December 19 public directory had 1,069 summer day-camp session rows for 2027. Of those, 851 showed a standard time range, 761 showed both a time range and a dollar signal, and 31 had a late pickup field. A dollar signal can be a headline price. Track the percentage with a complete quote separately.
- Use server-side switches for new registration displays, new email sends, care quotes, household plans, availability checks, provider edits and provider metrics. Scope rollout to selected listings, sources or accounts. Default writes and sends to off. Use a private test mailbox or fake mail transport in dry runs.
- Agree on the core measure. For 20 fixed family scenarios, count scenarios with at least three eligible options across two providers that cover the requested days and hours with known required charges. Report both **schedule fit** and the smaller subset with recent evidence of enrollment availability. Retain failed cases and classify the missing fact.

**Engineering baseline.** Local code is at `a06b17c`. The inspected `origin/main` at `d41d113` adds website checks, browser crawls and second-read confirmation for camp registration. Allocate migration numbers against the implementation branch at build time. Use the existing PostgreSQL migration and repository patterns. Add tables and nullable fields first, keep existing reads working, compare old and new results, then roll out. Apply foreign keys, tenant checks, indexes and the existing row-level security and grant restrictions to new private data.

**Evidence contract.** New published fees, hours, dates and restrictions carry a source reference, scoped listing and season, applicable sessions, observation time, decision and revision. Use existing staff review, claim locking, evidence and change history. A provider submission remains pending until reviewed. A conflict or changed source marks affected facts for recheck. Never elevate the existing verification badge on the strength of an added field alone. Keep active revisions separate from proposed changes.

**Session identity.** Reuse the [session matcher](../lib/admin/session-identity.ts) and [verification requirements](./decisions/verified-session-claim-set.md). When a session is archived, exclude it from new quotes, alerts and coverage. Preserve a private warning on existing plans. Never transfer a watch, fee, registration window or child assignment to a replacement based on title alone. A conflicting session-specific observation should trigger review of any inherited camp-level claim.

## #2 · Registration deadlines, early access and preparation

**Family experience.** On the camp page, a parent sees the general opening, earlier groups, prerequisites and the provider link together. In Saved, a date-ordered list shows the next action and which children’s plans it affects. Before household planning ships, use the saved camp and session names. Default to the public window. Let the parent choose any applicable priority group without uploading proof.

### B · Ship a checklist before the new scheduler · 2–3 days

1. Add a small staff-reviewed preparation block to camp detail and the registration section of Saved. For the pilot, accept a season, short instruction, official link and review date through staff entry. Support a local check mark for “done” that clears when the instruction changes. Do not collect forms.
2. Queue rechecks for the 23 website hosts behind the 51 January openings seen on December 19. Begin with the four sources below, covering 22 listings. Keep unavailable times unspecified. Use the existing reminder and provider link until D is safe.
3. If release timing misses an opening, display the next still-relevant action. Skip expired reminders and never backfill email for an event already passed.

| Previously published opening | Pilot action | Acceptance example |
|---|---|---|
| Jan 1 · [Neighborhood Art Studio](https://neighborhoodartstudio.com/summer-camps) | Distinguish catalog preview from registration | A visible schedule alone cannot show “Open” |
| Jan 4 · [CU Science Discovery](https://www.colorado.edu/sciencediscovery/summer-hub) | Include aid instructions and check the time independently | An unknown time exports as a date only |
| Jan 4 · [Bird Conservancy](https://www.birdconservancy.org/what-we-do/education/bird-camps/) | Show the day-camp cutoff two weeks before each start, where confirmed | Two different starting weeks have different closing dates |
| Jan 6 · [Colorado Mountain Club](https://www.cmc.org/youth/adventure-camps/summer-adventure-camps-and-courses) | Link the required youth form and waiver instructions | A family can prepare before opening without giving CampFit medical data |

### C · Represent the dates correctly · 4–6 days

- Add a proposed `RegistrationEvent` with stable ID, revision, camp, season, kind, audience, local date, optional local time, IANA time zone, source, review state and official URL. Use a join table for session-specific scope. Require an explicit all-sessions scope so removing the final session link cannot broaden an event. Start with opening, closing, aid deadline and lottery application or acceptance.
- Treat date-only values as civil dates. Derive UTC instants from known local times. Queue ambiguous or nonexistent daylight-saving times for review. Resolve the operator’s time zone independently of the family’s browser. Preserve the existing Denver fallback only for known Colorado records.
- Read existing camp opening fields as a general event until a reviewed equivalent replaces it. Hide duplicate legacy events. A passed opening says the date has arrived. Only an explicit registration observation can say enrollment is open.
- Render the same event list in detail, comparison, Saved and the existing registration calendar download. Stable calendar UIDs survive rescheduling. Use date-only entries for unknown times and UTC timestamps for exact times. Explain that a downloaded calendar file is a snapshot.

### D · Deliver the right reminders once · 4–6 days

- Keep the current daily seven-day reminder for existing subscribers. Offer an explicit subscription to additional selected windows and a day-before reminder. Record recipient, event, channel and lead time. A follow or saved search alone never enrolls someone.
- Add a durable delivery record keyed by account, stable event, meaningful schedule revision, channel and lead time. Material date or audience changes invalidate pending jobs. Send at most one clearly labeled correction to affected prior recipients. Copy edits must not resend. Group compatible provider openings into one email and record each covered delivery.
- Claim due rows transactionally, recheck consent and event freshness before sending, use a stable Resend idempotency key per delivery batch and retry with a cap. Reconcile already-sent legacy reminders before switching a cohort. Assign each event to one sender and preserve sent history on rollback.
- The existing job runs daily at 14:00 UTC. Add a separately authenticated frequent job only after confirming hosting cadence and cost. With daily scheduling, promise advance notice only. Keep weekly digests independent.

**Acceptance.** Replay Denver Art Museum membership openings on Feb 1, 2 and 4, Austin resident versus nonresident times, and a lottery closing date. Test overlapping cron runs, mail timeout after acceptance, a corrected time on the same day, revoked consent, an unsaved camp and season rollover. A user outside the selected group gets no targeted reminder. A disputed deadline remains visible as unconfirmed and generates no timed send.

**Code to extend.** [Date handling](../lib/date-format.ts), [public availability](../lib/public-availability.ts), [calendar read model](../lib/calendar-repository.ts), [calendar export](../app/api/calendar/export/route.ts), [alert claims](../lib/notification-repository.ts), [notify job](../app/api/cron/notify/route.ts) and [registration tests](../tests/integration/registration-alerts.test.ts).

## #1 · Cost of a full workday

**Family experience.** A parent chooses drop-off, pickup, weekdays and whether to include optional care. Show regular and extended hours side by side, uncovered time, tuition, extras, charges due once and a separate deposit line. The same choices and estimate follow the parent from comparison into Saved. Make an unmet pickup time more prominent than a low price.

### E · Structure care and fee rules · 4–6 days

- Keep `CampPricing` for tuition and the current session links. Keep `Camp.paymentTerms` for payment instructions. Add reviewed `CareOption` and `FeeRule` records with stable IDs, eligibility, season, source revision, applicable sessions and day exceptions. Represent early, late and bundled care. Distinguish offered, explicitly unavailable and unknown.
- A fee has a role, amount in integer cents, currency, billing unit, required or elective condition, applicable dates and charge scope. Support per attended day, required full week, per session, per child per provider season, per calendar year and per household. Require an explicit fee identity and scope before deduplicating across camps. Never infer shared billing from the website domain.
- Capture the actual operating dates, closures, full-week requirements, minimum ages, separate enrollment and any gap between regular and extended care. A general schedule range alone cannot establish attendance on a holiday. Start with manual review of 20 high-impact listings, including the examples below. Add extraction only after reviewed examples pass regression tests.

### F · Share a single calculation · 4–6 days

Implement a pure quote function used by detail, comparison, planning and saved totals. Inputs are session, selected operating days, care window, optional eligibility choices, applicable rules and charges already counted in the plan. Return coverage intervals, itemized charges, known subtotal, unresolved reasons, evidence links and the applicable rule IDs.

1. Resolve eligibility and session-specific tuition first. Fall back to an unambiguous camp price. Ask for membership or residency when that changes the price. Do not assume a discount.
2. Construct the available intervals per actual day. Select the least expensive eligible combination covering the requested window, including required bundles. Never combine incompatible options or bridge a gap without evidence.
3. Apply the correct billable units. Charge an annual fee once for the same camper and provider billing period, even across weeks. A deposit credited toward tuition affects cash due today, not total cost. Keep unknown payment terms separate.
4. Return a complete estimate, partial subtotal or no applicable price. Display unknowns explicitly. A known schedule with uncertain cost can still be saved. Exclude partial quotes from cheapest-plan and under-budget claims.
5. Recompute totals over the full selection after each edit. The existing optimizer assumes additive costs. Where fees span choices, compare final basket totals on bounded alternatives or omit the savings claim. Do not sum independent “first week” quotes.

### G · Put the calculation where families decide · 3–5 days

Show cost for the selected schedule on the detail page and in comparison. Preserve the current tuition filter label until a separate total-cost filter can use complete quotes. Add “Works with paid care,” “Pickup gap” and “Check fees” to Saved. Ensure browse projections retain the session-level rate and care associations needed by each surface. Fetch full rules on demand for selected camps to avoid bloating directory responses.

| Regression fixture | Expected quote | Failure to catch |
|---|---|---|
| [Lavner](https://www.lavnercampsandprograms.com/location/denver-co-summer-camps-tech-camps-stem-camps/) · two identical five-day weeks | $749 + 5 × ($10 + $28) + $79 = $1,018 first week. Second week $939. Total $1,957. | A second child owes their own annual fee. Removing week one leaves $1,018 for the remaining week. |
| [The Urban Farm](https://www.theurbanfarm.org/summercamp) · full day with both options | $550 + $50 + $100 = $700 for 8 AM–5 PM | A request until 5:30 PM still has a 30-minute gap. Weekly care cannot be prorated. |
| [Avid4 Golden](https://avid4.com/summer-camp/colorado-golden-2nd-7th-adventure) · eligible full week | $675 + $40 + $115 = $830 | A short week with unclear eligibility must ask for confirmation. |
| Synthetic · $500 tuition, $100 credited deposit, late fee unknown | $500 known, $100 due on signup, incomplete total | Never show $600 or treat the unknown fee as free. |

**Code to extend.** [Pricing and schedule types](../lib/types.ts), [tuition estimator](../lib/summer-plan.ts), [care optimizer](../lib/care-plan.ts), [aftercare filters](../lib/aftercare.ts), [browse projection](../lib/browse-camp.ts), [comparison](../components/compare-client.tsx) and [saved weeks](../components/saved-weeks.tsx).

## #3 · Private household and school-break planning

**Family experience.** Select a district or enter days manually. Add Camper A and Camper B. Choose care hours per child and mark family care or travel. See one weekly grid with gaps, conflicts, backups and a combined cost. On a phone, show one day at a time with both campers visible. Parents can keep using the one-camper flow.

### I · Model required care dates · 3–5 days

Store a reviewed district calendar version with district, school year, zone, source and date exceptions. Start with one Denver-area district. Test Austin as a second time zone using fixtures. Include summer bounds, closures, teacher workdays and early dismissal times when documented. Use local calendar dates and a configurable weekday mask. Derive required care per child from the district plus parent overrides. Preserve overrides and highlight changed dates after a new calendar revision. Offer manual dates when coverage is missing.

### J · Keep siblings separate from shared plans · 5–7 days

- Use private owner-scoped `PlannerCamper`, `CareOverride` and `CamperAssignment` records. Store a generated ordinal, season, optional age or grade band, calendar reference and hours. Avoid birth dates, school names, home addresses and free-text child names. Start with temporary preferences and make persistence an explicit choice.
- The current `SavedSession` key is save plus session. Keep it as the parent selection, with child assignments referencing it. Allow two children in the same session. Validate the save owner, camp, session, camper owner and season on every write. Losing a saved camp removes its assignments. Removing one child leaves the other child’s selection intact.
- Show previous selections as the existing single plan until the parent chooses to assign them. No silent duplication or forced migration. Keep legacy mutations from clearing assigned siblings. Label sessions planned, registered, waitlisted or backup based on parent input. Only registered and outside care count as confirmed coverage. Show planned coverage separately.
- Keep [Plan together](../lib/family-plans.ts) independent. No child details or household calendar flow into invitations, links, public analytics or email. Provide reset, deletion and season expiry. Update the [privacy disclosure](../app/privacy/page.tsx) and manual export/deletion procedures before persisting preferences.

### K · Compute and explain household gaps · 5–7 days

For each child and date, intersect applicable care intervals with the required window. Prefer session-specific age or grade restrictions to camp-wide ranges. Unknown eligibility stays visible as uncertain. Use the quote from F for each assignment and recompute provider-level fees across the household. Check overlaps within a child. Flag simultaneous pickups at different sites as a possible logistics conflict across children. Allow parents to resolve it with separate caregivers. Save a backup without counting its cost or coverage twice.

Update planned calendar export to include assigned sessions once, with an explicit private option to label camper ordinals. Keep exports free of age, district and private notes. In the first release, support summer weeks plus individual school closure dates. Defer automated year-round recommendations and route optimization.

**Acceptance.** Two children can attend the same session at twice the per-child tuition. One child’s waitlist leaves their gap open. A Thursday-ending session leaves Friday uncovered. A half-day closure creates only the requested afternoon need. A moved session prompts review. Replaying an old save request cannot erase sibling assignments. Another parent, including a Plan together partner, cannot read or change them.

**Code to extend.** [Saved-session storage](../lib/save-repository.ts), [save endpoint](../app/api/saves/route.ts), [care controls](../components/care-planner.tsx), [weekly grid](../components/saved-weeks.tsx), [calendar repository](../lib/calendar-repository.ts) and [planning tests](../tests/unit/care-plan.test.ts).

## #4 · Session availability and reopened-spot alerts

**Family experience.** Each supported session shows the last observed status, when it was checked, a link to the official enrollment page and a “Tell me if it reopens” control. Explain the expected check frequency before signup. A parent can record a waitlist or backup independently. The provider controls actual enrollment and queue position.

### L · Establish evidence before sending · 5–8 days

1. Resolve the open [registration-status decision](./decisions/registration-status.md) for the pilot. Keep three facts separate — a registration window, the provider’s observed state for a particular session, and the family’s own enrollment status. The historical [session-status ADR](./adr/0001-session-registration-status.md) provides context.
2. Select one authorized feed or published catalog with stable external session IDs, explicit status definitions, sufficient refresh permission and a named contact. Map source ID, location, dates and age tier to one schedule. Quarantine ambiguous matches and ID reuse. Store only public availability fields. An operator-confirmed export with an expiry is a useful fallback for status display.
3. Add append-only `AvailabilityObservation` records with source binding, external ID, schedule revision, observed time, received time, status, evidence reference and expiry. Maintain a current projection per session. Distinguish open, full, waitlist, closed, coming soon and unknown. A disappeared row, failed fetch or inaccessible page is inconclusive. The existing boolean `SessionBooking` alone cannot establish a prior sellout.
4. Exclude out-of-order observations from the current state. Expire stale observations into “Check provider.” Invalidate on schedule, source or eligibility changes. Keep unsupported sessions visible. Preserve the existing holiday calendar behavior until compatibility tests pass. Show mixed availability on cards and explicit status on each supported session. A camp-wide “Open” never overrides a full week.
5. Run without sending for at least two weeks. Log aggregate success rate, match failures, freshness, state transitions, staff corrections and projected emails. Test failures with synthetic sessions. A quiet period without real transitions leaves accuracy unproven.

### M · Alert on a genuine transition · 4–6 days

- Create a dedicated session watch by account, session, season and channel. A save, follow or date watch is independent. Supply immediate unsubscribe, pause and seasonal expiry. Recheck watch, consent, public visibility and current status before delivery.
- Send only for a fresh, attributable **full or waitlist → open** transition. An initial open observation, a stale interval, a changed session or an unknown state cannot trigger it. Use one authoritative feed event or two consistent reads for weaker sources. Record one reopening ID until a fresh return to full or waitlist. Deduplicate on watch and reopening ID. Apply a proposed 24-hour per-session cooldown and daily email cap.
- Reuse D’s delivery safeguards. Check active watches first within rate limits. Start with a 30-minute target only where authorized and affordable. Use backoff, per-source rate limits and a source-specific stop switch. If only daily updates are possible, show a timestamped summary and pause rapid alerts. Do not promise instant notifications.
- Copy example — “The provider showed this session open at 10:15 AM Central. Check availability and register with the provider.” Include session date, location and official link. Avoid seat guarantees.

**Acceptance.** Replay full → open → open, waitlist → unknown → open, repeated events, outages, stale snapshots, a revised session ID, withdrawal of consent during a retry and a return to full before email. The first case produces one notification. The others must suppress invalid or duplicate sends. Verify that alerts never change registration or displace a family’s backup.

**Code to extend.** [Existing observation lifecycle](../prisma/migrations/040_session_booking.sql), [holiday calendar sync](../lib/admin/holiday-sync.ts), [public projection](../lib/public-availability.ts), [follow logic](../lib/follow-repository.ts) and [notification delivery](../lib/notifications/email.ts).

## #5 · Provider dashboard, bulk updates and demand insights

**Director experience.** Open a season view showing approved listings, missing or aging details and the next registration dates. Choose several sessions, set common rules, exclude exceptions and preview every change. Later, a second view shows aggregate referral activity for those listings and broad local demand where sample sizes support it.

### H · Make one correction useful across a season · 4–6 days

1. Build on the provider account and current listing approvals. Limit the editable grid to active, approved grants. Filter by camp, location, season, missing fields and pending review. Make “Confirm unchanged” a dated attestation separate from staff verification.
2. Start with a multi-select form for hours, care fees, deadlines and official links. Provide a before/after diff, evidence link, exception list and affected row count. Validate and preview server-side. Defer arbitrary spreadsheet uploads until operators demonstrate a need.
3. Group proposed changes by camp under a batch ID with a stable submission key. Keep typed per-session changes alongside one scoped report per camp. Preserve existing pending-report protection and review locking. Recheck the current account, grant, source, target session, season and version at submission and application. A domain match alone grants nothing.
4. Commit each camp’s submission atomically. Return a receipt for submitted, already pending, stale or rejected camps. Do not apply losing edits on retry. Let staff approve, reject or request clarification through existing review paths. Record decisions and provenance, refresh affected public views and recompute dependent quotes or events.

**Acceptance.** Preview 25 sessions across three approved camps with one holiday exception. Revoke one grant and change another camp during preview. Only the still-authorized, unchanged camp submits. Retrying creates no duplicate. No public field changes until review. A provider cannot self-approve.

### N–O · Count defensible signals and show them safely · 7–11 days

**N · Collection, 4–6 days.** Current public activity stores daily event totals only. It cannot support historical provider attribution, unique-family estimates or individual leads. Keep that endpoint unchanged. Introduce a separate minimized aggregation path after updating privacy disclosures. Respect GPC, Do Not Track and applicable consent preferences.

| Signal | How to count | What the director sees |
|---|---|---|
| Referral interest | Count validated clicks from a public listing to the provider. Attribute a session week only when the clicked action identifies it. | “Registration-link clicks” by approved listing or broad time period |
| Unmet local demand | Count completed searches with zero results using a predefined community, camp week and broad activity. Omit rare combinations. | “Searches without matches” in the area, clearly separated from the provider’s performance |
| Listing quality | Count reviewed sessions with complete care, fee and date fields and show last confirmation | Missing details and a direct action to review them |

Use allowlisted values, server-validated public IDs, same-origin checks, bounded input, abuse controls and aggregate increments. No raw search history, private plan joins, child attributes, parent IDs, ZIP codes, exact locations or contact lists. Suppress breakdowns with fewer than 10 events as a proposed pilot floor. Use fixed windows and suppress complementary totals that allow subtraction. Ten events can come from one person. For sensitive or sparse segments, withhold the breakdown entirely. Delete aggregates after 90 days unless a different policy is adopted and disclosed.

**O · Dashboard, 3–5 days.** Show the director’s own approved scope, last reporting date, fixed four-week totals, limited-data messages and missing-field actions. Recheck grants on every read, including cached responses. Explain that clicks can repeat and do not prove enrollment. Never claim unique families, revenue attribution or unmet demand for a specific camp from area-level counts.

**Acceptance.** Verify revoked access, low-volume suppression, forged IDs, repeat clicks, private page exclusions, DNT/GPC and retention cleanup. A blank period distinguishes “insufficient data” from zero. Demonstrate a director going from a useful insight to a reviewed correction. Defer billing until operators show repeat usage and willingness to pay.

**Code to extend.** [Provider UI](../app/provider/provider-listing.tsx), [server actions](../app/provider/actions.ts), [access checks](../lib/listing-access.ts), [missing fields](../lib/provider-details.ts), [activity endpoint](../app/api/activity/route.ts), [metric vocabulary](../lib/public-metrics.ts) and [provider tests](../tests/integration/provider-listings.test.ts).

## P · Release verification and expansion decision · 2–4 days

These are proposed thresholds for a small pilot. Use them as decision aids and record actual sample sizes. A missing sample means “insufficient evidence.”

| Area | Pilot evidence to seek | Response if the target is missed |
|---|---|---|
| #1 Cost | Check 50 complete quotes across 10 providers against published terms. At least 48 match and none omit a known mandatory charge. Measure incomplete quotes separately. | Disable affected rule types, show known amounts and route exceptions to review. |
| #2 Deadlines | Check 30 upcoming events, including two time zones. Zero duplicate, wrong-audience or wrong-time sends in replay and pilot. | Pause affected sends, preserve the delivery ledger and retain reviewed instructions. |
| #3 Planning | At least 14 of 20 scenarios satisfy the choice measure in A. Observe 10 two-child households, with at least 8 finding a deliberately uncovered day without help. | Distinguish missing supply from confusing interaction before expanding districts. |
| #4 Availability | Observe at least 20 real candidate reopenings. At least 19 agree with an immediate independent check at decision time. No duplicate alerts. Track time to detection separately. | Continue timestamp-only display or shadow checks until evidence improves. |
| #5 Providers | Of 10 invited directors, 5 submit or confirm, 3 return for another change, 2 express concrete willingness to pay after seeing referral data. | Keep the correction tool free and delay investment in sales and integrations. |

**Verification before each release**

- Run unit tests for pricing, date math, eligibility and transition rules. Use a disposable [local database](./local-dev.md) for migration, ownership, concurrent delivery, stale review and deletion tests. Extend the [summer plan](../tests/unit/summer-plan.test.ts), [fee linkage](../tests/integration/link-session-fees.test.ts) and [registration](../tests/integration/registration-alerts.test.ts) suites.
- Use browser tests for small screens, keyboard-only controls, understandable status text without color, English and Spanish labels, calendar downloads and sign-in recovery. Verify old saved plans, invites, existing digest controls, provider feedback and unsaved-camp deletion.
- Run project type checks, lint and affected test suites. Use fake dates and mail adapters. Keep production data and private identifiers out of [public workflow logs](./public-workflow-privacy.md). Compare pilot pages and exports to the previous version before activation.
- Enable staff first, then selected participants, then a single community. Pause faulty sends or imports independently. Keep previous read paths until rollback drills pass. Rollback must preserve private choices, delivery history and reviewed evidence. A rollback cannot recall email or retract a downloaded calendar.

**Review weekly.** Engineering owns delivery health, freshness and error budgets. A data reviewer owns source accuracy, exceptions and minutes spent per provider. Product owns observed family tasks, operator interviews and willingness to pay. Track the ongoing cost of source checks, review and email per market. Use opt-in interviews for return behavior that anonymous totals cannot measure.

**After the pilot.** Expand a second district or city once the first one has repeatable coverage, acceptable review cost and a working distribution channel. Keep payment processing, managing an official waitlist, storing medical records, automated enrollment and a complete camp operating system outside these five releases.
