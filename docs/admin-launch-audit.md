# CampFit staff and family workflow audit

December 2026 · Local Chromium and PostgreSQL 16 · Synthetic Denver and Boulder listings

The browser suite drives the Next.js app with a site admin, a Denver moderator and a parent. A local stand-in answers Supabase Auth requests. The app handles cookies, role checks, data entry, database writes and calendar downloads. The mail tests exercise the cron handler and email template with a simulated Resend client. No hosted records or inboxes are needed.

## Ask CampFit

Open the **Ask CampFit** bubble at the bottom right of any admin page, or use the sidebar shortcut. Ask “What can you help with?” for a guide to the current page. The guide works without a model. Close the panel to return to the page where you were working.

**Site health**, **Top priorities** and **Recent failures** read live reports without calling a model. Other reports cover pending reviews, coverage and camp search. Site admins can also check crawler token usage and flag a listing for staff by writing and confirming a reason. Moderators see their communities only.

Try “Which reviews are blocking the next check?” A typed question can use the crawler’s configured API model to choose a report and summarize it. CampFit supplies the report and links. If the model is offline or busy, the closest live report still works. Chat does not run a shell or accept model-generated commands.

The **Chat model** menu in the panel header starts on **Crawler default**. Choose another configured model before asking, reading a website or extracting text. The selection stays in this tab across admin pages until reload. It does not change scheduled crawls. The list comes from Datum and includes compatible API models with a configured credential, subject to operator settings. A listed model can still run out of quota. CampFit rejects a selection that is no longer configured.

For general questions the panel can send a predefined page category, such as **Source checks**, to help pick a report. It does not read form inputs, copy page text or send a browsing URL. Private requests, camp staff and user accounts have no page context. On a saved camp or pending proposal, the record tools use that specific record after checking staff access.

### Add camps from links

Paste camp links into Ask CampFit, or paste a screenshot of them. An email or a list works as it is. CampFit picks out up to 25 links and offers **Add camps from links**. Choose the community and confirm. The same form opens from **Add camps from links** on the dashboard and the crawl monitor.

Links are read one at a time. For each one CampFit decides whether the page is about one camp or lists several. A page about one camp becomes that camp, however many sessions, themes or age groups it describes. A listing becomes each camp families sign up for separately, with its own page to crawl where it has one. A new provider is named from the site and can be corrected on its record. Camps already listed are skipped and linked. Every new camp is a draft, and its first crawl starts at once. Nothing is public until you review the proposed details and publish the draft.

The website has no browser. A page that only shows its camps after JavaScript runs is saved, and the daily refresh opens it in a browser. That browser connects to the page's own site only. Scripts, stylesheets and data a page loads from another host are fetched for it by the crawler under the same address checks as any crawl, so pages built by site builders render. A page that needs choices clicked before it shows its camps, such as a booking wizard, still ends as **could not be read**, and the camp is added by hand.

Ask “How did those links go?” or choose **Added links** to see each link, the camps it drafted and how each first crawl went. No model reads the links you paste.

### When a camp's details are on several pages

Open the camp and find **Source pages**. The first link is the camp's main page. Choose **Add a page** for a dates page, a rates page or a PDF price grid, up to three. The next crawl reads them together, and each suggested value shows the page it was read from. When a crawl finds no sessions and the site links to a dates or rates page, the crawl log names the link to add. Sessions or prices are taken whole from one page, and a page you added comes before the main page. Remove a page that no longer applies; if any page cannot be opened the crawl fails and names it.

A link to an image or a scanned PDF has no text to read. CampFit says so and reads nothing from it. Open the file, then add a screenshot or its pasted text as a source on the camp.

### Correct a listing

On a camp or camp proposal, site admins can type “Change the city to Boulder” or ask for an update in your own words. Choose **Preview edit** to compare the old and new values and see pending reviews. Check the confirmation and save. The change affects the record immediately, leaves its publication status alone and withdraws verification for the field. Another edit to the record invalidates the preview. Each preview is logged with the proposed value and expires in 15 minutes.

This works without a model. You can update one field at a time from name, description, city, neighborhood, address, ZIP code, registration status and website. Use the record editor for other fields.

### Draft a description for families

Open a pending camp proposal in **Changes**. In **Ask CampFit** choose **This review** and ask “Show me the proposed changes.” Under **Description**, choose **Draft for families**. It appears on an undecided text suggestion with a quote. Finish or cancel an open inline edit first. A newer edit or an excerpt that failed the saved-page check blocks drafting.

1. Compare the current listing and suggestion with the quote and provider page. The editor flags some missing details and new numbers. It cannot tell whether a sentence is true. Check the camp, season and each claim yourself.
2. Enter a reason and choose **Pass** to set a version aside or **Request rewrite** to leave instructions beside it. Write the next version in the same card. This uses the existing suggestion and makes no model call. Neither action records a Survey decision.
3. Edit the wording, explain the change and choose **Save version**. Or, when offered, pick an **AI rewrite focus** and choose **Suggest rewrite**. Only this button requests a model suggestion. It adds an unselected alternative. Compare the crossed-out and underlined words, then select a version to preview or revise it.
4. Check **Family preview** against the source and tick the box to shortlist one version. Changing the text, reason or selected version clears the check and shortlist. **Discard drafts** returns to ordinary review. Draft history lives only in this open review.
5. **Use correction** saves just that version and its reason as a Survey choice. **Show on page** moves the same card back. **Change decision** lets you reconsider. Only the existing Apply actions change the listing. Verification requires a separate check. If access, listing details or source evidence change, reload and review again.

**Suggest rewrite** is limited to site admins on a published listing with an exact quote from a saved copy of its current website. The quote and selected version must each fit 500 characters and a limited vocabulary of camp activities, connecting words and optional age ranges. Both are checked again on the server. Unsupported material, including personal contact information, stays out of the model. The only instruction from staff is a preset focus. Free-form notes stay local until you save the chosen reason to Survey. If a suggestion is unavailable, keep editing by hand.

One request uses the selected Ask CampFit API model, the existing per-user chat and investigation limits, an 18-second model timeout, 256 output tokens and no retries. It declines unpriced models and estimates above $0.02 using Directory prices and a conservative 3,000 input tokens. This is a per-call estimate. Rate and concurrency limits apply per server instance. The server checks access, review, publication and source again before returning text. Editing or switching versions discards a pending response.

