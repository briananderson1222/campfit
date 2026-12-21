---
status: current
subject: Registration Status
decided: 2026-12-20
evidence:
  - kind: adr
    ref: docs/adr/0001-session-registration-status.md
  - kind: doc
    ref: docs/campfit-planning-roadmap.md
  - kind: doc
    ref: docs/session-availability.md
---
# Registration Status

Registration Status belongs to a **Session** (ADR 0001). For the summer 2027
availability pilot (roadmap L–M), CampFit keeps three facts apart and never
derives one from another.

| Fact | What it says | Where it lives | Who changes it |
|---|---|---|---|
| **Registration Window** | When signup opens or closes, for whom | `Camp.registration*` today; reviewed registration events later | Staff review |
| **Observed Session Availability** | The provider's own status for one session at one time: open, full, waitlist, closed, coming soon or unknown | Append-only `AvailabilityObservation`, projected to `SessionAvailability` (migration 065) | An authorized source, or a staff check |
| **Family Enrollment Status** | Whether this family planned, registered, waitlisted or kept a backup | The family's own plan | The family only |

**Rules.**

- A passed opening date says the date has arrived. Only an observation can say a session is open.
- An observation expires (the source's TTL or the export's expiry, whichever is first). Expired, it reads **Check provider**, never its last value.
- A failed fetch, a missing row, an unmapped label or an inaccessible page is inconclusive: it changes nothing or reads **Unknown**, never closed or open.
- Out-of-order or already-expired observations are recorded and never move the current state.
- A change to a session's dates, times, label, grades, ages or archive state invalidates its current state and its source binding. Staff rebind; an external ID is never moved to another session by title, and dates alone never bind one.
- The listing-wide `registrationStatus` is a **Camp Registration Summary**. It never overrides an observed session status: a camp-wide Open never hides a full week.
- `SessionBooking` (the holiday calendar's bookable flag) stays as it is. It is not an availability observation and cannot establish a prior sellout.
- Alerts and observations never change a family's enrollment status, plan, backup or the provider's queue.

**Reopening.** Only a fresh, attributable **full or waitlist → open** transition
counts: one authoritative feed event, or two consistent reads from separate runs
(a staff check can be the second). An initial open, a stale gap, an unknown in
between or a changed session cannot produce one. One reopening ID lasts until the
next non-open state.

**Pilot status.** No operator has granted feed permission and no pilot is
running. Everything above is gated by `CAMPFIT_AVAILABILITY*` switches, off by
default (docs/session-availability.md).
