# Review a session change

[reviewSessions](../lib/admin/session-monitor.ts) compares two in-memory schedules for staff review. Only the [fictional replay](../tests/unit/session-monitor.test.ts) calls it. No job is scheduled, no page is fetched and no decision is saved.

## Try it

```sh
pnpm install --frozen-lockfile
pnpm exec vitest run --config vitest.unit.config.ts tests/unit/session-monitor.test.ts
```

Directory 0.23.0 comes from the [published archive](https://github.com/kontourai/directory/releases/tag/v0.23.0). SHA-256 is `643ab53de9d1291f610ac9c373853784ddd454b174b1541b1602ce3c608d2a6e`. The lockfile pins its integrity.

## Reading a result

Use the same provider, camp, season year, source page, selection and rate basis. A capture must carry its own scope from the time of the read. Copying the requested scope onto an older read defeats the check. Supply the current time, observation time and maximum age in milliseconds. Only mark a read full when it covers the entire requested set. The [snapshot comparison](https://github.com/kontourai/directory/blob/v0.23.0/docs/snapshots.md) checks the two scopes and both sets before CampFit builds its session index. Declare the coverage of the saved list too. Include the advertised session count on either side when available. Missing, partial, stale, future, differently scoped or count-inconsistent reads stop the comparison.

- The usual match uses the plain label and valid dates in the selected year. Sessions sharing those details on either side also need their times to distinguish them. Exact duplicates stay ambiguous. The match key reserves the vertical bar as a separator.
- A change from $150 to an explicitly stated $0 is a fee change. An omitted fee stays unknown. Supply integer cents for the same session and rate only. Never substitute a camp-wide price. Hours also stay unknown if unstated.
- Moving a start date creates a missing row and a new row. Compare them together before changing a saved session. A local database ID cannot establish identity on a provider page.
- Positions refer to the two supplied arrays. Keep both arrays available to the reviewer. An empty result supplies no evidence of availability. No result establishes cancellation, verifies a claim or authorizes an alert.
