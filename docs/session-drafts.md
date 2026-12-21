# 2027 session drafts for pilot areas

Albuquerque and Austin listings come from `data/sessions/albuquerque-2027.json` and `data/sessions/austin-2027.json`, checked on official provider pages. Staff create them as private drafts through the same gate as Denver's aftercare drafts (`lib/admin/aftercare-drafts.ts`):

1. Run discovery for the area (`npx tsx scripts/discover.ts --source austin-camp-programs`). On **Drafts → Leads**, a lead with prepared programs shows "2027 sessions · N program drafts prepared".
2. Approve that lead. A draft is offered only when the approved lead and the provider match the draft's `provider` and `site` exactly, the lead's area matches the provider's area, and the lead came from that area's list (`<area>-camp-programs`).
3. On the provider page, open **2027 session drafts**, check the program against its links, tick the confirmation and create it.

Each program becomes its own listing in one transaction: the camp, its sessions, each session's own price, and its age and grade range. A session that the source lists for particular grades also records those grades, so a kindergartner matches only the courses for kindergarten. A listing is `DRAFT` and `PLACEHOLDER`, with registration status `UNKNOWN` and no verification date. Notes record the check date, the staff caveats and the schedule link. Publishing and verifying stay with staff review.

A listing with dates pending is created the same way, with no sessions or prices. The staff preview shows "2027 dates pending", and its notes ask staff to add sessions once the provider lists them. The confirmation asks staff only to check the program and its location.

A draft is not offered or created again once a listing with its slug or name exists, including an archived one. A provider can have several programs in one city. Denver keeps one draft per location.

## Checking the files

```sh
npx tsx scripts/session-drafts.ts            # overview per area and provider
npx tsx scripts/session-drafts.ts --sessions # every session and price as well
```

It uses no database or network, and exits 1 on any problem. **If an area's file has any problem, that area offers no drafts.** The checks (`lib/admin/session-drafts.ts`) are:

- **Source:** `provider` and `site` match one lead in `data/discovery/<area>-camp-programs.json`. Links are `https`, and `checkedOn` is a real past date.
- **Area:** `communitySlug`, `state`, a city from the area's list, and a ZIP from the area's ZIP table.
- **Identity:** slugs start with the area, contain no year, and are unique. Names are unique, including against Denver's drafts.
- **Sessions:** real 2027 dates and `9:00 AM` times. Drop-off comes before the start time and pickup after the end time. Session grades are optional, but `minGrade` and `maxGrade` come as a pair. They are whole numbers from -1 (Pre-K) to 12, in order, and inside the program's grades.
- **Dates pending:** when the official page says the 2027 lineup is coming but lists no dates, a listing has `"datesPending": true` and `"sessions": []`. Any other value of the flag, or the flag with sessions, is rejected. Every other listing needs at least one session.
- **Prices:** dollars and cents, per week, session or day.
- **Fields:** unknown fields, such as a status or verification claim, are rejected.

Tests: `tests/unit/session-drafts.test.ts` covers the rules, `tests/unit/session-drafts-data.test.ts` checks the real files, and `tests/integration/session-drafts.test.ts` runs approval and creation on a test database.

## December 2026 release

The one-time public catalog batch in `scripts/communities-2027.ts` uses the same validated records and listing writer as the staff tools. It imports only new providers and listings. A matching candidate, provider or listing, even an archived one, prevents replacement. Ten programs with unresolved source details remain for staff review. New listings retain unknown registration and placeholder confidence. Pending dates remain blank. The batch also adds the four partial district calendars where no revision exists. The release marker prevents a later deploy from undoing staff edits.

The December 21 follow-up uses an explicit list of reviewed program slugs. Each program runs once on both new and existing installations. It can reuse an exact local provider or create a local branch. An archived provider, unresolved local lead or conflicting listing blocks import and leaves a reason in the deploy log. The release records skips and never overwrites later staff decisions. Three Albuquerque leads with incomplete details go through discovery for review only.