The draft history and selection rules live in `lib/admin/draft-versions.ts`. CampFit supplies the brief, quote checks and the public About renderer. Directory checks the handoff input. Survey keeps the original candidates and records the correction and reviewer note in the existing journal. CampFit compares the description, provider, source and capture against the saved revision under lock at handoff and apply. A revision identifies what the reviewer saw and grants no permissions.

### When a proposal has only a name

1. Follow a camp or proposal link in a report, or open **Ask CampFit** on the record. **Why only these fields?** checks the review, capture status and recent crawl attempts without calling a model. It can distinguish missing logs, partial reads and pages that need JavaScript.
2. Site admins can choose **Read saved website** for one fresh check. The reader checks the saved public HTTPS page and respects the site’s robots rules. It stops at redirects, restricted pages and sites that require a browser. It leaves crawl history and review decisions alone. Where configured, **Retry** uses the crawler’s alternate model.
3. For a page you can see but the reader cannot, paste a cropped screenshot into the question box or choose **Screenshot or paste**. Try “Can you find the missing address?” English text recognition runs in your browser using assets served by CampFit. Check the transcription and remove contact or family details before selecting **Extract**. The model receives the reviewed text and your question. Only the source text can support a quote. The image stays on your device.
4. Compare each quoted passage to the source. Confirm the right program and season. Prices, ages and session schedules appear as supporting quotes for manual review. Suggested additions cover empty description, organization, address, city, state, ZIP, neighborhood, interesting details and registration date fields. Existing values and pending suggestions are protected.
5. Select the facts you want and choose **Create review**. This opens a separate Survey proposal. **Back to original proposal** returns to the earlier review with its decisions intact. Ask “Show me the proposed changes” to open Survey directly in the conversation. Accept, correct or keep each value in chat, then apply. **Show on page** moves the same Survey form back, preserving draft corrections. A chat suggestion carries no verified snapshot and cannot establish staff verification on its own.

### Asking for an action

Try “Can we do another crawl?” on a camp or proposal. Check the listing name and what will happen to open decisions. **Start recrawl** runs the normal crawler with its configured model. Chat follows the job and links to the log and any new suggestions. A website read is a separate option for a one-time look at missing details. A missing recent log cannot rule out an earlier crawl. The diagnosis also checks for a crawl linked to the proposal.

The signed-in page calls the same-origin MCP endpoint at `/api/admin/chat/mcp`. The page supplies the camp and optional proposal. Each call checks the staff session, community access and proposal ownership. Tools can prepare a recrawl, open a review, offer a website read, prepare a field edit or open evidence entry. CampFit performs the requested action through the existing staff routes after the reviewer checks the details. There is no general write tool or external client login.

For an undecided text field without cautions, **Open Survey card** displays the current and proposed values in a sandbox. The card can request a choice. Confirm it in CampFit to save a decision under your staff account. Apply the review separately to change the listing. Use the full controls for corrections, notes, dates and conflicting evidence. A standalone file-backed Survey MCP session cannot authenticate a human reviewer and displays human-attested reviews as read-only.

Keep personal information out of questions and evidence. The configured model provider receives typed questions and limited context. Conversations are temporary. For eligible suggestions, the action log retains quoted facts, the requester and source details. The permission to create a review from that set expires after 30 minutes and can be used once. Confirmed flags and Survey decisions use the normal staff records. Rate limits apply per user on each server instance. The crawler usage report excludes chat calls.

The production build check invokes the compiled Relay adapter with a synthetic response using only the files traced for each chat and crawl function. The automatic production smoke checks the launcher, composer, model catalog, help answer and a read-only health report without paying for inference. On a manual **Production Smoke** run, enable `check_chat_model` to send one site-health question. It can use two provider calls, runs without retries and never opens a proposal. A successful response must name the configured model and include a numeric report. A fallback report fails this check.

## Work

The dashboard’s **Work** board splits outstanding work by who moves it next.

- **Needs you** lists every open camp proposal individually, provider changes, listing corrections, open staff flags and listing checks the crawler cannot settle alone. Registration openings this week come first, then the oldest items. Each row gives the reason, the last automated attempt and a direct action. **Show all** expands one kind on the dashboard. **Open queue** goes to the full queue.
- **Being handled** lists active listings that need no decision now. Each row names the next automatic step, such as the next daily refresh, a date check or a staff reminder, with its earliest Mountain time. Daily limits still apply.
- **Resolved** is an audit trail for the last 14 days. It shows staff decisions on proposals, corrections, flags and listing checks, crawls that succeeded after a failure without staff action, and dates added automatically and not undone. Each entry names who or what resolved it and links to the evidence and the decision record. A proposal superseded by a newer crawl and a **Check later** reminder are not resolutions. Correction decisions record no reviewer name.

Moderators see only their communities in every lane. Private requests, people flags and model usage stay with site admins. The links under the lanes keep the earlier dashboard destinations, including **Unverified camps** and **Check session hours**.

### Outcomes

Below the operations chart, **Outcomes** covers the last 30 days. Open-work age is a current snapshot.

| Measure | Counts | Missing data |
| --- | --- | --- |
| Crawl failures recovered without staff | Each listing once, from its first failed crawl in the period. Staff stepped in when a listing check decision, a manual crawl or a website or name edit came before the next success. Preserved reviews are neither. | Shows — when nothing failed. Notes a later start of crawl records. |
| Repeat provider failures | Providers, or websites for listings without a provider, that failed in two or more crawl runs. Retries in one run count once. | Lists none when no provider failed. |
| Unresolved work age | Median and oldest age of everything under **Needs you**, and how many are older than 7 and 30 days. | Source checks without a recorded failure are counted separately rather than treated as new. |
| Reviewer corrections to suggestions | Field decisions on crawl and assistant proposals, once per field per proposal: corrected, accepted as suggested, or kept the current value. Includes batch approvals. | Corrections were first recorded separately on December 12, 2026. Earlier decisions are left out. |
| Cost per successful extraction | Site admins only. Measured output tokens from every metered attempt, including failures, divided by the successful reads that called a model. | Pricing is not configured, so no currency is shown. Input tokens are not metered. Calls without a usage report make the figure a minimum. |

**Review and extraction quality** moved into Outcomes for site admins.

## Which queue should I use?

