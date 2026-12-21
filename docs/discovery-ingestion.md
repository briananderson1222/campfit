# Provider discovery — Denver-metro candidate queue (I22 / #52)

Status: **NEW** intake step. Discovery finds *new providers* for the Denver
metro and lands them as candidates in a human review queue. It is the
ingestion-side complement to the traverse crawl pipeline
([`docs/traverse-ingestion.md`](./traverse-ingestion.md)): traverse extracts
camp *fields* for providers that already exist; discovery finds the providers in
the first place. A discovered provider, once a human approves the candidate,
becomes a real `Provider` row that the crawl pipeline then picks up (the
"feeds #50 / I20" edge).

Each source is scoped to one community, a hard boundary. The default source and
the manual workflow stay on Denver. Auto-onboarding without review is an explicit
non-goal.

## Pipeline

```
lib/ingestion/discovery/sources/*         — a DiscoverySource yields raw candidates + provenance
        │
        ▼
lib/ingestion/discovery/denver-metro.ts   — Denver-metro boundary filter (out-of-metro excluded)
        │
        ▼
lib/ingestion/discovery/dedupe.ts         — classify vs onboarded Providers + queued candidates
        │                                     (exact → skip; near → surface "possible duplicate of X")
        ▼
lib/ingestion/discovery/candidate-repository.ts — enqueueCandidate() into "ProviderCandidate"
        │
        ▼
human review → approveProviderCandidate() — the ONLY path that creates a Provider
```

- **`sources/denver-rec-centers.ts`** — the shipped source: a curated seed of
  Denver-metro rec-center / municipal / school-district program providers
  (`data/discovery/denver-rec-centers.json`). This is the "curated seed query"
  flavor named in the issue's thinnest slice — deterministic and key-free so the
  job is reproducible in CI with no network/model dependency. A live-page source
  (a rec-center program-listing SPA needing fetch+extraction; issue I23)
  implements the same `DiscoverySource` interface and can drive the traverse
  pipeline inside its own `discover()`; nothing downstream changes.
- **`denver-metro.ts`** — a curated allowlist of Denver-Aurora-Lakewood MSA
  municipalities. Boulder County is intentionally excluded (separate MSA).
- **`dedupe.ts`** — normalized name (`&`→`and`, punctuation-stripped) + website
  domain matching. Exact match against an onboarded provider OR an already-queued
  candidate → skipped. High name similarity (Dice ≥ 0.8) to an onboarded provider
  → queued with a `possibleDuplicateOf` pointer for a human to adjudicate (never
  auto-merged).
- **`candidate-repository.ts`** — the `ProviderCandidate` queue. `enqueueCandidate`
  never creates a Provider; `approveProviderCandidate` (transactional, row-locked,
  single-use) is the only path that does.

### Denver camp programs

The optional `denver-camp-programs` source uses [seven provider program pages](../data/discovery/denver-camp-programs.json) checked directly after comparing the Denver directory with CampUp on December 16, 2026. Silicon STEM Academy and SNÖBAHN each have multiple locations. Check individual venues before creating camps. CSU Spur has an interest form for 2027 and older examples. Wings Over the Rockies and Club Greenwood describe programs without confirmed 2027 dates. Never carry last year’s dates into this season.

Run `pnpm discover --source denver-camp-programs --dry-run` to preview duplicate checks. Omit `--dry-run` to send eligible leads to staff review. This source is independent of the default municipal seed. It creates no published listing or provider approval.

### Denver camp referrals

The independent [referral list](../data/discovery/denver-camp-referrals.json) keeps related programs together under one provider. Staff see the source notes in Directory → Providers. The notes do not populate listing fields or schedules.

For Chabad Denver North, check these programs separately.

