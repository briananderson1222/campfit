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

## Measure return visits

Parents can follow a community or a filtered search from the directory. Each account can follow 20 searches for free. Follows do not spend a camp save or earn referral credit. The initial matching IDs establish a baseline. A newly published camp or a previously unmatched listing that gains matching dates can appear as new. A change to a listing that already matched does not qualify. The current release shows results in Saved. Registration email preferences remain separate.

Use **Admin → Parent activity** to count accounts with saves, recent retained saves, follows, invitation links, qualified referrals and plans with two participating families. The dashboard does not measure deleted saves or bookings.

**Public activity** shows the last 30 days of page views, filter opens, calendar download clicks and provider clicks. Repeated views count again. These daily totals use Denver dates, expire after 90 days and do not depend on Vercel custom event support. They exclude private pages, automated browser tests and browsers that send Global Privacy Control or Do Not Track. They cannot tell you how many different people visited or returned. Keep raw searches, referral codes, emails and family attributes out of analytics.

Measure the next improvement by whether families return to review new results. Consider an optional weekly email only after verifying the sender, consent and unsubscribe flow. Deduplicate overlapping searches by stable camp ID, send nothing for an empty week and avoid child details in messages.

## Plan a week together

From **Saved → Plan together**, choose an area and enter a friend's account email. Send the private link yourself. The link works for one confirmed account and expires after seven days. If sign-in opens in another tab, reopen the invitation in the signed-in tab. Each account can host ten plans.

Each family picks possible weeks, activities and any required hours. Save choices to share them. Refresh to see the other family's updates. Mark a session **Interested** or **Attending** to keep it at the top. Confirm prices, ages, hours, registration and capacity with the provider. The plan does not reserve a place. Either family can end the plan for both, and the daily cleanup removes old plans in September. Plans use a separate invitation from the referral program and never share saved camps.

For reuse across independent sites, see [the directory package](https://github.com/kontourai/directory/tree/v0.2.0).