| When you see | Go to | What to do |
| --- | --- | --- |
| A suggested field change | Camp changes or Provider changes | Compare the source with the saved value. Edit, accept or reject the suggestion. |
| A request from staff to check something | Staff flags | Check the site. Edit the record if needed. Close the note as **Fixed** or **No change needed**. Reopen it under **Closed** if needed. |
| A crawler that could not confirm the program | Source checks | Check the provider, correct the source or retry. Record what you found. A failed match alone does not establish that a camp closed. |
| A correction submitted by a family | Camp changes → Corrections | Investigate the report and record the outcome. |
| Missing dates or incomplete records | Camps → View | Choose a view, then a community and year. |
| New camp drafts, provider leads or possible duplicates | Drafts and leads | Choose a community and the section that needs work. |

In **Camps**, open the camp name to edit the record. Pending changes appear first. **Review proposal** opens a single suggestion directly. Multiple suggestions open the queue for that camp. Expand **Details** for the provider website, missing field links and the crawl button. A pending review or invalid website must be addressed before starting another crawl here.

Staff flags replace the old Maintenance list. Closing a flag only changes the note. It does not edit, publish or verify a listing. Moderators see flags for their communities. Only site admins can review staff records and verification history.

## What the walkthrough covers

| Area | Actions and expected outcome |
| --- | --- |
| Work and outcomes | Open each lane, expand one kind and follow a proposal link. Check a resolved decision and an automatic recovery link to their evidence and audit trail. Confirm a moderator sees only Denver items and no model usage at 320 pixels in dark and light themes with axe checks. |
| Admin navigation | Load admin routes and tabs at six widths from 320 to 1280 pixels. Check headings, layout overflow and page exceptions. Open the phone menu as a moderator. A signed-in parent who visits the admin area returns to the dashboard. |
| Survey review | Change a proposed waitlist status to closed. Fail the first save, retry, reload and apply two fields. Check the actual camp, human evidence and locked fields. Keep a third field, resolve and revisit the closed proposal. |
| Batch approval | Accept two city changes on separate proposals. Check the remaining description stays pending across reload, finish it in Survey and check that each field was written once. |
| Concurrent review | Open the same proposal in two sessions. Reject stale apply, reject and autosave requests. Reload and add a second decision. Check both authors in the journal. |
| Provider directory | Check both header actions and the table at 320 and 375 pixels. Filter by community, pending status, crawl history and domain. Follow a pending count to the matching camp queue, switch archive views and open the creation form. |
| Provider review | Reject empty and unknown selections. Edit an address, leave city out, apply once and check the provider and change log. Reopening shows a closed proposal. |
| Moderation | Follow the link from **About CampFitBot** to the directory. Sign in from **Report an issue** and retry after a lost response. Check that only one copy reached **Listing corrections**. Review it on a phone and confirm the other correction for the same camp stays open after a reload. Record an internal note. Retain a flag draft after a failed request. Resolve, reopen and dismiss a flag. Check community scope and grant and revoke a moderator assignment. |
| Camp, provider and people | Create a provider and a camp, add a person and accreditation, cancel an archive, archive and restore, edit a biography and remove a role. Check the archived camp disappears from browse and calendar export. |
| Record tools and trust | Edit and attest the current city. Open related camps, cancel an archive and add a flag. Retry a failed legacy attestation update, mark stale, recheck, invalidate and confirm reactivation. |
| Crawl administration | Change priority, batch size and schedule status, reload, restore the toggle and open a failed run. Decline and revisit source terms, check the discovery gate, inspect partial results and onboard a candidate. |
| Crawl to review | Follow a run to its proposals, switch between enrollment changes and partial reads, open a proposal with missing evidence and return to the same filter. Page through a large queue without losing the run. |
| Camp directory | Follow shared program pages from Crawl monitor, check that counts exclude another community and search by URL. Filter by full or waitlisted status and missing dates. Check an expired session, a current session and a link repair at 320 pixels. |
| Directory repair | Find a hidden listing in the staff directory and open its editor. Filter by season coverage, review status, website and reason on a phone. Check a session spanning New Year’s Day and exclude archived sessions. Distinguish a failed link from the saved replacement. Correct a rejected URL, check the saved audit entry and follow a simulated retry. Confirm that a second camp with pending work sends the moderator to review. |
| Family dashboard | Save a closed listing, refresh, export its active session both ways, change registration email preferences, reload and remove the save. Compare sessions from two saved camps on a phone, switch weeks and open the selected session. Sign in to a second account and confirm the saves stay private. |
| Public navigation | Enter a city and a camp search before scripts load. Search by current session name, exclude archived sessions, filter by local area and camp type, reset a zero-result search, compare in two communities, reload and remove a selection. Check ten mobile routes, canonical links for community pages, visible images, crawler resources and app icons. |
| Email processing | Run overlapping and repeated jobs. Exercise a changed opening date, failed delivery, an interrupted job, opt-outs and archived camps and providers. |

The screen inventory is a rendering check. The action rows describe the workflows actually exercised. Opening a page alone does not verify every action on it.

Production releases run through **Deploy** on main. It publishes a container image that the camp.fit server picks up within about a minute, and it fails if camp.fit does not serve the new version. Deploy serializes releases and checks main before database changes and again before publishing. The migration job uses session mode on the shared Supabase pooler so the database lock stays on the same connection. If another migration holds the lock, inspect the active job before retrying. Leave the lock in place.

**Production Smoke** compares the Denver directory’s `X-CampFit-Revision` header with the deployed commit. The signed-in check covers the Email delivery panel, corrections, the season’s AI source counts, crawl coverage and the Survey fixture. It blocks writes after login. The mail check reads the alert summary and setup indicators without sending a message. A passing test does not establish inbox delivery. The local tests use disposable records for submissions and decisions.

## Review workflow for moderators

1. Open a proposal and compare the current listing, source quote and crawl date. **Edited since crawl** finds listings with later changes. **Keep all newer values** protects those fields and leaves unrelated decisions alone. A new provider or website affects every field. A related edit, such as a change in registration status, calls for a separate check of the opening date.
   - **Past registration dates** finds proposals with earlier openings or deadlines. Compare the full date with the next session and the provider’s published season. A summer 2027 camp may have opened in December 2026. A page saying “January 12” alone leaves the year uncertain.
   - Use **Change decision** to revisit a saved choice, then enter the confirmed day or choose **Could not confirm** and give a reason. Accepting a past date requires a season check. The check is saved with that date in the field history.