- [Mile High CGI winter camp](https://www.chabaddenvernorth.com/wintercamp) lists December 21–25 without a year. Confirm the year and location before adding sessions.
- [Mile High CGI summer camp](https://www.chabaddenvernorth.com/camp) links to a registration form and a 2026 handbook. The handbook says ages 5–11 while the page and form say 5–12. The summer pricing and venue need fresh confirmation for 2027.
- [Alef Academy](https://www.alef.academy/) is a division of Chabad Denver North. Its [school calendar](https://www.alef.academy/school-calendar) shows Camp Alef beginning June 2 and ending August 11, 2027. June 11, June 18 and July 5 are closed. Verify individual sessions and whether enrollment is open to other families.

### Albuquerque and Austin camp programs

Two opt-in sources list official camp pages checked December 20–21, 2026 in [Albuquerque](../data/discovery/albuquerque-camp-programs.json) (`albuquerque-camp-programs`) and [Austin](../data/discovery/austin-camp-programs.json) (`austin-camp-programs`). Each mixes free or low-cost city, YMCA and Boys & Girls Clubs programs with school, museum, STEM, arts and nature camps. Leads go to that area's review queue only. The notes on each lead are for staff and never become listing fields, schedules or prices. Many pages still show 2026. Never carry those dates or fees into 2027.

Run `pnpm discover --source albuquerque-camp-programs --offline` to preview without a database. It checks the area boundary and duplicates within the file, and prints the same report each time. It cannot see existing providers, camps or past decisions. Run `--dry-run` against the database for that check, and omit both flags to queue leads for review. Neither source is allowed in the manual workflow.

Programs whose pages already give 2027 details are prepared as drafts in `data/sessions/<area>-2027.json`, each tied to its lead. See [2027 session drafts](session-drafts.md) for the format, checks and staff steps. Those files hold the sourced dates, hours, prices and caveats; this page does not repeat them (for example, Ballet Austin's Junior Summer Intensive is June 7–18, 2027 at $1,345 for the two weeks).

The latest Albuquerque additions include two Nike swim sessions at UNM. Staff can review UNM Lobo Athletics, SOL Forest School and the Tuskegee Airmen chapter in **Drafts → Leads**. The Austin additions include Camp Invention, Nike Sports Camps, Longhorns, Real Madrid, Arsenal and Bee Cave Arts.

Albuquerque at a glance

- **Dated 2027 sessions:** Albuquerque Academy Think Summer (one six-week session, closure dates to be announced), Sandia Prep SummerPrep and Main Stage musicals, Championship Basketball Academy, Camp Invention (two Rio Rancho schools and Saint Therese), Learners Chess, BioPark spring break, and the Real Madrid Foundation (June 7–11, Kraemer Fields) and Arsenal (July 26–30, venue TBD, camp kit extra) soccer camps, plus January 4 school-day-off camps at Explora, the Nuclear Museum and the JCC, and Explora's January 18 and February 15 days.
- **Dates pending:** [Rock 101 Summer Sessions](https://www.rock101nm.com/summer-session-details) (Young Guns, Old School) and [Summer FreeBirds](https://www.rock101nm.com/summer-free-birds) say the 2027 line-up is coming soon. Camp BioPark summer, City community center spring break, Stone Age spring break climbing camp, UNM Children's Campus and Redwood Literacy are also waiting on dates.
- **Lead only, recheck for 2027:** arts and music pages that show 2026 or no year (NDI New Mexico, Harwood Art Center, Flamenco Works, Albuquerque Youth Symphony, Canvas and Coffee, New Mexico Young Actors, Stitchology), sports and recreation leads (New Mexico United, Isotopes clinics, gyms, rinks and horse camps), UNM RAD Camp and the UNM Engineering and Computing Summer Academy, and the YMCA, Boys & Girls Clubs, Keshet, Rio Grande Nature Center and Natural History Museum. Cottonwood Gulch lists 2027 treks but runs them outside the metro, and Ultimate Ninja's camp dates give no year, so both stay leads.

Austin at a glance (run `npx tsx scripts/session-drafts.ts` for current counts):

- **Dated 2027 sessions:** city camps at the MACC and Carver Museum; YMCA summer and spring break (March 15–19) at the Y centers and Camp Moody, and Camp Twin Lakes overnight; Sunshine Camps at Zilker; Earth Native's four nature camps (three at McKinney Falls, Mission Wild in Georgetown); UTeach's week-long camps and three five-week academy camps (June 14–July 22, no camp June 21 or June 28–July 1); Ballet Austin, Film Camp, Paramount Theatre, Texas Arts Project, Rock Camp ATX, Art Barn ATX and Cordovan Art School's five studios; Griffin School (June 7–11); Camp Doublecreek, Camp El Ranchito, Barça Academy (Round Rock) and Camp Fire's Camp Balcones; Shalom Austin spring break days; and Camp ¡Vámonos! on January 4.
- **Dates pending:** Girlstart, Creative Action, The Contemporary Austin, St. Andrew's, Austin Bat Cave, Austin Playhouse, Texas Climbing Adventures, Steve & Kate's and Kidventure. Each page says 2027 details are coming; none has a session until it lists dates.
- **Lead only, recheck for 2027:** Boys & Girls Clubs, Thinkery, Mad Science, Coding with Kids, Snapology, Brentwood Christian, kidsActing, Austin Yacht Club, Avila Soccer, Austin Bouldering Project, Camp 512, ATX Kids Club, Round Rock Parks and Recreation, Austin Zoo and Jump! Gymnastics. Their pages show 2026, no year or no camp dates.

A venue address or ZIP is set only where a 2027 page or the provider's own location page gives it. For example, Sunshine Camps uses the co-located Zilker Lodge address from its own pages. Steve & Kate's venue is shown only beside 2026 details, so it stays in the staff note. Texas Climbing Adventures keeps only the 78704 ZIP, because its page and Wheatsville's own site give different street numbers for the pickup point. Venues with several possible sites (Y centers, Creative Action, The Contemporary Austin) have no address. School of Rock refused automated requests and is left out.

City programs on cabq.gov (community centers, Camp BioPark, BioPark spring break) are drafted under the one City lead, because each lead needs its own domain. These pages could not be checked and are left out: ZACH Theatre camps (the page redirects to a ticketing session), Bernalillo County community centers, School of Rock, VSA North Fourth, Studio of Ballet Arts, Bosque School and Manzano Day School (all refused automated requests), and Lady Bird Johnson Wildflower Center (says it is not hosting children's camp).

### Manual intake on main

In the directory refresh workflow, choose `provider-leads` and specify either `denver-camp-referrals` (limit 1) or `denver-camp-programs` (limit 7). The limit must match the full selected file. Preview with `dry_run=true` before dispatching with `dry_run=false` on the same main revision. Only aggregate counts appear in public logs. The job uses the existing queue and does not crawl sites, invoke a model, approve providers or publish camps. Both curated sources skip matches with past decisions, archived providers and existing camp sites.

## Running it

```sh
npm run discover           # run the default source, write candidates to the queue
npm run discover:dry        # classify + report, write nothing
npx tsx scripts/discover.ts --source denver-rec-centers
npx tsx scripts/discover.ts --source austin-camp-programs --offline  # no database
```

Except with `--offline`, the job reads the `Provider` table + existing queue to dedupe (even in dry-run)
and creates the `ProviderCandidate` table on first run via
`ensureProviderCandidateSchema()` (idempotent) if the additive migration has not
been applied yet.

## Schema / migration

`prisma/migrations/013_provider_candidates.sql` is **additive** — one new
self-contained `ProviderCandidate` table, no foreign keys into existing models.
It is not yet wired into `scripts/test-db-reset.ts`'s `SCHEMA_FILES` (that file
was being modified on a concurrent branch); the CLI and the integration test
provision the table at runtime via the identical `ensureProviderCandidateSchema`
DDL. After merge, append the migration to `SCHEMA_FILES` ordered after 012.

## Tests

- `tests/integration/provider-discovery.test.ts` (vitest, throwaway Postgres) —
  AC1 metro boundary, AC2 dedupe (re-run idempotency, domain match, name match,
  near-duplicate surfacing, intra-run dedupe), AC3 approval gate (no Provider
  without approval; single-use approve; reject), AC4 provenance.
- `tests/unit/area-discovery-sources.test.ts` — the Albuquerque and Austin leads
  (area, distinct domains, notes without prices) and the offline dry run
  (no database, same report each time, refuses to write).

## Multi-city providers

For a provider operating in several communities, open **Providers → Add branch** on the existing record. Choose the new community and enter the provider’s local page on the same domain. Only global admins can add branches. Restore an archived branch before reusing it.

- Each branch has its own camps, contact details, access, proposals and reviews. An admin or moderator can switch between their assigned branches using the community links.
- The provider’s normalized website domain groups branches. Shared booking sites and social profiles cannot establish a branch. Website edits and proposals cannot move a provider onto an occupied domain.
- Discovery and link intake match the local branch first. If the only match belongs to another community, ask an admin to add a branch.

## Links handed over by staff

Staff can hand CampFit links to camps and providers it does not list yet. See [Add camps from links](admin-launch-audit.md#add-camps-from-links) for the staff steps.

`POST /api/admin/crawl/onboard-url` reads one link with `discoverPrograms` ([discover-programs.ts](../lib/admin/discover-programs.ts)). It asks the model three things: who runs the page, whether the whole page is about one camp, and which separately registered camps it lists ([discovery-schema.ts](../lib/ingestion/discovery-schema.ts), `INTAKE_TARGET_SCHEMA`). A listing that comes back short is read once more, with the retry model when Crawl settings name one, and both answers are kept. Camps are saved as drafts under the provider that owns the domain, then crawled.

Each link is recorded in `LinkIntake` (migration 045) with its outcome. `GET` on the same route returns recent links and how each drafted camp's first crawl went. Ask CampFit reads the same record for its **Added links** report.

A link to a PDF is read as a page. [pdf-page.ts](../lib/ingestion/pdf-page.ts) turns the PDF's text into HTML at fetch time, for intake and for every later crawl of a listing that has the PDF as its website or as one of its further pages. Text on one line is one row. Where lines share column positions, each row is written with every column, empty ones included, so a price grid still says which sessions a program runs. A grid with section headings is written a section at a time under the rows that name its columns, so it can be read in parts. The stored snapshot is that HTML, and quotes are checked against it as for any page. A PDF grid is usually one camp's schedule, not a list of camps, so handing one to link intake drafts nothing and says to add it to that camp's source pages. A crawl of a listing whose page is headed for that camp, by its title or main heading, then reads every row as a way to attend the one camp: the sessions the rows run in become one session list, and each fee is named for its row ([traverse-recrawl-adapter.ts](../lib/ingestion/traverse-recrawl-adapter.ts), `combineOptions`). A PDF over 8 MB or 12 pages is not read past that.

A link to a file with no text (an image, a scanned PDF, a spreadsheet, a download) is never sent to the model. The same fetch wrapper answers it as HTTP 415 with no body, before anything is stored. Link intake says the link is a file with no text, and a crawl fails as **File with no text** (`NOT_TEXT`, [crawl-error-kind.ts](../lib/admin/crawl-error-kind.ts)) and is not retried on its own. Staff open the file and add its text or a screenshot as a source on the camp, where the screenshot is read in the browser and checked by the person before any fact is taken from it.

The model never fetches a link. CampFit fetches, obeying each site's robots rules. A link the site closes to crawlers is refused with that reason. Hosts serve each site at a second address of their own, such as `camp.wpenginepowered.com`, and close that copy to crawlers; the message then says to use the same link on the camp's own address.

A link the website cannot read without a browser is recorded as `queued`. `scripts/intake-links.ts` reads waiting links with Chromium during the daily refresh, or on demand with the `links` operation in the directory refresh workflow. Public logs show counts only.

A crawl started from the website for a camp whose provider needs a browser (`requiresRender`) is queued in `"BrowserCrawl"` ([browser-crawl.ts](../lib/admin/browser-crawl.ts)) rather than refused: the camp page's crawl button, a review's Recrawl, the bulk crawl, a provider's crawl and the admin chat all hand those camps over, and the bulk crawl reads the rest itself. The **Browser crawls** workflow ([browser-crawls.yml](../.github/workflows/browser-crawls.yml)) reads waiting requests with Chromium (`scripts/browser-crawls.ts`). The website starts it at once when Vercel has `GITHUB_DISPATCH_TOKEN` (a fine-grained token for this repository with Actions read and write); otherwise the workflow's ten-minute check finds the request, after a single database query when nothing waits. The button that asked follows the request until its crawl run starts and then follows the run. A request a stopped crawler took is offered again after 45 minutes. Public logs show counts only.

## A camp read from several pages

A camp's facts are often spread out: what the camp is on one page, its dates and rates on another, its price grid in a PDF. A listing has one main page (`Camp.websiteUrl`) and up to three more (`Camp.morePages`, migration 054), which staff add in the camp editor under **Source pages**. What may be entered is checked by [more-pages-input.ts](../lib/admin/more-pages-input.ts): full http or https addresses, none of them the main page.

A crawl reads the pages as one record ([source-pages.ts](../lib/ingestion/source-pages.ts)). Each further page is fetched under the same rules as the main page (robots, the egress guard, PDF reading) and placed at the end of the main page's HTML, in a section that opens with the line “Source page 2 for this listing”. That combined page is the stored snapshot. So every quote is still checked against the stored text, a reviewer still sees the words around each value, and an unchanged listing is still recognised by its text; a listing with further pages is compared by text only, because no single request can say all of its pages are unchanged. If any page cannot be fetched, nothing is read and the crawl fails with that page named: a list read from some of the pages would replace what the others gave.

The model reads one page at a time ([pages-apart.ts](../lib/ingestion/pages-apart.ts)). A part of the text that holds the end of one page and the start of the next is asked as separate questions, and the answers are joined. Read together, a model joins a session on the dates page to a program on the main page; read alone, the same dates page gives every session with its fee.

Each page is then asked the question a single page is asked: which of these programs is this camp ([traverse-recrawl-adapter.ts](../lib/ingestion/traverse-recrawl-adapter.ts), `selectAcrossPages`). What the main page says about the camp stands, including what kind of camp it is, and a further page fills in what it leaves out. A list (sessions, prices, age groups) is never mixed: it is taken whole from one page, and a page staff added comes before the main page. Each proposed field carries the page its quote sits on (`FieldDiff.sourceUrl`), which review shows and approval stores in `Camp.fieldSources`. The crawl log says when a page gave nothing, when its programs could not be matched to the camp, and when another page's list was left out. Sessions or prices approved from a further page are not replaced by the main page's on a read where that page gave none. On a page of named sessions (“Session 1A”, “Session 1B”), a fee read under only some of them is a short list and is held back with a note (`combineOwnPageItems`): approving a fee list replaces the listing's fees.

The year of a date with none on its own line is settled on the date's own page ([session-year.ts](../lib/ingestion/session-year.ts)): a year on the main page neither gives nor blocks the year of a date on the dates page.

When a page gives no sessions and links to a page named for dates or rates, the crawl log names that link and says to add it to the camp's pages.

A listing with further pages keeps this reader when `LOOKOUT_RECRAWL=1`; Lookout watches one address per listing.

## A crawl started from the website has a time limit

The website's crawl routes are stopped at five minutes wherever they are. A dense page can be read up to three times (once, once more with the largest answer, then in parts), which is more than that. A run that was cut off mid-read stayed "running", and the listings after it were never explained.

Those routes now tell the crawl when it must be done (`CrawlOptions.finishBy`, [crawl-pipeline.ts](../lib/ingestion/crawl-pipeline.ts)). No listing and no further pass over a page is started without time to finish, a read's own deadline is cut to what is left, and each listing the run did not reach is logged as **Not reached** (`NOT_ATTEMPTED`) with the instruction to crawl it again. The daily refresh on the workflow runner has no such limit and reads everything.

## A page saved under an earlier year's address

Providers publish each summer on its own page: `/summer-camps-2025`, then `/summer-camps-2027`. A listing keeps the address it was given. When that address names one earlier year in its path, a crawl asks once for the same address with this season's year ([season-page.ts](../lib/ingestion/season-page.ts)), under the rules of any page. If the site has it and the page's own title or main heading states this season's year, the crawl log names it and says to set it as the camp's website. Nothing is read from it, and the listing's address is never changed by a crawl.

## Registration status from the camp's website

While registration is open, a camp's page is read every 3 to 7 days, depending on how soon its first session starts. A read that finds a new status (full, waitlist, closed, open or coming soon) leaves it in a review. An open review normally stops scheduled reads, but this one gets one more read a day later. If that read shows the same status, CampFit applies it the way a reviewer would: the quote is checked against the saved page, the season check and the 30-day protection of reviewer approvals apply, and the change history credits `campfit-camp-website` with a note naming the two reads. If the reads disagree, or someone has started the review, it waits for a person. The camp page tells families when CampFit last saw that status on the camp's website (`lib/admin/registration-confirm.ts`, `REGISTRATION_TO_CONFIRM_SQL`).
