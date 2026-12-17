# Colorado communities and follows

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

1. A global admin manages permissions in **Users → Edit communities**, makes cross-region ownership decisions and manages crawl schedules, email setup and account activity. Assign only the areas a moderator needs.
2. In **Directory review**, select an area and choose **View community**. Check the provider domain before creating a record. Leave existing statewide providers with their current owner. Escalate a domain conflict for geographic review. Duplicating a provider splits updates and evidence.
3. Local moderators can onboard a site, inspect the crawl preview, check sources, review corrections and publish in their areas. A manual camp begins in Drafts. Check the real city, provider link, eligibility, dates and pricing. Open the original schedule to resolve exceptions. A season range does not establish weekly attendance.
4. Publish independently of verification. An automated source observation is evidence for the date review. Only record a human attestation after a staff member checks the corresponding claim.
5. Check the public listing, calendar, invites and machine-readable feed. For an overnight program, preserve the actual venue and travel requirements. A future statewide overnight search can reference the same listing without creating another owner or duplicate sessions.

## Find and fix gaps

Open **Directory review → Season readiness** and choose the year. With multiple assigned areas, expand **Compare community coverage** to see how many published camps have dates in each area. Select a gap to open its queue. For an empty area, start with provider leads.

**Missing hours** lists public camps with at least one active session overlapping the year that lacks a start or end time. It excludes sleepaway camps and sessions with a sourced regular window. Notes that describe several tracks, enrollment-only instructions or overnight stays remain in the queue. The area counts show camps, while the queue also totals the affected sessions. Start with **Review missing hours** to jump to the first incomplete row. Check the original program and session before editing. Keep optional care separate and leave a time blank if the provider offers multiple schedules without identifying which one applies.

A supplemental hours note has a source, observation date and content hash. It does not confer staff verification. When schedules vary, search uses only hours common to the regular days. **Edit session → Withdraw hours note** removes the note from public pages and filters, records the withdrawal in decision history and preserves existing dates and staff decisions. Changing the label, times or dates also clears the note.

## Search as a family

Select a summer week to see sessions that overlap it. **Covers 9 AM–4 PM** requires one session with regular hours spanning that window. Two half days cannot qualify together. Check which days actually meet, especially in holiday weeks. A matching card links to the specific session. The search, sorting and followed searches use the whole area even when the page initially shows only 18 cards.

Age, grade and pricing records apply to the camp and can vary by session. **Lowest weekly price** sorts by the lowest listed weekly rate and puts camps without a weekly rate last. A weekly price limit excludes those camps. CampFit does not convert day rates into weekly estimates.

### Find camps nearby

Enter a Colorado ZIP on the home page for a statewide search within 10 miles. On a camp list or summer calendar choose **Near me** to adjust the radius, enter a different ZIP or request the device location once. The radius intersects the current area and other filters. Choose **Clear distance** to see camps without a usable position or follow a search. Distance is calculated in the browser. Location stays in tab memory for navigation and clears on reload.

The list starts with the closest matches. Distances are straight-line estimates. Confirm the actual drop-off address for the selected session, especially for camps with several venues. Displayed distances can use a ZIP area center at either end.

- The 527 Colorado ZIP area points in [colorado-zips.json](../lib/geo/colorado-zips.json) use the latitude and longitude of the internal point from the [2024 Census ZCTA Gazetteer](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip), rounded to five decimal places. These represent geographic areas and omit some mailing codes.
- The 63 [venue estimates](../lib/geo/venue-points.json) come from the [Census Geocoder](https://geocoding.geo.census.gov/geocoder/) public address ranges, checked December 16, 2026. Only public camp street addresses with a single matching Colorado municipality were included. Match the complete lowercased city and listed address when maintaining this table. An address change stops matching the old entry. Keep material about families and searches out of this table.
- Use listing coordinates first, then a matching street estimate, then a Colorado venue ZIP. A city alone cannot qualify. Only the point and its precision are added to browse results.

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