2. Keep the current value, use the proposal or correct a supported scalar field before accepting it. Structured values stay read-only in Survey. Use the record editor for changes to those values.
3. Wait for the saved-decision count. A retry keeps local decisions after a failed save. A conflict requires reloading the other reviewer's decisions and re-entering any unsaved work.
4. Use **Apply & Keep Reviewing** to write selected changes and leave the proposal open. Applied fields lock. **Apply & Resolve** closes a completed review. Rejecting remaining changes preserves earlier writes. Notes are submitted with the action.
5. A correction is attributed to the reviewer. It does not inherit a crawler citation or automatic verification. Check the effective value in the camp editor before attesting it. Site admins can manage legacy attestations under **Staff flags → Verification history**. The camp editor handles current verification.

CampFit uses Survey 9 with six fields per page. CampFit owns the submission controls and restores applied fields to their locked state after paging and filtering. The server validates decisions against the saved review session. For an accepted suggestion, Survey records the source and the review decision separately. A direct staff attestation stands on its own. Neither action authorizes a second listing on the same page.

## Keeping the directory current

Use **Needs verification** in the camp directory to find public listings with dates first, then those saved by the most families. Choose **Check requirements** to see what still needs evidence. Check each current session as well as the camp. A confirmed fee or a successful crawl alone cannot verify the full listing. **Verified** and the dashboard count only public camps with a dated verification. Search ranking and the public badge use the same rule.

For an existing session, choose **Confirm these dates** and record where you checked its year, program and location. Resolve pending schedule proposals first. A date confirmation leaves hours and other sessions unchanged. Use **Check dates** or **Check hours** to narrow a long session list. **Confirm camp details** records a staff attestation of all saved camp fields in the checklist, including blank text fields. Use it only after checking those values. Empty lists need a separate explanation.

Review eligibility as the provider describes it. For example, keep entering K–6 as grades. Do not convert a grade to an estimated age. The crawler withholds incomplete and conflicting grade ranges. When a page lists multiple programs, check each session under its own program before accepting a replacement list.

On an approved directory source, choose **Run discovery**. Open **Pages to check** for failed visits, incomplete reads or providers the model combined. Compare the page with the pending candidates before adding missing providers. Clear matches can still reach the queue. Check the page limit notice before assuming the directory is complete.

1. Under **Crawling**, open **Crawl monitor**. Admins can expand **Schedule and AI settings** to check automatic refreshes and usage. Check current or upcoming sessions, crawl coverage over 30 days and failures separately. A camp can have a failed refresh and an older pending review at the same time. The manual refresh queue prioritizes public registration openings from yesterday through the next two days in Denver, then rotates through older checks. Unnamed listings, missing websites, pending reviews and recent attempts stay out. Corrected websites can reenter immediately. **Missing information** includes fees and upcoming dates. A zero-dollar price counts as a fee. Expired and archived sessions do not count as upcoming.
   - Expand **Check schedule links** in a crawl log to open linked PDFs or session lists on the provider’s site. CampFit lists those links even when the web page yielded no proposals. **Check season** flags a calendar that opens in a past year or a dated camp guide that appears out of date. New proposals show this warning beside affected registration, schedule and price changes. If a registration quote names an earlier camp season, CampFit also flags it when you open an older proposal. In a mixed batch, use the links under **Check with provider** to review these fields individually. Other supported corrections remain selectable. Check the year in each document. The same page may link several seasons, and a PDF can change independently of the page.
   - Under **Camps → View**, use **Review AI source checks** for dated evidence. Resolve saved proposals separately. The source check covers the displayed session and does not establish open seats or human verification.
2. Expand **Listing setup**. Follow **hidden until named** or **need a website fix** to the camp editor. Confirm the program name, location and season on the provider site. Use the specific program page when a provider has multiple camps. Use **Check shared program pages** to see where several listings use one address. Search by URL to check one site and use **No current or upcoming dates** to find camps that need a new season. Checkout labels such as “Camp – DEPOSIT” stay hidden for staff review. Archive the record if it only represents a payment option.
3. Open **Queues → Source checks** to see the public listings the crawler couldn’t match. Search by program, provider, city or issue and open any row. **Previous** and **Next** follow the full queue order. **All checks** returns to the list. Open the provider page and compare the program, location and year. Finish pending proposals in **Camp changes** first.
   - **Listing is correct** records your source check for this attempt. The public verification badge still requires the usual evidence for each field and session.
   - **Details changed** lets you correct the name or website. For dates, ages or fees, use the links to the relevant editor, save there and choose **Return to listing check**.
   - **Check later** sets a staff reminder for 7, 14 or 30 days. The camp stays public. A successful crawl clears the question. Automatic crawl schedules run independently.
   - **No longer offered** requires provider confirmation and a note. Check for a rename or a new page first. A missing search result alone cannot justify hiding a camp.
   - **Recent decisions** shows the last 20 decisions in your assigned communities. A new failure can reopen a question. If a review changed while the provider site was open, reload and compare the new evidence.
   - Open **Crawler diagnostics** or select **failed crawls** or **preserved reviews** in the monitor. Each camp appears under its latest unresolved result in the past 45 days. A preserved review keeps the original proposal available. Check that review before retrying. A later completed crawl clears the result. Under **Listing**, start with public camps missing dates for the upcoming season. Use **More filters** for community, **Review status** and **Website at crawl**. Camps grouped under one provider page have separate review decisions. Choose **Edit camp** for the listing or **Add dates** / **Sessions** for its schedule. **Provider page** opens separately. **Fix website** focuses the link editor. **Recrawl** requests a full read and can surface previously decided fields again. It preserves pending reviews. Expand **Source & details** for the log, URL corrections and admin hints. If a public listing is misleading, **Return to drafts** requires a note and confirmation. This hides the camp and pauses alerts while keeping its record. A missing page alone cannot prove a closure. Compare **Failed URL** with **Saved website** before changing a link. If someone has started a review, open it first.
   - **No programs found** can mean a directory leads to a separate camp page. Compare the character count with the content on the provider page. A small count may indicate an embedded schedule. Expand **Check program links** in the run log for program pages from the same site and linked schedules. Confirm the program, location and year before editing the listing. A link can redirect to an archive.
   - **Wrong program or season** means the selected heading or enrollment details refer to another program or season. Find the program page and check the year, location and registration form. A homepage may advertise multiple seasons even if only one camp uses its URL.
   - **Ambiguous match** includes cases where the model combined several programs. Use **Show only this page** to compare affected listings in your community. Check blocked pages manually. Select **Check dates without AI** in the crawl result filter to find supported ambiguous matches and **No programs found** results with existing dates, an unchanged source and no pending review. **Check 2027 dates** compares the program and its entire 2027 schedule without AI. A match clears that failure. A changed schedule or unclear match needs review. Check fees, hours and registration separately.
   - In **Source checks**, choose **Check dates without AI** for a supported schedule or **Full recrawl** for other details. For CU Science Discovery, open **2027 schedule (PDF)** and compare the Boulder grade group. The check requires the same linked PDF and every matching program, week and time. Any change to the file requires a fresh comparison of the grid before updating its digest and schedule rows. Keep the separate grades 10–12 Pathfinder section out of the grades 9–12 classes. Other schedule links in the log are leads for review.
   - **Unusable model response** offers **Retry camp details** for ages, grades, dates, prices and registration. This checks the program heading and keeps the listing name. Use a full crawl to review a rename. Saving a corrected website switches back to a full retry. A 150-second model timeout preserves existing review work.
   - Use **Follow retry** to see the result. Reload the queue if another person changed the link or started a review. If the session expires, sign in again and confirm the save. Admins can add a hint for an entire domain. Check the saved domain first. Both full crawls and focused retries use the hint. Avoid restricting the whole domain to one season or location, since a partial list can remove other sessions.
