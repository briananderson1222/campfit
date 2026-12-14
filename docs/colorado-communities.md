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

**Missing hours** lists public camps with at least one active session overlapping the year that lacks a start or end time. It excludes sleepaway camps. The area counts show camps, while the queue also totals the affected sessions. Start with **Review missing hours** to jump to the first incomplete row. Check the original program and session before editing. Keep optional care separate and leave a time blank if the provider offers multiple schedules without identifying which one applies.

## Search as a family

Select a summer week to see sessions that overlap it. **Covers 9 AM–4 PM** requires one session with regular hours spanning that window. Two half days cannot qualify together. Check which days actually meet, especially in holiday weeks. A matching card links to the specific session. The search, sorting and followed searches use the whole area even when the page initially shows only 18 cards.

Age, grade and pricing records apply to the camp and can vary by session. **Lowest weekly price** sorts by the lowest listed weekly rate and puts camps without a weekly rate last. A weekly price limit excludes those camps. CampFit does not convert day rates into weekly estimates.

## Measure activity

Parents can follow a community or a filtered search from the directory. Each account can follow 20 searches for free. Follows do not spend a camp save or earn referral credit. The initial matching IDs establish a baseline. A newly published camp or a previously unmatched listing that gains matching dates can appear as new. A change to a listing that already matched does not qualify. The current release shows results in Saved. Registration email preferences remain separate.

Use **Admin → Parent activity** to count accounts with saves, recent retained saves, follows, invitation links, qualified referrals and plans with two participating families. The dashboard does not measure deleted saves or bookings.

In **Public activity**, choose today, the last 7 days or the last 30 days. Each period includes today in Denver. The counts cover page views, filter opens, calendar download clicks and provider clicks. Repeated views count again. These daily totals expire after 90 days and do not depend on Vercel custom event support. They exclude private pages, automated browser tests and browsers that send Global Privacy Control or Do Not Track. They cannot tell you how many different people visited or returned. Keep raw searches, referral codes, emails and family attributes out of analytics.

Measure the next improvement by whether families return to review new results. Consider an optional weekly email only after verifying the sender, consent and unsubscribe flow. Deduplicate overlapping searches by stable camp ID, send nothing for an empty week and avoid child details in messages.

## Plan a week together

From **Saved → Plan together**, choose an area and enter a friend's account email. Send the private link yourself. The link works for one confirmed account and expires after seven days. If sign-in opens in another tab, reopen the invitation in the signed-in tab. Each account can host ten plans.

Each family picks possible weeks, activities and any required hours. Save choices to share them. Refresh to see the other family's updates. Mark a session **Interested** or **Attending** to keep it at the top. Confirm prices, ages, hours, registration and capacity with the provider. The plan does not reserve a place. Either family can end the plan for both, and the daily cleanup removes old plans in September. Plans use a separate invitation from the referral program and never share saved camps.

For reuse across independent sites, see [the directory package](https://github.com/kontourai/directory/tree/v0.2.0).
