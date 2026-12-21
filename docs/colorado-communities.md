# Communities and follows

## Assign responsibility

Use a day-camp commute as the starting point for a local directory. Keep the program's physical city on each listing. A staff area owns the provider and its programs. A city can appear in search results for an area where a provider runs a program. Review ambiguous locations before publishing.

| Area | Starting coverage |
| --- | --- |
| Denver | Existing metro area including Aurora and Lakewood |
| Boulder | Boulder, Longmont, Louisville and nearby towns |
| Northern Colorado | Fort Collins, Loveland and Greeley |
| Pikes Peak | Colorado Springs, Manitou Springs and Monument |
| Yampa Valley | Steamboat Springs, Hayden and Oak Creek |
| Summit County | Frisco, Dillon, Breckenridge and Keystone |
| Pueblo | Pueblo and Pueblo West |
| Grand Valley | Grand Junction, Fruita and Palisade |
| Durango | Durango, Bayfield and Ignacio |
| Telluride | Telluride and Mountain Village |

The area configuration is in `lib/communities.ts`. Empty areas can receive moderator assignments and provider leads. Public browsing starts with the first published listing. Test actual travel times and parent search patterns before splitting the larger regions further.

### Pilot directories outside Colorado

| Directory | State | Time zone | Search aliases |
| --- | --- | --- | --- |
| Albuquerque | NM | Mountain (`America/Denver`) | abq |
| Austin | TX | Central (`America/Chicago`) | atx |

Each pilot is its own directory at `/c/albuquerque` or `/c/austin`. **All Colorado**, its counts, city filters, follows, calendar, compare and family plans cover only Colorado communities. Every other community, including one not yet configured, counts as Colorado. Staff can assign a pilot, add leads and create drafts before it has listings. Families see it on the home page, sitemap and feeds only after its first published listing. Until then a pilot ZIP on the home page reads "coming soon", with no link to Colorado.

A listing without a recorded state uses its directory's state for drive-time links, event markup and date-page checks.

### Home page

States and communities are configured once in `lib/communities.ts` (`states`, `areas`, `pilots`). The home page groups live communities by state and hides any state or community without published listings. When more than one state is live, a row of state tiles sits under the search box. Each tile opens its statewide directory if the state has one, otherwise its only community, otherwise its section. Colorado's section starts with **All Colorado**. New Mexico and Texas list only their communities, never a statewide view. One search box covers cities, states by code or name ("tx", "New Mexico"), aliases ("abq", "atx"), a place with its state ("Austin, TX") and ZIP codes. **Explore all Colorado** appears only when the search found something in Colorado, or nothing at all.