4. Open **Review this run** or go to **Reviews** and select **Camp changes**. Open **Filter proposals** and start with **Upcoming sessions**. Check the year, local site, dates, fees and registration status against the provider. **Dates, fees or registration** includes past seasons too. Check **Partial reads** for omitted information. A missing snapshot reference is one kind of evidence problem. The individual review also warns if a referenced snapshot cannot be verified. Resolve missing evidence before relying on a citation.
5. If an old capture is missing, open the review and use **Recrawl**. With saved work, **Recrawl and replace if successful** asks before replacing the remaining choices. A failed, empty or partial read leaves the review open. A **Review preserved** outcome means CampFit kept the earlier proposal. Reload to see current decisions.
6. Use the Survey steps above. Never treat a completed crawl or an intact snapshot as an endorsement of the proposed values. Check the public camp page after applying a change.

When a camp appears twice under different names, open **Compare camps on this site** on a public listing or draft. Find the other program by name or address. Check location, provider, age group and dates before choosing **Merge duplicate** on the record to archive. The confirmation names the record that will remain. Decision history opens after the merge.

### Interpreting AI response limits

Go to **Crawling → Crawl monitor → Schedule and AI settings → AI response limits** as a site admin. Changes apply to subsequent existing-camp refreshes, including manual retries while the daily schedule is off. The weekly source sweep runs separately. A server override can take precedence on a particular runner.

- **Learn only** gives standard reads and focused retries 16,384 output tokens per section. It records counts from the normal calls and suggests changes. It never repeats a call to collect a sample.
- **Automatic** gives a page it has not read before 16,384 tokens, the most there is, and after that uses the latest measured read for the same URL, configured model and type of extraction. An answer that is cut off at a lower limit is asked again in the same read with 16,384 tokens, and the log shows both attempts with their combined cost. A page whose answer is cut off even then, such as a full price grid, is read once more in parts of 1,200 characters, each with its own answer, and the log says so. The limit is only a stop for an answer that runs away: you pay for what an answer uses, and a cut-off answer is unusable. Later reads of that page start from what it needed, up to 16,384. Three consecutive complete reports with peaks at or below 40% allow one step down, to 8,192 and then 4,096 at the lowest. Returning from a manual ceiling uses the observed peak when available. History covers up to 2,000 measured page reads in the last 100 finished runs within 30 days.
- **Fixed** sets one ceiling for every section, including focused retries. A large ceiling permits a longer answer. The model may finish earlier. Input tokens and other provider costs are separate. The existing page, time and total usage safeguards still apply.

**Crawl monitor → AI usage** (site admins) shows what those calls used over the last 30 days: answer tokens by day, by crawl and by provider site, the share of reads cut off, this month's total with a straight-line projection, and reads that used at least three times the typical amount. **By listing** sets each listing's tokens against the reads that worked, so a page that costs a lot and yields nothing stands out. Input tokens appear for reads made after they began to be recorded. Dollars are each read's input, cached and answer tokens at the model's list price, kept in `lib/admin/model-prices.ts` with the date it was last checked; a model with no entry is shown in tokens only. They cover listing reads in crawls, not admin chat, link intake or evaluation runs, and they leave out cached input until the provider's count of it is recorded. The page reports usage only. It does not know the provider's balance, plan or bill.

Expand a run to inspect a failed page. A cutoff can leave a schedule incomplete. Review the program link and use **Retry camp details** for an eligible failed extraction. If the response was complete but the program was ambiguous, check the venue and program heading before trying again. A higher token limit cannot establish a match. No setting approves a proposal.

Use the **benchmark** operation in the directory refresh workflow to compare models against the same two public fixtures. It makes six real model requests with no database access. The score checks names, dates, weekly prices, units and supporting excerpts. Compare total tokens and latency alongside accuracy. One pass gives limited evidence about production behavior.

### Colorado searches and staff boundaries

The Colorado list and calendar group public listings by venue. A city can belong to more than one search area. Each camp keeps its original detail link and one publishing community for moderator access. Check the venue on the provider page before changing a listing. A search-area mismatch alone is no reason to transfer moderation.

### Spreadsheet imports

By default `npm run seed` reads the six 2026 CSV files in the data directory.
Use `npm run seed -- --year=2027` for exports named `Denver Camps 2027.xlsx.csv`,
`Denver Camps 2027.winter.xlsx.csv`, and the corresponding `break`, `sleepaway`,
`family` and `virtual` files. The command writes to the configured database.
It stages new listings in **Drafts and leads → Camp drafts**. A matching slug leaves the
existing record and its sessions intact. Check each reported match for a different
program, venue or season, including winter and summer programs with the same name.
All imported drafts are unverified. Check the provider page before publishing.

When evaluating another workbook, pass its year to the CSV adapter. Exporting to
CSV loses color coding for historical values. Confirm each price, date and venue
independently. An opening date needs its own year because registration may start
the year before camp. Check member and general registration separately. A blank
time can mean that two source cells disagree. Leave it unset until confirmed.

### Operator checks

Reserve the `ops/` branch prefix for one-off data checks and maintenance jobs.
Feature branches have no web preview. Use the private dev site.

In GitHub Actions, choose **Camp directory refresh and weekly sources**, select main and leave **Dry run** enabled first. Read the operation summary in the job log. The workflow defaults to a read-only report.

| Operation | Purpose |
| --- | --- |
| `report` | Count active listings, coverage, shared websites, review backlog and failure categories. |
| `evidence` | Read and check stored captures and citation text for up to 1,000 recent pending proposals. Logs separate age, missing references, unreadable captures, reviewer activity and changed sources. |
| `compare-reviews` | Compare up to 30 current provider pages with older proposals whose original evidence cannot be read. Dry runs fetch pages in memory. A live run stores separate private captures for comparison. Open **Proposals → Over 30 days old** and select a listing to see which quotes still appear. Comparisons expire from view after seven days and never count as citations, approvals or completed listing crawls. |
| `refresh` | Preview due existing camps. A live job skips pending reviews and attempts in the last 24 hours unless a website has since been corrected. Corrections do not override pending reviews. |
| `resolve-reviews` | Preview with **Dry run**. `eligible` counts exact matches. `retirable` counts proposals at least one hour old where staff later decided one or more fields and every other field already matches. A live run records the two skip counts as `skipped` and `retired`. Open **Resolved** to see why each proposal closed. No listing values or verification records change. |
| `observe-reviews` | Look for date leads while proposals block publication. Check the saved provider page and its discovery links. These observations stay private and cannot authorize a booking link, a replacement URL or publication. |
| `stale-reviews` | Revisit untouched proposals older than 30 days after the 24-hour cooldown. Pass specific camp slugs to limit the run. All requested slugs must qualify. Skip changed URLs, feedback and open Survey sessions. Require a complete, readable new capture covering every outstanding field. Only a later edit to the same field retires an old suggestion. A change during the crawl preserves the review. |
| `retry-extraction` | Retry failed extractions with a smaller set of fields on unchanged URLs without pending reviews. Use a small limit and check whether it helps before repeating. |
| `inspect-sources` | Inspect 1–30 explicit public listings without current dates on the worker, even during a cooldown. Respect source holds. Output uses selection order and categories only. No browser, model, persistent snapshots or database writes. |
| `discover-dates` | Preview which selected listings are due. A live run records checks and can add dates under the normal corroboration rules. Evidence from a program monitor or conflicting review is always private. |
| `inspect-dates` | Read the requested schedules in memory on the worker. Report exact matches, possible additions or failures by position. No database writes, model or storage credentials. |
| `stage-dates` | Same selection as **check-dates**. At the two supported Evergreen chess venues, stage a proposal only when every saved full day remains and each week adds a cited morning and afternoon pair. Changed weeks, incomplete captures and prior declines stop staging. Check fees and hours individually. |
| `check-facts` | Compare the public registration opening or all listed age bands against an [exact reviewed page](../lib/ingestion/program-facts.ts). Preview reads in memory. A live match records a limited check with a private snapshot. Look in **Limited checks** for its scope. No model calls, session changes or staff verification. |
| `check-dates` | Compare exact 2027 dates for supported programs after **Ambiguous match** or **No programs found**. The saved link must still match the attempted source, with dates on file and no pending review. Every selected slug must still qualify. This uses no AI key, creates no proposals and leaves staff verification, fees, hours and registration alone. A mismatch needs review. |
| `retry-match` | After reviewing program headings, retry specified camps whose latest failure was **Ambiguous match**. The website must match the failed attempt and there must be no pending review. |
| `retry-empty` | After a parser fix, retry specified camps whose latest failure was **No programs found**. This runs a full extraction even during the 24-hour cooldown. Only unchanged sites without pending reviews qualify. |
| `sources` | Test the curated sources or one source key. A live run can discover new listings. The Monday job runs this operation at 06:00 UTC. |

When a provider needs JavaScript, the workflow can load the page in Chromium. The admin site cannot start a browser. For **Browser required**, use a targeted **refresh** after the cooldown. If the booking portal still shows no program details, check the provider directly before editing dates. A browser can load successfully and still find no schedule.

Standard refreshes default to five camps and accept 1–300. A dry run of a standard refresh previews selection. Clear **Dry run** to fetch pages and stage changes for review. Start small and inspect the run in CampFit. The daily and weekly jobs share a runner configuration and serialize live work. The daily check runs at 21:00 UTC with Chromium available. Only the weekly job runs source discovery.

In **Crawling → Crawl monitor → Review refresh queue**, each active listing appears once. **Check now** is for a source, listing or date lead needing attention. **In review** takes priority when a proposal already exists. Open **Review evidence** to go directly to the proposal or choose among several for that listing. **Routine** covers normal checks, including automatic retries. The queue opens on the first group with work.

Use **Filter by finding** for overlapping diagnostics or a scheduled batch. Expand a listing to see crawl history, edit and visibility controls, date sources and recheck options. Dates and full crawls can have different schedules. A limited check covers only the indicated fields. In **Proposals → Over 30 days old**, the next step accounts for saved work, publication status, source changes and expired dates. Opening a review starts or resumes a session. Browsing the queue does not.

Compare recent successful checks against public listings. The daily preview uses the same selection rules as the runner. A site admin can change the priority and limit or disable the schedule. Moderators see their assigned areas only. A disabled schedule still has a preview. The one-time `enable-daily` operation enables ten checks on an untouched default installation. Subsequent runs leave staff settings alone.

Use **Registration this week** to check public openings in the previous 36 hours and next seven days. **Limited checks** shows recent successes that examined selected fields or read only part of the page. The scope appears beside the last success even after a newer failure. A date comparison leaves the next full extraction eligible.

To audit a scheduling change, start with **Adaptive scheduling** in the aggregate queue report. Open **Work → Open date evidence** for a specific finding. The details explain when a check tries the browser first, probes the ordinary request again or uses an estimated release window. A required browser stays mandatory. The browser preference needs two complete reads and a recent unsuccessful ordinary request. An estimate needs two independent seasons with consistent release timing. A check on another listing identity or source resets the evidence for both. An estimated window can change when CampFit checks again. It never adds dates to the calendar.