1. A global admin manages permissions in **Users → Edit communities**, makes cross-region ownership decisions and manages crawl schedules, email setup and account activity. Assign only the areas a moderator needs.
2. In **Camps → View → Public camps**, select an area. Check the provider domain before creating a record. Leave existing statewide providers with their current owner. If the same provider serves several communities, a global admin can [add a local branch](discovery-ingestion.md#multi-city-providers).
3. Local moderators can onboard a site, inspect the crawl preview, check sources, review corrections and publish in their areas. A manual camp begins in Drafts. Check the real city, provider link, eligibility, dates and pricing. Open the original schedule to resolve exceptions. A season range does not establish weekly attendance.
4. Publish independently of verification. An automated source observation is evidence for the date review. Only record a human attestation after a staff member checks the corresponding claim.
5. Check the public listing, calendar, invites and machine-readable feed. For an overnight program, preserve the actual venue and travel requirements. A future statewide overnight search can reference the same listing without creating another owner or duplicate sessions.

### Signed-in home page

Anonymous visitors see the shared page. A signed-in parent also sees up to three compact groups between the search box and the state tiles. They disappear while typing a search. Nothing redirects, filters or opens on its own.

- **Your areas**: each live area or statewide search the parent follows, once, most recent first. Camp follows add their area. Areas without published listings are left out. The server reads only the signed-in account's follows (`followShortcutRows`), without matching camps.
- **Nearby camps**: **Save a home ZIP for nearby camps** stores the ZIP in this browser's local storage, under the account ID, only after **Save** (`lib/home-zip.ts`). It is never sent to CampFit or put in a URL. The button opens the ZIP's directory and passes the distance in tab memory, as the home page ZIP search does. **Change** and **Remove** are always available. If the browser refuses the removal, the page says so. A ZIP in a directory without listings reads "coming soon".
- **Continue exploring**: up to four searches, starting with recent ones from this tab and then followed ones. A signed-in parent's chosen filters become a recent search 1.5 seconds after a change, in session storage under the account ID (`lib/recent-searches.ts`). Each recent search holds only the area and known structured filters: never typed text, a distance, a ZIP or a camp. Malformed stored values are dropped. **Clear recent** removes them, and so does signing out, for every account in the tab. **Manage followed** opens Saved. A recent link reopens the area with `#recent-search` and restores its filters from its own slot, without showing it as followed or starting a follow. It can reopen **schedule pending**, which a follow still cannot select.

These groups hide as soon as the browser session no longer matches the account that rendered the page. That covers a sign-out or account switch in another tab, a return to the tab, and a page shown again from the back button. On the personalized page, a small **Explore other areas** heading sits above the state tiles.

## Find and fix gaps

Open **Camps → View → Public camps** and choose the year. With multiple assigned areas, expand **Compare community coverage** to see how many published camps have dates in each area. Select a gap to open its queue. For an empty area, start with provider leads.

**Missing hours** lists public camps with at least one active session overlapping the year that lacks a start or end time. It excludes sleepaway camps and sessions with a sourced regular window. Notes that describe several tracks, enrollment-only instructions or overnight stays remain in the queue. The area counts show camps, while the queue also totals the affected sessions. Start with **Review missing hours** to jump to the first incomplete row. Check the original program and session before editing. Keep optional care separate and leave a time blank if the provider offers multiple schedules without identifying which one applies.

A supplemental hours note has a source, observation date and content hash. It does not confer staff verification. When schedules vary, search uses only hours common to the regular days. **Edit session → Withdraw hours note** removes the note from public pages and filters, records the withdrawal in decision history and preserves existing dates and staff decisions. Changing the label, times or dates also clears the note.

## Search as a family

Select a summer week to see sessions that overlap it. **Covers 9 AM–4 PM** requires one session with regular hours spanning that window. Two half days cannot qualify together. Check which days actually meet, especially in holiday weeks. A matching card links to the specific session. The search, sorting and followed searches use the whole area even when the page initially shows only 18 cards.

Age, grade and pricing records apply to the camp and can vary by session. **Lowest weekly price** sorts by the lowest listed weekly rate and puts camps without a weekly rate last. A weekly price limit excludes those camps. CampFit does not convert day rates into weekly estimates.

### Find camps nearby

Enter a ZIP on the home page to search within 10 miles. A Colorado ZIP searches all of Colorado. An Albuquerque or Austin ZIP searches only that pilot directory.

The locate button inside the home search field (**Camps near my location**) asks for the device location only when tapped. It opens the directory around the nearest supported ZIP area center within 25 miles (`nearestCommunity`) with a 10-mile radius. It never picks a market farther away. If location is off or unsupported, the position is outside every supported area, or the area has no published camps yet, a short message appears and the ZIP search keeps focus. Typing cancels a pending request, so a late answer never replaces a newer search.

On a camp list or summer calendar, the same button sits beside **Filters** and applies the device location to the current area, keeping your other filters and radius. A position outside the area, or a location that is off, shows a message with **Enter a ZIP**, which opens Filters at the ZIP field. **ZIP code** and **Distance** come first in Filters, with a local example ZIP (80206, 87102 or 78701). **Apply** uses a ZIP without asking for the device location. A ZIP from another market gets a hint instead of an empty list. Typing a ZIP cancels a pending location request. Changing **Distance** updates an active distance at once. An active distance counts as one filter and shows as one compact chip below the search bar. Tap it to jump to the ZIP field in Filters, or tap ✕ (**Clear distance**) to see camps without a usable position or follow a search. The list sorts nearest first. Distance is calculated in the browser. The device position is never put in a URL, analytics, storage or history. It stays in tab memory for navigation and clears on reload.

The list starts with the closest matches. Distances are straight-line estimates. Confirm the actual drop-off address for the selected session, especially for camps with several venues. Displayed distances can use a ZIP area center at either end.

- The 527 Colorado ZIP area points in [colorado-zips.json](../lib/geo/colorado-zips.json) use the latitude and longitude of the internal point from the [2024 Census ZCTA Gazetteer](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip), rounded to five decimal places. These represent geographic areas and omit some mailing codes.
- The 63 [venue estimates](../lib/geo/venue-points.json) come from the [Census Geocoder](https://geocoding.geo.census.gov/geocoder/) public address ranges, checked December 16, 2026. Only public camp street addresses with a single matching Colorado municipality were included. Match the complete lowercased city and listed address when maintaining this table. An address change stops matching the old entry. Keep material about families and searches out of this table.
- Pilot ZIP points are described in [zip-areas.md](../lib/geo/zip-areas.md).
- Use listing coordinates first, then a matching street estimate, then a venue ZIP in the listing's state. A city alone cannot qualify. Only the point and its precision are added to browse results.

## Measure activity

Parents can follow a community or a filtered search from the directory. Each account can follow 20 searches for free. Follows do not spend a camp save or earn referral credit. The initial matching IDs establish a baseline. A newly published camp or a previously unmatched listing that gains matching dates can appear as new. A change to a listing that already matched does not qualify. New matches appear in Saved. Registration email preferences remain separate.

Use **Admin → Parent activity** to count accounts with saves, recent retained saves, follows, invitation links, qualified referrals and plans with two participating families. The dashboard does not measure deleted saves or bookings.

In **Public activity**, choose today, the last 7 days or the last 30 days. Each period includes today in Denver. The counts cover page views, filter opens, searches with and without matches, session clicks, completed saves, calendar download clicks and provider clicks. A directory or calendar search counts after 900 ms without a change. Sorting and loading more results do not count as searches. Repeated views count again. These daily totals expire after 90 days and do not depend on Vercel custom event support. They exclude private pages, automated browser tests and browsers that send Global Privacy Control or Do Not Track. They cannot tell you how many different people visited or returned. Keep raw searches, referral codes, emails and family attributes out of analytics.

## Weekly matches

A confirmed account with a followed search can opt into a weekly email from **Saved → Following** once the sender is verified. Keep `CAMPFIT_DIGEST_SENDER_VERIFIED` off until Resend confirms the sender in the team that owns the sending key. The daily notification job skips empty results, counts each new camp once across overlapping searches and records the provider’s acceptance separately from attempts. An accepted request does not confirm inbox delivery.

The message contains a count and links to Saved and unsubscribe. The unsubscribe link opens a confirmation page, and mail clients can use one-click POST. Stopping the digest preserves registration reminders and follows. Removing the last follow also stops weekly email.

## Plan privately

Use **Saved → Summer plan** to pick individual sessions and compare weeks. The five bars show which weekdays fall within selected dates. They cannot account for holidays, partial days or closures. A possible overlap means dates intersect and the recorded hours do not rule out a conflict. The estimate counts each session once for one camper and shows how many have no usable price. Check eligibility and additional fees with the provider.

Choose **Export planned sessions** for only the selected dates, or **Export all saved sessions** for the entire shortlist. Removing a save also removes its picks. **Suggest camps like my saves** looks for another camp in the same area with a matching activity and type, skips potential conflicts and excludes full, closed and waitlisted camps. A match does not guarantee availability or eligibility.

## Plan a week together

From **Saved → Plan together**, choose an area and enter a friend's account email. Send the private link yourself. The link works for one confirmed account and expires after seven days. If sign-in opens in another tab, reopen the invitation in the signed-in tab. Each account can host ten plans.

Each family picks possible weeks, activities and any required hours. Save choices to share them. Refresh to see the other family's updates. Mark a session **Interested** or **Attending** to keep it at the top. Confirm prices, ages, hours, registration and capacity with the provider. The plan does not reserve a place. Either family can end the plan for both, and the daily cleanup removes old plans in September. Plans use a separate invitation from the referral program and never share saved camps.

For reuse across independent sites, see [the directory package](https://github.com/kontourai/directory/tree/v0.2.0).