The queue puts registration openings first and then reads due listings by value. A listing ranks higher the further past its own interval it is, the more often a read of its page has worked, and the less a read of it costs. The cost weight is held between half and double, and a listing's need keeps growing while it waits, so the order never drops one. **Refresh queue → Daily crawl batch** shows the three figures for each listing in the next batch. The usual intervals are one day near an opening, three days for saved or watched camps awaiting dates, seven days for other saved or undated listings, fourteen days for other public listings and thirty days for drafts. After three consecutive unchanged reads, the normal fourteen-day interval extends to twenty-one days. Two consecutive blocks, ambiguous matches, program mismatches, empty results or browser requirements of the same kind on the same URL pause automatic attempts for staff review. A different failure, a successful read or a changed source breaks the streak. Three failed reads of one page in a row pause it too, whatever went wrong each time. A page paused for how it was read, not for whether it could be reached, gets one more read after the reading rules change. The daily cap can delay a check. The first check after an opening can run early, with a two-hour minimum between attempts. Pending reviews and source problems remain visible for staff. Booking links are leads to inspect. A failed check by itself leaves publication and verification unchanged.

Use **Visibility** to hold a misleading listing until corrected. Keep useful providers with pending dates available when their remaining details are reliable. Families can follow a specific camp for the season in Saved. A date watch uses one of twenty follows and no camp save. Staff can see aggregate watch counts separately from area and search follows. The public activity panel counts actions, including repeat visits. A provider click gives no evidence that a registration was completed.

Daily refresh checks for redundant proposals, watches for dates and refreshes listings in separate batches, each capped at the configured batch size. The batch size is 5, 10 or 25 (`lib/admin/batch-sizes.ts`). The date watch can run during a review. The shorter retry job only retries transient date failures. Scheduled program checks can stage additions. Manual **resolve-reviews** and **observe-reviews** take a limit of 1–30 and no slugs. All three new operations run without a model key. Preview first. Both inspection operations read pages even during a dry run. **compare-reviews** also fetches provider pages in memory.

Use **Moved sites** to compare a redirected program with its saved listing. A reviewed rule can trigger one earlier check during a pending review after 15 minutes. The worker checks the listing identity, address, original URL and live redirect, then reads only the approved program URL. A different destination, further redirect or missing program markers stops monitoring. The Mighty Movement and Grommet rules expire on September 1, 2027 at 00:00 UTC. Before editing the listing, confirm the venue, ages and season. A monitored page does not resolve the old link, close a proposal or count as a successful full crawl.

To target **refresh**, **retry-extraction**, **retry-match**, **check-facts**, **check-dates**, **stage-dates**, **inspect-dates**, **inspect-sources**, **discover-dates** or **retry-empty**, copy the last part of each public camp URL into **camp_slugs**, separated by commas. Set **limit** at least as high as the number of unique slugs. Check the requested and selected counts in the dry run. For **check-dates** and **stage-dates**, both counts must also equal **dateOnly**. Use this operation to avoid a paid retry. A general **retry-match** can still use the model for other listings. An unknown or ineligible camp leaves its spot empty. Clear the field before choosing any other operation.

The daily worker can try **check-facts** on up to ten listings that just failed extraction. It leaves blocked requests, redirects, changed content, near-term openings and dated listings alone. A page change or expired rule needs a new comparison against the program and season. Keep individual dates on watch. A limited match clears the old failure from the active queue and preserves its history for the next full read.

After a limited read, the daily worker can bring one read forward for the facts it did not confirm (dates, ages, prices, registration status and dates, description). That read asks the model only for those facts, plus the program name and enrollment link to find the listing. It proposes nothing else, including identity, and never links or suggests a provider. It is labeled **Rechecked expired facts only** and never counts as a full crawl. The next routine full read still happens on its normal interval and always extracts. A routine or opening read that is already due reads everything and is not labeled early. Pending reviews, cooldowns and failures still hold it. Only the newest uninterrupted reads of the current website count: a read of another address ends the evidence, so switching away and back never revives an older full read. Ties or malformed history leave the ordinary interval in place, and a focused recheck never leads to another early read. The worker skips a listing whose website changed after planning and never brings forward a reviewed heading or venue reader. With `LOOKOUT_RECRAWL=1`, nothing is brought forward and the ordinary interval stands.

The crawl log records a focused read's model calls, cutoffs and output tokens, including failed attempts, so run totals stay accurate. Those entries carry the facts they asked for. They never suggest a response limit, never teach the automatic limit and never select a cutoff retry, because they used a smaller request than a full read. See [fact-rechecks.ts](../lib/admin/fact-rechecks.ts) and [fact-scope.ts](../lib/ingestion/fact-scope.ts).

**Automatic review checks** require a single untouched crawl proposal on a published listing with the same source. Feedback, notes, partial approvals, opened review sessions and changes to lists all require a person. A later staff decision counts only for a proposed field whose latest logged value still matches the listing. Identity changes, unrelated edits and automated edits block that route. The worker rechecks the decision under lock. Opening a review at the same time either protects the review or shows its closed history.

**Older review follow-up** groups work by next step. Resume staff work, handle unpublished listings separately and inspect mixed changes field by field. Only an explicitly reviewed replacement page can retire an old registration suggestion from a logged URL change. It must be the sole untouched proposal, with no original capture, no current or future proposed dates and no other fields. The proposal stays in history as skipped with the crawl ID. No values are applied.

For shared pages, compare the program heading in the crawl log with the section on the provider’s site. Lakewood names its programs Camp Galaxy, Camp Odyssey and Camp E.C.O. The directory keeps the city prefix. These [reviewed headings](../lib/ingestion/program-headings.ts) apply only to the specified URL, community, listing and slug. A missing, duplicate or combined match needs another look. If a linked guide is out of date, check the log for withheld seasonal changes. A successful match alone cannot establish new dates.

When Lakewood still advertises registration for a past summer and links an old guide, the log shows **Source check · program headings and ages only**. The crawler checks all three heading and age pairs together. A changed age range needs individual review against the quoted text. Existing grade restrictions and multiple age bands stay in place. If the layout changes, compare the headings and eligibility on the city page before retrying. A current season notice or guide restores full extraction. Never carry a past registration date into the upcoming summer.

## Private messages and provider corrections

Site admins can check **Email delivery** on the dashboard. The seven-day totals show the latest outcome for each registration alert by its last scheduled attempt. A retry replaces the previous outcome. Resend must return a message ID before CampFit counts an alert as accepted. Check the delivery event in Resend separately. The totals exclude contact requests and forwarded mail.

If Resend reports an unverified domain, confirm that the sending key belongs to the team showing the verified domain. An MX record alone cannot confirm forwarding. Check the receiving webhook and confirm delivery to the owner before advertising the address.

The [contact form](https://camp.fit/contact) stores requests from confirmed accounts in [Private requests](https://camp.fit/admin/requests) before attempting email delivery. Site admins can reply from their own mailbox and delete a resolved request. Local moderators cannot see this inbox. Check it even during mail outages. The daily notification job removes requests older than 30 days. The [correction queue](https://camp.fit/admin/changes?tab=corrections) is for listing details that local staff can review. Never copy private account requests into that queue.

A signed-in person can suggest a camp from the same form by choosing **Suggest a camp to add** and pasting its web address. The footer's **Suggest a camp** link opens the form on that topic. A suggestion lists nothing by itself. In Private requests, any message that contains a link, including a provider's new camp request, has an **Open link intake with this link** button. It opens the link intake with the link filled in. Edit the links if needed, choose the area and choose **Add camps from this link** to start it. The camps it finds become hidden drafts for review, as they do from any other intake. Delete the request once it is handled.

Several corrections can refer to the same camp. Compare each report with the provider, edit the listing separately if needed, then check the quoted report before choosing **Mark reviewed** or **Dismiss**. Each decision closes only that report. If a submission loses its response, retrying the same text and issue type in the open form reuses the report. Closing and reopening the form starts a new submission.

Configure the owner address as the production-only `CAMPFIT_FORWARD_TO` setting. The optional email copy uses `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. Inbound forwarding also requires receiving on the verified domain, a separate `RESEND_INBOUND_API_KEY` with read access to received messages, and the signing secret for an `email.received` webhook at `https://camp.fit/api/mail/inbound` in `RESEND_INBOUND_WEBHOOK_SECRET`. Keep keys and private addresses outside source control. Redeploy after configuration. After confirming delivery to the owner, set `CAMPFIT_PUBLIC_INBOX_VERIFIED=true` and redeploy to display the address. In Resend, review failed webhook deliveries and replay after fixing the cause. A repeated forward uses the same email ID for deduplication within Resend’s idempotency window.

## Initial production findings on December 12, 2026

The [directory and evidence audit](https://github.com/briananderson1222/campfit/actions/runs/49018517616) counted 292 active listings. All still carried placeholder confidence. Staff need to verify the provider, year and program before publishing enrollment information. There were no current or upcoming published sessions and 222 registration statuses were unknown.

- After 18 website corrections and the [focused retry](https://github.com/briananderson1222/campfit/actions/runs/49017735633), 62 camps had completed a crawl in the previous 30 days. The last attempt failed for 215 camps. Of the listings, 156 shared just 25 pages. The most common problem was an ambiguous match. Check for individual program pages first.
- All 60 new proposals had retrievable captures that passed the integrity and citation checks. Eighteen were partial reads. Five included schedules, six included prices and 14 included registration status. Only three included current or upcoming sessions. Changes can overlap.
- The other 179 pending proposals were over a month old. Of those, 49 lacked a reference or hash and 130 captures were unavailable. Refreshing 169 eligible reviews did not yield a complete replacement covering the previous fields. Preserve decisions and check the provider before reusing these values.
- A [dry run of all three curated sources](https://github.com/briananderson1222/campfit/actions/runs/49018277875) found one program each for Avid4 and Denver Art Museum with incomplete reads, and two on the University of Denver iD Tech page. This check wrote no discoveries.

## Follow-up on December 12, 2026

After staff review, the [directory totals](https://github.com/briananderson1222/campfit/actions/runs/49046844316) showed 202 public camps with 937 dated options across 126 listings for 2027. All public listings had provider links. Fifty-four lacked prices. All 937 sessions matched the public calendar downloads. The [evidence audit](https://github.com/briananderson1222/campfit/actions/runs/49046929610) found 44 pending changes. All 11 recent captures reproduced. Of 33 older proposals, 23 lacked a reference and ten captures were unavailable. No pending proposal had an unapplied upcoming schedule. Check the live directory for current numbers.

For booking pages, compare the date heading and each weekday’s hours with the registration page. A host can open half days separately or handle enrollment elsewhere. Keep a cutoff such as “4 years and 11 months” in the age group label and leave the numeric minimum blank. Rounding can change eligibility.

## How dates and prices appear to families

- The planning year advances in September in Denver. The directory count and **Has 2027 dates** filter use sessions starting in the displayed year. A cross-year session still appears among current dates until it ends. The calendar counts only the displayed summer weeks.
- Staff verification covers a listing and its required session details. An AI date check covers one session. It only appears while the dates, hours and label match the latest supporting observation. Changing a session or disputing the evidence removes the old check. A successful crawl alone never adds one.
- Check the [public guide](https://camp.fit/llms.txt) and [session export](https://camp.fit/llms-full.txt) when reviewing search results. The export date shows when CampFit generated the file. Only the individual checks show when a source was reviewed. The [sitemap](https://camp.fit/sitemap.xml) omits modification dates because internal crawl attempts also update the camp record.
- **Saved Camps** groups saved programs by summer week. Two sessions in the same week may run on different days or at different times. Saves do not record attendance or share plans with another account.
- A session stays on the calendar through its final day in Denver. A single date counts for that day. Staff retain past sessions. The family directory, calendar downloads and text exports omit expired sessions.
- An unverified listing without current sessions or a current or future registration window points families to the provider. A past opening date alone cannot establish that registration is still open. Explicit closures remain closed. Staff can inspect the original fields in Camp Data.
- The summer calendar lists camps with dates in its displayed weeks. A scheduled week does not guarantee a place. When there are no dates, the calendar links back to the community directory.
- Age filters use grade bounds first and age bounds when no grades are recorded. A group without either stays in the unfiltered listing. Check the exact cutoff on the provider page.
- Weekly price limits compare only weekly rates and exclude amounts equal to the selected “Under” limit. Clear the limit to see daily rates, session prices and camps without a listed price.

## Running the checks

The browser suite builds the app once in production mode under `.next/audit` and starts it with the same local settings. This keeps the test login service separate from the normal build. Finish any regular Next.js build before starting the suite because that build cleans `.next`.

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
- Hosted Google sign-in, recovery emails, Stripe checkout and billing changes require separate service checks. The local walkthrough simulates retry dispatch. Production refreshes were run separately through Actions. Check **Scheduled Crawl** for the current daily setting.
- Review the [public launch criteria](launch-readiness-bar.md) against current listings. In particular, sample live provider links, verify camp descriptions and trust labels, and set the verified-coverage target. Fixture results cannot establish live data quality.
