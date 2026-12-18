# Verification Authority

This is CampFit's durable architecture note for delegating Camp/Session
verification-status computation to `@kontourai/surface`'s evaluator and
persisting the Claims/Evidence/Events that back it. It uses the domain
vocabulary defined in
[`docs/contexts/trust-review-provenance/CONTEXT.md`](./contexts/trust-review-provenance/CONTEXT.md)
(**Claim**, **Verification Policy**, **Verification Gap**, **Verified Camp
Claim Set**, **Verified Session Claim Set**, **Verification Status**) and
[`docs/contexts/data-stewardship/CONTEXT.md`](./contexts/data-stewardship/CONTEXT.md)
(**Attestation**, **Reviewed**, **Stale**) throughout. Full delivery
history — the 8 crystallized decisions, wave-by-wave execution notes, and
every flagged deviation/accepted gap — lives in
[`.kontourai/flow-agents/verification-authority/`](../.kontourai/flow-agents/verification-authority/)
(`verification-authority--deliver.md` is the session record;
`verification-authority--deliver-plan.md` is the plan). This slice also
ratifies [`docs/decisions/verified-camp-claim-set.md`](./decisions/verified-camp-claim-set.md)
and [`docs/decisions/verified-session-claim-set.md`](./decisions/verified-session-claim-set.md),
which express ADR-0002 (`docs/adr/0002-verified-camp-session-claim-sets.md`)
as this module's concrete claim sets.

## Why

Before this slice, `Camp.dataConfidence`/`lastVerifiedAt` were hand-maintained
booleans written from 3 different places with no shared evaluation logic:
`lib/admin/review-apply.ts`'s `recomputeVerification` (coverage-gated on
`lib/admin/verification.ts`'s `isFullyVerified`/`REQUIRED_FOR_VERIFIED`), and
two unconditional `UPDATE ... dataConfidence = 'VERIFIED'` writers
(`mark_verified` and the assistant's `mark_camp_verified`). None of these
consulted an auditable evidence trail, and two attestation stores
(`Camp.fieldSources` JSON and the `FieldAttestation` table) had accumulated
independently, never reconciled. Sessions (`CampSchedule` rows) had no
identity of their own — every Review Apply deleted and recreated them with
fresh UUIDs — so nothing durable could ever be a claim subject for them, and
the coverage meter's "9th requirement" (`schedules`) was just "does at least
one row exist," not a real verification.

## Delegation architecture

**`@kontourai/surface` 2.3.0's evaluator is the authority; CampFit owns claim
sets, policies, evidence, and persistence.** CampFit never reimplements
`foldClaim`/`deriveClaimStatus`/`deriveTrustSnapshot`/`deriveClaimGroupRollups`/
`applyDerivation` — those are Surface's, consumed unmodified. CampFit's job is
everything Surface does not and should not know about:

- **Expressing** the Verified Camp Claim Set and Verified Session Claim Set
  (ADR-0002) as concrete Surface `ClaimGroup`/`VerificationPolicy` values
  (`lib/admin/verification-policy.ts`, pure data/functions, no I/O).
- **Persisting** Claims/Evidence/Events in Postgres and reconstructing
  Surface-shaped objects at read time (`lib/admin/claim-store.ts`).
- **Feeding evidence** from every place CampFit's admin surface records a
  human or crawl-derived fact (`lib/admin/bulk-attestation.ts`,
  `lib/admin/entity-admin-repository.ts`'s `recordCampAttestationEvidence`,
  `lib/admin/review-apply.ts`'s `recordAppliedFieldEvidence`).
- **Composing and caching** the evaluation result
  (`lib/admin/verification-authority.ts`'s `deriveCampVerification`/
  `deriveSessionVerification`/`refreshCampVerificationCache`) and projecting
  Surface's 9-valued `TrustStatus` down to CampFit's existing 3-valued
  `DataConfidence` column.

`lib/admin/verification.ts` (`isFullyVerified`/`REQUIRED_FOR_VERIFIED`/
`computeCoverage`) is **deleted** — the required-field list is now policy
data, not a hand-maintained constant. A repo-wide grep for
`isFullyVerified`/`REQUIRED_FOR_VERIFIED`/`computeCoverage`/
`lib/admin/verification'` returns only historical comments.

## Module interface

`lib/admin/verification-authority.ts` is the sole computer of Camp/Session
verification status and exports:

```ts
deriveCampVerification(campId: string, options?: { now?: Date }): Promise<ClaimGroupRollup>
deriveSessionVerification(scheduleId: string, options?: { now?: Date }): Promise<ClaimGroupRollup>
refreshCampVerificationCacheOnLockedClient(client: PoolClient, campId: string, options?: { now?: Date }): Promise<{ dataConfidence: DataConfidence; lastVerifiedAt: Date; rollup: ClaimGroupRollup }>
refreshCampVerificationCache(campId: string, options?: { now?: Date }): Promise<{ dataConfidence: DataConfidence; lastVerifiedAt: Date; rollup: ClaimGroupRollup }>
buildInheritedSessionClaims(params: { campId, scheduleId, existingClaimIds, now? }): InheritedSessionClaimsResult
revokeArchivedSessionClaims(params: { orphaned, actor, method, now? }): Promise<VerificationEvent[]>
coverageFromRollup(rollup: ClaimGroupRollup, campValues: Partial<Camp>): CoverageResult
recordEvidence   // re-exported from lib/admin/claim-store.ts
projectTrustStatusToDataConfidence   // re-exported from lib/admin/verification-policy.ts
```

`refreshCampVerificationCacheOnLockedClient` is the **only** writer of
`Camp.dataConfidence`/`lastVerifiedAt` in the codebase. It runs inside the
transaction that changed the camp, on that transaction's client, and refuses
to run unless the transaction holds the camp's `camp-claims` lock;
`refreshCampVerificationCache` wraps it in a transaction of its own for a
standalone re-derivation — a repo-wide grep for
`dataConfidence" =` outside this module returns no matches. `recordEvidence`
and `projectTrustStatusToDataConfidence` are re-exported (not reimplemented)
so every writer call site (below) has exactly one module to import from.

`deriveCampVerification`/`deriveSessionVerification` assemble one Surface
`TrustBundle` per evaluation (the Camp's own field Claims + every
non-archived Session's own Claims), hand it to `deriveTrustSnapshot`, and
return the resulting `ClaimGroupRollup` for the Verified Camp/Verified
Session `ClaimGroup`. Two kinds of Claim are synthesized fresh, in-memory, on
every evaluation rather than persisted (migration 012's `SurfaceClaimDefinition`
carries no `derivedFrom` column):

1. **Inherited Session Attribute Claims** — `eligibility`,
   `registration-status`, `price-options`, `registration-path` are
   `derivedFrom` the corresponding Camp-level Claim, `metadata.inherited:
   'camp-level'`, whenever no real per-Session Claim already exists.
2. **Rollup Claims** — `session.<id>.verified` and
   `camp.<id>.sessions-verified`, each given an own status of `verified` via
   a synthesized `calculation_trace` Evidence + `verification` Event (an
   unregistered, module-local claim type no policy resolves against), then
   bounded down by `applyDerivation`'s ceiling to the weakest of their
   `derivedFrom` inputs. Because the Camp's `sessions-verified` Claim's
   `derivedFrom` list is rebuilt from the *current* non-archived
   `CampSchedule` rows on every evaluation, an archived Session simply stops
   contributing on the next evaluation — no separate "recompute derivedFrom"
   step is needed.

Evaluation bundles are deliberately **not** run through `validateTrustBundle`:
that check enforces every `derivedFrom` reference resolves to a present
claim, which is exactly what a genuine Verification Gap violates.
`deriveTrustSnapshot`'s own `applyDerivation` already handles a missing
derivation input gracefully (a `transparencyGap` + a ceiling capped to
`unknown`, not a thrown error) — that graceful handling is what lets a
missing Claim surface as an explicit gap instead of a hard failure.

## ClaimStore Postgres materialization

Surface's own file-based `ClaimStore` API (`store.d.ts`'s
`loadClaimStore(path)`/`saveClaimStore`) is a single-project CLI catalog
shape — one JSONB-sized blob per store — not multi-tenant-DB shaped. A Camp's
Claim/Evidence/Event history needs per-subject query and independent-writer
concurrency, so migration 012
(`prisma/migrations/012_claim_store_and_session_identity.sql`) normalizes
Surface's typed shapes 1:1 into Postgres instead of mirroring the file:

| Table | Mirrors | Notes |
| --- | --- | --- |
| `SurfaceVerificationPolicy` | `VerificationPolicy` | One row per claim type's policy. |
| `SurfaceClaimDefinition` | `ClaimDefinition` (identity only — no `value`/`status`) | FK to policy; indexed on `(subjectType, subjectId)` and `claimType`. |
| `SurfaceEvidence` | `Evidence` | Append-only; FK-cascades from its claim. |
| `SurfaceVerificationEvent` | `VerificationEvent` | Append-only (the status-bearing ledger `foldClaim` evaluates); `method` is free-text, matching Surface's own `string` type, unlike `SurfaceEvidence.method`'s closed enum. |
| `SurfaceClaimGroup` | `ClaimGroup` | `requirements`/`rollupPolicy`/`metadata` as JSONB. |

Also additive/nullable: `CampSchedule.archivedAt` (soft-archive column for
stable Session identity, below) and `CampPricing.scheduleId` (nullable FK,
existing rows stay `NULL`/camp-wide — a future per-schedule-priced Proposal
can populate it as a real, non-inherited `price-options` evidence path).
Both are zero-data-loss, zero-behavior-change for existing rows. The
migration is idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`, `ADD COLUMN IF
NOT EXISTS`) and, in this delivery, applied only against the throwaway
`TEST_DATABASE_URL` Postgres via `scripts/test-db-reset.ts` (migration 012
appended last, after 011 — see this repo's Ops runbook section below for the
production step).

`lib/admin/claim-store.ts` implements `@kontourai/surface`'s
`ClaimStoreAdapter` interface (`createPostgresClaimStoreAdapter`) against
these tables, adapted from the package's own
`examples/postgres-claim-store/` reference implementation. Every mutation
still routes through Surface's own pure functions
(`buildClaimDefinition`/`addClaimToStore`/`updateClaimInStore`/
`addAuthoredClaim`/`updateAuthoredClaim`) on an in-memory `ClaimStore`
reconstructed by `.load()`, then persisted via `.save()` — never a
hand-rolled row-level diff of claim-catalog semantics.

**What has no columns, and fails loud.** Several optional fields on
Surface's own types have no backing column in migration 012 and no generic
catch-all to stash them in:

- `VerificationPolicy.requiredMethods` / `.requiresCorroboration` /
  `.collectWhen` / `.incompatibleValues` / `.incompatibleStatuses`
- `Evidence.supportStrength` / `.integrityAnchor` / `.passing` /
  `.blocking` / `.execution`

`upsertPolicy`/`appendEvidence` **fail loud** (throw) if a policy or evidence
record sets any of these, rather than silently dropping the data. None of
`VERIFIED_CAMP_SESSION_POLICIES` (`lib/admin/verification-policy.ts`) or the
Surface builders this repo calls (`buildHumanAttestationEvidence`) ever set
them, so this has not fired in practice — it is a guardrail against a future
policy/evidence author accidentally relying on a field this schema can't
carry. By contrast, `ClaimGroup.description`/`.claimIds` (no dedicated
column, but `SurfaceClaimGroup` does have a generic `metadata` JSONB column)
are preserved losslessly via a reserved metadata sub-key instead of failing —
there is a safe place to put them. `Claim.value` has no persisted channel at
all (Surface's `Evidence`/`VerificationEvent` carry no generic "asserted
value" field); `loadClaimBundle` always reconstructs `value: undefined`,
which is safe because `foldClaim`/`deriveClaimStatus`/`deriveTrustSnapshot`
derive status from claim identity/timestamps/events/evidence/policy, never
from `.value` — the live Camp/Session column remains the source of truth for
what was actually asserted (`coverageFromRollup(rollup, campValues)` reads it
from there, not from the ClaimStore).

## Backfill

`scripts/backfill-claim-store.ts` (`lib/admin/claim-store-backfill.ts`'s
`backfillClaimStore({ dryRun })`) is a one-time, idempotent projection of the
two previously-unreconciled legacy attestation stores into migration 012's
tables:

1. **`Camp.fieldSources`** (JSONB, last-write-wins — one entry per field, no
   history) projects to exactly one deterministic Evidence + one
   deterministic VerificationEvent per field, keyed off
   `campCanonicalClaimId`. `attestedBy` present → `human_attestation`-flavored
   evidence; absent → `crawl_observation`-flavored.
2. **`FieldAttestation`** (append-only — a Camp field can accumulate many
   rows over time) projects each row to its **own** Evidence + Event, keyed
   by the row's own `id` (deterministic and stable across re-runs).
   `ACTIVE` → `verified`; `STALE` → `stale` + an invalidation note;
   `INVALIDATED` → `revoked` + reason.

**Idempotency.** `persistClaim` already upserts (`ON CONFLICT ("id") DO
UPDATE`), so a Claim row never duplicates. `appendEvidence`/`appendEvent` are
deliberately append-only with no `ON CONFLICT` path (corrections are new
rows, never mutations, by migration 012's own design), so the backfill
itself keys every Evidence/Event id deterministically off the legacy row it
came from and checks existence before inserting — a second run writes zero
additional rows.

**Scope + skipped-and-counted gaps.** Only `entityType: 'CAMP'` rows, and
only the 8 `VERIFIED_CAMP_FIELDS` — the only fields with a ratified
claim-identity/claim-type/policy convention in this slice. `PROVIDER`/
`PERSON` `FieldAttestation` rows and non-canonical `fieldKey` values (e.g.
`schedules`, `ageGroups:<id>`, `pricing:<id>`, `provider`, `people`) have no
Surface claim subject/type/policy defined anywhere in this slice; projecting
them would mean inventing new claim vocabulary outside this delivery's
ratified decisions. They are **skipped and counted**
(`BackfillSummary.fieldSourcesSkipped`/`fieldAttestationsSkipped`), never
silently dropped — a future slice that ratifies claim vocabulary for those
fields can extend this module's scope. `Claim.value`/
`FieldAttestation.valueSnapshot` are not projected anywhere, for the same
"no persisted value channel" reason described above.

## Writer cutovers

All four AC4 writer call sites, plus `review-apply.ts`'s verification
cutover, now record real Evidence and let the evaluator derive the result —
**zero routes write `Camp.dataConfidence` directly**:

| Call site | Before | After |
| --- | --- | --- |
| `app/api/admin/camps/[campId]/route.ts` `mark_verified` | Unconditional `UPDATE ... dataConfidence='VERIFIED'` | `bulk-attestation.ts`'s `bulkAttestCamp` — one `human_attestation` Evidence per required field via Surface's `buildHumanAttestationEvidence`, `recordEvidence` each, `refreshCampVerificationCache`; the route returns the *derived* outcome, not an assumed one. |
| `app/api/admin/assistant/route.ts` `mark_camp_verified` | Unconditional `UPDATE ... dataConfidence='VERIFIED'` | Same shared `bulkAttestCamp` path; the assistant's reply string reports the real outcome (`"Attested N required fields; M still need data..."`) when the result isn't actually `VERIFIED`, instead of unconditionally claiming success. |
| `app/api/admin/camps/[campId]/attest/route.ts` | Wrote `fieldSources` JSON + `lastVerifiedAt` only, no evaluator | `entity-admin-repository.ts`'s `recordCampAttestationEvidence` — consumes `trust-projection.ts`'s `buildCampAttestationTrustInput` output (previously built and discarded) through `recordEvidence`, then `refreshCampVerificationCache`. The `fieldSources` JSON write is **kept** (legacy, rollback path). |
| `app/api/admin/entities/[entityType]/[entityId]/route.ts` `attest` action / `addFieldAttestation` | Wrote a `FieldAttestation` row only | For `entityType === 'CAMP'` and `fieldKey` in the Verified Camp Claim Set: **also** calls `recordCampAttestationEvidence` (dual-write — the `FieldAttestation` row is still written, unaffected). For `PROVIDER`/`PERSON` entities and CAMP fields outside the claim set (`organizationName`, `applicationUrl`, indexed sub-fields, etc.): **unchanged**, `FieldAttestation`-only. |
| `lib/admin/review-apply.ts` `recomputeVerification` | Read `isFullyVerified`, wrote `dataConfidence` conditionally | **Deleted.** `buildCampReviewTrustInput`'s previously-discarded result now feeds `recordAppliedFieldEvidence` (applied fields only; rejected fields leave Current Value claims untouched), then `refreshCampVerificationCacheOnLockedClient`, both inside the apply transaction — runs for both full and `keepPending` applies. |

**Dual-write posture for legacy stores.** `Camp.fieldSources` and
`FieldAttestation` both stay fully readable — this slice's stance is
cutover-with-backfill for *new* evidence recording plus a one-time backfill
of *existing* legacy data, never a silent retirement of either store. This
is the explicit rollback path decision 2 calls for.

**Verification history** at `/admin/flags?view=history` still reads legacy
`FieldAttestation` rows through `getTrustHistory()`. Site admins can manage
those records separately from the staff flag queue. For CAMP claim-set
fields, `recordCampAttestationEvidence` writes the legacy store through
`addFieldAttestation` alongside the ClaimStore. The history page remains a
legacy reader for rollback. Use the camp editor to verify current values.

## Stable Sessions

`lib/admin/session-identity.ts` gives `CampSchedule` ("Session") rows stable
identity across Reviews, replacing `applyRelationField`'s prior
delete-all-then-insert for the `schedules` relation only (`ageGroups`/
`pricing` are untouched, still delete-all+insert — decision 5 scopes the
keyed-upsert change to `schedules` only).

- **Natural key.** Trimmed, case-insensitive `label` + `startDate` +
  `endDate` — the natural key a human/crawl already treats as "the same
  session" (two sessions never share a label AND date range in existing
  crawl data; `label` is required non-null on every Proposal-carried
  schedule). `applyScheduleReconciliation` reads existing non-archived rows,
  matches them against the incoming snapshot via `@kontourai/surface`'s
  `matchClaimSubjects` (consumed directly, not reimplemented), then
  translates the `{matched, orphaned, created}` result into SQL.
- **Archive-not-delete.** Matched rows are `UPDATE`d in place (id preserved).
  Rows with no incoming match this round are `UPDATE "CampSchedule" SET
  "archivedAt" = now()` — never `DELETE`d. Unmatched incoming rows are
  freshly `INSERT`ed. A `CampSchedule.id` observed across two sequential
  Review Applies for the "same" session (same label + dates) is identical.
- **Revocation wiring.** `@kontourai/surface`'s
  `deriveOrphanedSubjectDisposition` (consumed via
  `session-identity.ts`'s `deriveArchivedSessionDisposition`) produces a
  `revoked` `VerificationEvent` for every Claim belonging to an archived
  Session. `verification-authority.ts`'s `revokeArchivedSessionClaims`
  bridges this pure disposition function to the actual read
  (`loadClaimBundle`) + append (`appendEvent`) round-trip — it only revokes
  Claims that are **already persisted** for the archived Session; a Session
  archived before any Claim was ever persisted for it produces no events, a
  safe no-op rather than a silent failure (nothing yet calls `persistClaim`
  eagerly for Session Attribute Claims — they are synthesized on read, per
  the module interface section above). The Camp's `sessions-verified`
  Claim's `derivedFrom` list is rebuilt from current non-archived rows on
  every evaluation, so an archived Session automatically drops out of the
  Camp's rollup — no separate "recompute derivedFrom" step is needed.

## Semantic finding: legacy-only evidence derives PLACEHOLDER (ops-relevant)

This is the single most important operational fact this slice surfaced, and
it is a genuine behavior change, not a bug. (V7 fix, review-code.md MEDIUM:
this used to be advisory-only, with no concrete tooling to quantify the
blast radius before deploy — `lib/admin/claim-store-backfill.ts`'s
`buildDowngradeImpactReport`, wired into `scripts/backfill-claim-store.ts`'s
`--report`/`--dry-run` flags, is that tooling; see the Ops runbook's step 4
below, now a required pre-deploy step rather than a "consider" suggestion.)

**Policies require both `crawl_observation` and `human_attestation` evidence
types for a Camp scalar/repeated field claim to reach `verified`**
(`policy.camp.scalar-field`/`policy.camp.repeated-field`'s
`requiredEvidence`). Neither legacy source ever produces
`human_attestation`-typed evidence: `Camp.fieldSources` produces
`crawl_observation` or plain `attestation` (depending on whether
`attestedBy` was set), and `FieldAttestation` rows likewise never carry the
Surface `human_attestation` evidence type. The backfill's own integration
test proves this directly: backfilling a legacy-shaped Camp (fieldSources +
FieldAttestation across all 8 fields) and then calling
`deriveCampVerification` with **zero** manual claim writes correctly yields
`proposed`/`PLACEHOLDER`, not `verified`.

**Operational implication:** a Camp that currently shows `dataConfidence:
'VERIFIED'` purely from legacy-store history (no fresh admin attestation or
crawl recorded through the new claim-store path) **may downgrade to
`PLACEHOLDER`** the next time its verification cache is refreshed (any
Review Apply, any new attestation on any one of its fields, any future bulk
recheck). This is the evaluator behaving honestly against a stricter,
auditable policy — not a regression to hide or suppress. It is the direct
consequence of moving from "a human once flipped a boolean" to "Surface's
policy requires both a crawl-derived and a human-attested evidence type."

**Why admin bulk attestation doesn't hit this wall.** A fresh admin
attestation (via `mark_verified`/`mark_camp_verified`/the `/attest` route)
records real, human-backed Evidence, but `recordEvidence`'s *default* event
synthesis would set `status: 'verified'` for `method: 'attestation'`
evidence — which the same `requiredEvidence` check would immediately demote
back to `proposed` (no crawl evidence exists). `bulk-attestation.ts` avoids
this by passing an **explicit `status: 'assumed'`** `VerificationEvent`
instead, which `deriveTrustStatus` accepts unconditionally, bypassing the
evidence-type gate entirely — the same convention `trust-projection.ts`'s
Survey-flavored builders and `recordCampAttestationEvidence` already use for
admin-only attestation. This is not a weaker outcome: `deriveClaimGroupRollups`'s
requirement-status aggregation **promotes an all-`assumed` requirement to
`verified`**, so a fully-attested, zero-Session Camp still derives
`dataConfidence: 'VERIFIED'` end-to-end through
`refreshCampVerificationCache`.

## Review approval as evidence

A field policy needs both `crawl_observation` and `human_attestation`
evidence. `review-apply.ts` used to record only the crawl observation for an
approved field, so the claim derived `proposed`: approving one field moved an
attested claim down and the Camp to `PLACEHOLDER`, and no Camp could reach
`VERIFIED` through review.

Surface counts every evidence record ever attached to a claim and derives the
status from the claim's newest event. So a changed value is kept from reading
as verified by events, not by evidence:

- **Every change withdraws first.** Any path that changes a claim-set value
  appends a `proposed` event to that field's claim in the same transaction as
  the value (`unreviewed-change.ts`): a review apply (the applied fields, the
  `campType`/`category` an applied list moved, and the time of every kept
  session whose time changed), a manual admin edit (`updateAdminCampFields`,
  `replaceAdminCampAgeGroups`) and an assistant edit
  (`updateAssistantCampFields`). The cached `dataConfidence` is re-derived
  in that same transaction, on its connection, before it commits
  (`refreshCampVerificationCacheOnLockedClient`), so a change and the cache
  that reflects it commit together; a re-derivation that fails rolls the
  change back.
- **Only a reviewed value is verified again, in the same transaction.** For a
  value a reviewer approved in a review session whose cited excerpt is on the
  stored page, `recordApprovedClaim` writes the crawl observation, the decision
  as `human_attestation` evidence and a `verified` event. An approval with no
  excerpt on the page writes a `proposed` event, whether it came from a review
  or a batch accept. If any of
  it cannot be written, the whole apply is rolled back and nothing changes.
- **Order does not depend on the application clock.** Every apply, batch
  accept, edit, attestation (`bulkAttestCamp`, the attest route), crawl
  proposal write (`createProposal`) and cache refresh runs in one transaction
  that takes its locks first, in one order: the per-camp
  `camp-claims` lock, then the claim-store subject locks (camp, then its
  sessions), then rows (`lockCampForClaimWrites` in `unreviewed-change.ts`).
  Events are stamped with the database clock, never earlier than one
  millisecond after the camp's newest event, so a later change always wins.
- **One connection per change.** A transaction holding these locks reads and
  writes only through its own client. The pool has three connections; a lock
  holder that waited for a second one could time out against two others
  doing the same.

"On the page" means the excerpt occurs verbatim in the stored page text. It
does not show that the excerpt supports the value; the review page lists each
proposed row next to its cited text so the reviewer can judge that.

What counts as reviewed for a list (`ageGroups`, `pricing`, `schedules`,
`campTypes`, `categories`): every row carries its own citation
(`FieldDiff.rowCitations`) and every one is on the page. The list's single
`excerpt` cites only its first row.

- `campTypes` / `categories` also record on their single-value twins
  (`campType`, `category`), which are the claim-set requirements. When the
  twin was approved in the same proposal, that decision is the twin's, and
  the two must agree or the apply is refused.
- `schedules` is recorded per kept session whose own row's excerpt is on the
  page: a `dates` claim, and a `time` claim when the row states a start and an
  end time AND cites where its time was read (`rowCitations[i].times`), that
  text is on the page and states both times (`lib/ingestion/session-time.ts`).
  A time with no citation of its own is not attested by the approval. Exact
  duplicate rows are one session; sessions that share a label and dates (a
  morning and an afternoon session) are told apart by their times, so among
  those a time change replaces the session. A session with no attested time
  has no `time` claim, so `sessions-verified` stays open.

A batch accept is recorded as its own kind (`batch-accept` on the evidence and
the event), and the trust display shows it as "Accepted in batch". Like a review, it verifies a field only when the field's cited
excerpt is on the stored page; an uncited batch-accepted field stays
`proposed`. Batch accept selects single values only, never lists. Only a
counted approval records the page fingerprint that later withholds a
re-proposal. Failures after commit (changelog, metrics, revoking an archived
session's claims) are reported as provenance errors, and the review page
shows them instead of moving on.

Not covered: scripts that write camps directly (seed, CSV import) do not
withdraw anything. Mark Verified and the attest route attest the values the
camp holds when they run, not necessarily the values the admin's page showed:
an edit from another tab in between is attested too. Stale-view protection
needs a camp version that changes only when a value does; it is tracked as a
follow-up.

## Session dates and their year

A session date is kept when the text it cites states its year (the
year-in-quote rule, `lib/ingestion/traverse-item-grouping.ts`). Owner
decision: a date whose own line states no year ("Week 1: June 28 – July 2"
under a "2027 Camp Dates" heading) may take its year from a second excerpt
on the same page, which must be on the stored snapshot and is shown to the
reviewer next to the session. Nothing is guessed: if no excerpt settles the
year, the date is refused as before, and with it the whole session list.

The year excerpt is derived from the prepared page text
(`lib/ingestion/session-year.ts`), never from how the model cut its
citation, and only by these rules. A "heading" is a Markdown heading line
(`#`) of the prepared text; a bold line is not one. Content preparation
drops the page's header, navigation and footer, so text there is not seen.

Years are read two ways. The broad reading takes every number that could be
a year: a four-digit 1900-2099 (also in a phone number, a street number, a
URL path or a room number, or glued to a table cell's time "20279:00");
every two-digit number chained after such a year on the same line by any
run of non-alphanumeric characters (any dash, "/", ",", ";", "|", "~",
"+", "·", an apostrophe) or by "to", "through", "thru", "till", "until",
"and", "or", "&" ("2026-27", "2026 '27", "2026/27/28", "2027 - 12 spots"),
except a valid time (H:MM with H 0-23 and MM 00-59, or H am/pm with H 1-12:
"2027 - 10:00 AM", "2027 - 9am"), which is skipped and the chain read on
("2026 10 am - 27"), and a date written year first ("2027-06-14"); a
numeric date's two-digit year ("6/14/26"); a two-digit year after a month,
day and comma when the text also states a four-digit year ("June 18, 27");
an abbreviated year ("Summer '26"); and a fiscal year ("FY27", "FY-27",
"2026FY27"). Every Unicode decimal digit (full-width, Arabic-Indic,
Devanagari, mathematical, superscript) is read as its digit. Not read
(known gaps): years in words, Roman numerals, joining words beyond the list
("vs", "und", "y"), double-encoded HTML entities. It is the single source
of truth for the years a date line, a heading's section or a page states,
and is used wherever another year makes a rule refuse, so reading too much
there only refuses. Accepted, fail-closed recall cost: a count or code after
a year refuses the line ("2027 - 12 spots left", "2027 (10 spots)", "2027,
10 - 12 year olds", "2027 – 12 & under", "Session 2027-01:"). The clear
reading takes only a standalone four-digit year (after a space, "(", a quote
or a Markdown marker, or as a numeric date's year), not after a number label
("Room", "Suite", "Tuition", a phone or price word) and not before a street
or amount word ("Pine Street", "per week"). A year excerpt must clearly
state its year, and no number in it may be one the broad reading takes and
the clear reading does not.

- A citation is stretched when it covers a heading or several date lines
  (other sessions'): models stretch a date's citation up to the heading
  ("## 2027 Camp Dates / Week 1: ... / Week 2: ..."). A stretched citation
  passes the year-in-quote rule only when one of its date lines states the
  year; the heading is not the date's own text, and is taken, and shown, as
  the year excerpt under the rules below, or the date is refused. A citation
  that is not stretched keeps today's rule, including a year on the
  session's own label line or year cell ("Summer 2027 Session 1 / June 14 -
  18"). The whole citation, every line of it, must state exactly
  one year by the broad reading (below), and it must be the date's: a
  citation stating more than one year anywhere ("2026–2027 School Year /
  Week 1: June 14 - 18", "June 14 - 18 / (2026-27)") states none of them.
  One exception: a date line stating one session in full across a year
  boundary, when no other line of the citation states a year. That needs
  exactly two dates on the line (and no third date mention), each followed
  by its own four-digit year, with the day right next to a whole-word month
  name (month and day, or day and month) or as a numeric m/d; joined only by
  a range joiner ("-", "~", "to", "through", "thru", "until", "till"); the
  second not before the first; and no other year on the line. Then the
  proposed start date must be the first date and the end date the second,
  month, day and year ("December 28, 2026 - January 3, 2027" as 2026-12-28
  to 2027-01-03 only). "Class of 3, 2027", "Grades 1-5, 2027", "Week 2 June
  2026" and "Mayfield 5" are not dates; "June 14, 2026 and June 14, 2027"
  and "June 14 2026 (rescheduled from June 7 2025)" are refused. A session
  whose end date is before its start date is refused at extraction and at
  review apply, wherever its year came from. Review apply applies the same
  year rule to a row with no year citation whose citation is stretched or
  states more than one year across its lines; a row with a year citation counts
  only when none of its dates' date lines states a year.
- The date's own lines (the lines of a stretched citation that state a
  date; every line of any other citation) state no year in the broad
  reading. A date whose own line states its year keeps today's rule.
- The session is within one year: start and end in the same year, end not
  before start. A range across a year boundary ("December 28 - January 3")
  is never given one year; both years must be on its own line.
- A citation that runs past a heading below the session's first own line
  (one stretched across two sections) is refused: which heading is over the
  session is not settled.
- **Governing heading.** The nearest heading above the session's line, with
  no other heading between them, clearly states exactly one year (a
  "2026-27" heading states two; "Lakeside Camp, 2027 Pine Street" states a
  number that may not be a year, and is refused), the text under it up to
  the next heading states no other year, and the date is in that year.
  Years elsewhere on the page do not matter, so a page with a "2026
  Sessions" list and a "2027 Sessions" list gives each session its own
  heading's year.
- **A list written as headings.** Some pages make every line of a session a
  heading ("## Session 1", "## Date:", "## June 15 – July 12"), so the
  nearest heading above a date is its label. Only when the session's own
  date line is itself a heading, and the governing heading has no number
  that could be a year: the nearest heading above that states one must
  clearly state exactly one year, no heading between it and the session may
  be of a higher level, nothing from it down to the session's line may state
  another year, and the date is in that year. The excerpt is that heading.
  A session written as ordinary text keeps the governing-heading rule: a
  sub-heading with no year between a year heading and the session still
  breaks it.
- **Only year on the page.** Otherwise (the governing heading states no
  year, or there is none) the whole prepared page states exactly one year
  in the broad reading, the date is in it, and the excerpt is the nearest
  line above the session that clearly states it and states no date. Any
  second year anywhere in the prepared text (a "Last year (2026)" note, a
  "Founded in 2019" line, a phone number ending in another year) refuses.
- **The date's own page.** A listing read from several pages is one prepared
  text (`docs/discovery-ingestion.md`, "A camp read from several pages").
  Both rules look only at the page the date is on: a heading or year on
  another of the listing's pages neither gives nor blocks its year, and a
  citation that runs from one page into the next is refused.

The proposal stores the excerpt with the session's own citation
(`rowCitations[i].year`: the verbatim text and its `chars:` locator). Review
apply checks it like the other citations: the excerpt is on the stored page
(at its locator) and clearly states exactly one year, the row's start and
end year. Only then is the session's `dates` claim attested, and its
evidence records the year excerpt and its locator (`metadata.yearExcerpt`,
`metadata.yearLocator`). A failing year citation leaves the row unattested,
like a failing time citation. A row with no year citation whose dates'
citation is stretched is attested only when one of its date lines states
the year, so a proposal written before these rules does not apply as
verified. The review page shows "Year from:" with the excerpt beside the
session, apart from the dates' own text.

Accepted, fail-closed recall costs: a session under a year heading whose
text also mentions another year ("returning 2026 families") is refused; a
session under a sub-heading with no year falls to the only-year rule, which
refuses when the page states a second year; a heading with an ambiguous
number refuses.

Known limits: a year excerpt can be a heading of a different program on the
page that happens to be the nearest, or a seasonal sub-heading with no year
under a year heading may belong to another season; the reviewer sees the
excerpt beside each session. A row with no year citation and a citation
that is not stretched is checked as before (its date excerpt on the page);
the apply does not re-check that its own text states its year.

## Session times and steward entry

**Extraction.** The crawl schema asks for each session's start and end time
(`items[].schedules[].startTime`/`endTime`). A time is kept only when its
cited text states it with its half of the day (`9am`, `3:30 PM`, `9-3pm`,
`noon`, a 24-hour `15:00` or `09:30`); `8:30-3:00` states no half of the day
and `9:00–15:00` reads only as 3 PM, so both are refused. A model's 24-hour
answer (`12:00`, `16:00`) is read as that clock time, and counts only when
the cited text states it with its am/pm. That is the
time-of-day analogue of the year-in-quote rule for dates. A time is never
defaulted or guessed:

- the start and end must be cited from the same text, that text must state
  exactly one time range, this one, with its end after its start (`09:00 -
  03:00` is refused, not read as 9 AM to 3 AM), and the rest of the text's
  line on the page must state no other time (a narrow citation of
  "full-day 9am-3pm" out of "half-day 9am-12pm / full-day 9am-3pm" is
  refused);
- whose time it is follows from the prepared page text
  (`lib/ingestion/prepared-text.ts`), never from how the model cut its
  citation; without that text no time is attached. A time is a session's
  only when it is on that session's own date line. A time on a line of its
  own is never one session's, wherever it sits (a card's time above or below
  its dates is refused: position does not say whose it is);
- such a line is the camp's daily time, for every session without its own,
  only when it is above the first session line and not right above it (after
  or among the session lines it may be the last card's own time), states no date, names no session, does not read as office
  or contact hours (on the line or under its heading), and the WHOLE page
  outside the session date lines states exactly one time range, this one.
  The proposal marks it (`rowCitations[i].timePageWide`, the page line), and
  the review page shows "Page-wide time applied to every session" with that
  line, so a reviewer can reject it.

Layouts that therefore get no crawled session time: cards and header-less
tables that put each session's time on a line of its own. The
missing-requirements guidance asks a steward for those.

A session listed twice (a summary line and a card) is one session; a time
one copy states is its time. Two different stated times on the same dates
are two sessions (morning and afternoon).

**A crawl never removes a stored time it does not state.** In `computeDiff`, a
crawled session with no time that is the same session as a stored one (same
plain label and dates, and the only stored session with them) keeps the
stored time (`keepUnstatedSessionTimes`). A crawled time that differs is
proposed for review. Review apply enforces the same rule under the camp lock
for every proposal shape (`sessionRowsToApply`): a row's time is written only
when the row cites where its time was read; any other time in a row (one
`computeDiff` kept, possibly since changed by a steward) is treated as
unstated and the stored time stays. So is a cited time the proposal showed
as unchanged (its `old` row had the same time): it was not a change the
reviewer approved, and a time changed since (by a steward) stays.

A cited time that would replace a stored value the proposal did not show (a
steward's time entered or changed after the page was read, a proposal with
no `old` row for the session, or a steward's "no fixed daily time", decided
by the time claim's newest event) is not applied for that session: the
stored value stays, the rest of the apply goes through, and the apply result
says so (`provenanceErrors`, step `sessionTimeKept`), which the review page
shows as a deliberate keep, naming each session.

Sessions that share a label and dates and are told apart only by their
times (morning and afternoon) are matched by time. Known limits: a cited
time that is neither stored session's, when the proposal did not show them,
refuses the apply; and a crawl that lists them without times does not keep
their stored times, so the approval replaces them.

**Missing requirements.** For a camp that is not VERIFIED, the admin camp page
and the review page list every requirement the derivation reports as not
verified (`lib/admin/missing-requirements.ts`), each session's missing
attributes under it, with the camp's website and phone.

**Empty required lists.** An empty age-group list, price list or session
list is a Verification Gap (the policies: "an empty list is acceptable only
when explicitly attested as intentionally empty", "an unknown price is an
explicit Verification Gap"). While a list is empty, its claim counts only
when its newest event is a steward's "intentionally empty" attestation
(`withoutUnattestedEmptyLists`); a camp with no sessions derives its
`sessions-verified` requirement from that attestation of its session list.
Mark Verified attests a list from its rows and never attests an empty one.
This changed earlier behaviour: Mark Verified attested `hash(null)` for the
two lists whatever they held, and a camp with no sessions verified its
sessions trivially. A camp cached VERIFIED that way keeps the cached value
until its next re-derivation (any write to the camp; nothing re-derives
existing camps on deploy). After deploy, an operator runs `npx tsx
scripts/repair-downgraded-camps.ts` (lists them, writes nothing) and then
`--apply`, which re-derives the cache of the listed camps only; every other
camp is untouched, so no still-VERIFIED camp is re-dated.

**Steward entry** (`lib/admin/steward-entry.ts`, `POST
/api/admin/camps/[campId]/steward-entry`). A steward can enter a session's
start and end time, or a missing single-value camp requirement (description,
registration status, city, website). Camp type and category are not entered
there: each is the twin of a list review apply keeps it a member of. The entry is stored
and recorded as that steward's attestation: `human_attestation` evidence
(`method: 'attestation'`, `metadata.reviewKind: 'steward-entry'`) and an
`assumed` event with method `steward-entry`, counted like an admin
attestation (`countAdminAttestedRequirements`). One transaction, in the lock
order above, stamped by `nextClaimEventTime`, the cache re-derived on the same
client before commit. It clears the field's approved-page fingerprint, so a
later crawl that reads a different value proposes it.

Two more kinds, each with a required reason and its own event method:
"intentionally empty" for an empty age-group, price or session list
(`intentionally-empty`, refused when the list has rows), and "no fixed daily
time" for a session (`no-fixed-time`, an overnight or residential session;
the policy accepts an explicit non-applicability attestation). A time whose
end is not after its start is refused as an entry.

## Accepted gaps

- **`PROVIDER`/`PERSON` + non-claim-set fields stay legacy-only.**
  `FieldAttestation` rows for `PROVIDER`/`PERSON` entities, and CAMP fields
  outside the ratified claim set (`organizationName`, `applicationUrl`,
  indexed sub-fields), are neither backfilled nor dual-written going
  forward — no Surface claim vocabulary exists for them this slice. Recorded,
  not silently dropped; a future slice that ratifies claim vocabulary for
  them can extend this module.
- **`sourceType='SCRAPER'` no longer written anywhere.** An intentional scope
  drop surfaced during `review-apply.ts`'s cutover; flagged during execution,
  not fixed here.
- **`recordEvidence` is not transactional.** Its three writes (claim,
  evidence, event) each commit independently — a crash between steps could
  leave a Claim persisted without its intended Evidence/Event. Composing it
  into one larger caller-managed transaction would need a bigger refactor
  than this module's scope; accepted, recorded above under ClaimStore
  materialization.
- **A zero-Session Camp no longer trivially verifies `sessions-verified`.**
  With no non-archived Sessions, the Camp's rollup Claim derives from the
  camp's `schedules` claim, which counts only as an explicit "intentionally
  empty" attestation (see Empty required lists).
- **`Camp.updatedAt` is not bumped by `mark_verified`/bulk attestation.**
  Only `dataConfidence`/`lastVerifiedAt` are written by
  `refreshCampVerificationCache`; any UI or downstream consumer that treats
  `updatedAt` as "last touched at all" will not see a bulk-attestation event
  reflected there. Checked specifically against `review-repository.ts`'s
  `getUnverifiedCamps` (`ORDER BY c."dataConfidence" ASC, c."updatedAt" ASC`)
  — the one place `updatedAt` feeds an ordering: low impact, since a
  just-verified Camp already drops out of that query's `dataConfidence`-based
  filtering regardless of its `updatedAt` value.
- **`app/admin/flags/history.tsx` stays on legacy `FieldAttestation` reads** —
  see Writer cutovers above.

## Upstream opportunities

Verbatim from the plan (`.kontourai/flow-agents/verification-authority/verification-authority--deliver-plan.md`),
including the user's decision-8 override struck through and replaced:

| # | Candidate | Verdict | Reasoning |
| --- | --- | --- | --- |
| 1 | Pluggable Postgres/SQL `ClaimStore` storage adapter | ~~Local-first, extraction note recorded~~ → **UPSTREAMED NOW (decision 8 override, 2026-07-03)** — see `surface-store-adapter--deliver-plan.md` PR1 | Genuine gap: `store.d.ts`/`claim-store-transactions.d.ts` are file-path-only (`loadClaimStore(path)`); no storage-port seam exists (`adapter.d.ts`'s `Adapter.adapt(record): TrustBundle` is an *ingestion*-format adapter, a different concern, not storage). The planner's original reasoning (CampFit is the only consumer today; premature abstraction; upstream PR+release cycle risks this delivery's critical path) is preserved above as context, but the user explicitly overrode it: CampFit is the reference consumer, and the seam + a Postgres reference implementation are being built in `@kontourai/surface` now, sequenced before this plan's Wave 2 `claim-store.ts` task. |
| 2 | Requirement-set/rollup composition across subjects (Camp requires verified Sessions) | **No fork — reused as designed, not a gap** | `derivedFrom`/`derivationEdges` + `applyDerivation`'s ceiling function (`derivation.d.ts`) is the documented mechanism for "a derived claim cannot be more confident than the weakest claim it is built on," and `deriveTrustSnapshot` already runs fold + derivation + `deriveClaimGroupRollups` over one bundle (`trust-snapshot.d.ts`). CampFit's only local work is minting one synthesized per-Camp/per-Session rollup claim per subject and listing it as an input — exactly the intended composition, not a missing capability. |
| 3 | Stable-id matching for rewritten child-entity rows (the Session upsert problem) | ~~Local-first, extraction note recorded~~ → **UPSTREAMED NOW (decision 8 override, 2026-07-03)** — see `surface-store-adapter--deliver-plan.md` PR2 | Genuine gap, but not a Surface gap in the sense of "belongs in `identity.ts`": Surface's `identity.d.ts` (`IdentityLink`/`buildIdentityIndex`) solves cross-*producer* subject coreference (the same real-world entity claimed by two different producers), a different problem from "match this Review's incoming child-row list to existing DB rows by natural key." It DOES belong in Surface as a NEW file (`claim-subject-matching.ts`), not Survey, because the disposition half of the contract hangs off Surface's own `VerificationEvent`/`TrustStatus` vocabulary. The planner's original reasoning (single consumer, premature generic interface) is preserved above as context, but the user explicitly overrode it: CampFit is the reference consumer for `matchClaimSubjects`/`deriveOrphanedSubjectDisposition`, built in `@kontourai/surface` now, sequenced before this plan's Wave 2 session-identity task. |
| 4 | Derived-cache projection helper (`TrustStatus` → product enum, with refresh semantics) | **No fork for the generic half; local for the product half** | The generic "cost-bounded cache with refresh semantics" is already shipped: `DerivationCheckpoint` + `deriveTrustSnapshot`'s `since` option (`trust-snapshot.d.ts`) is exactly a checkpoint/refresh mechanism. The enum-COLLAPSE mapping (`verified→VERIFIED`, `stale→STALE`, everything else→`PLACEHOLDER`) is inherently CampFit's own 3-value vocabulary — there is nothing generic left to extract once the checkpoint mechanism (already generic, already upstream) is factored out. |
| 5 | Survey server-review-session support for child-entity-scoped review items (session-level evidence capture) | **No fork — reused as designed, not a gap** | `ReviewItemSpec.target`/`ReviewItemStatus` (`review-resource.d.ts`) are already keyed by an opaque `target: string` following the canonical claim grammar (`subjectType.subjectId.fieldOrBehavior`), with no assumption that a review's subjects are all the same entity type. CampFit mints session-scoped targets (e.g. `public-directory.camp-session.<scheduleId>.dates`) using the existing mechanism; no new Survey capability required. |

CampFit contains no local redefinition of `interface ClaimStoreAdapter`,
`function matchClaimSubjects`, or `function deriveOrphanedSubjectDisposition`
— `lib/admin/claim-store.ts` and `lib/admin/session-identity.ts` import both
from `@kontourai/surface` (`^2.3.0`) directly.

## Ops runbook

0. **Connection safety (V6, security review SF2).** `scripts/backfill-
   claim-store.ts` now REFUSES to run at all — for `--dry-run` or a real
   write alike — unless the connection it resolves (`DATABASE_URL`/
   `POSTGRES_URL`/`PGHOST` — the script loads `.env.prod` first, matching
   every other script in this repo) looks like the throwaway
   `TEST_DATABASE_URL`-shaped test database (loopback host, `sslmode=disable`,
   `"test"` in the database name). This closes the "a local `.env.prod` +
   bare invocation reads/writes production" hazard the security review
   flagged (SF2). Pass `--allow-production` to run against the real Supabase
   instance deliberately — the one, human-run production cutover this
   runbook exists for.
1. **Apply migration 012 to production.** It is additive-only (new tables +
   nullable columns) and idempotent (`IF NOT EXISTS` throughout) — safe to
   run against the real Supabase instance exactly like migrations 001-011
   before it, human-run and out of band from this repo's automated
   test/verify commands (this delivery's automated commands only ever touch
   the throwaway `TEST_DATABASE_URL` Postgres).
2. **Run the backfill dry-run first**: `npm run backfill:claim-store:dry`
   (`scripts/backfill-claim-store.ts --dry-run`) reports the Claim/
   Evidence/Event row counts it *would* write, plus the
   `fieldSourcesSkipped`/`fieldAttestationsSkipped` counts for
   non-claim-set/non-CAMP rows, without writing anything. `--dry-run` also
   always runs the downgrade-impact report (step 4 below) — see it before
   deciding whether to proceed.
3. **Run the real backfill**: `npm run backfill:claim-store` (pass
   `--allow-production` against the real Supabase instance, per step 0).
   Safe to re-run — idempotent by construction (see Backfill section
   above). Confirm row counts stabilize on a second run.
4. **Required pre-deploy step (V7): run the downgrade-impact report and
   review its output before deploying this slice** —
   `npx tsx scripts/backfill-claim-store.ts --report --dry-run` (or just
   `--dry-run`, which implies `--report`; `--allow-production` needed
   against the real instance). This calls `lib/admin/claim-store-
   backfill.ts`'s `buildDowngradeImpactReport`: for every Camp CURRENTLY
   `dataConfidence: 'VERIFIED'`, it derives what `refreshCampVerification-
   Cache` would compute for it today (read-only — writes nothing) and lists
   every Camp where the two disagree, with counts. Per the Semantic finding
   below, any Camp whose `VERIFIED` status rests solely on legacy-store
   evidence (no crawl-derived evidence recorded through the new path) WILL
   derive `proposed`/`PLACEHOLDER` the next time `refreshCampVerification-
   Cache` runs for it (any Review Apply, any new attestation on any one of
   its fields, any future bulk recheck) — this is expected, honest behavior
   per ADR-0002, not an incident, but this report turns "consider auditing
   this" into a concrete, reviewable list an operator sees BEFORE deploying,
   so admin-facing surfaces aren't surprised by an unannounced wave of
   coverage-meter/badge changes.

## Test approach

`tests/integration/verification-authority.test.ts` extends the same
real-Postgres integration-test infrastructure `docs/review-apply-module.md`
documents (`tests/integration/global-setup.ts`/`test-db.ts`'s env-var-remap
isolation, `TRUNCATE`-per-test, the `_campfit_test_db_marker` F1
defense-in-depth) — no new isolation mechanism was needed for this slice's
additional tables. `scripts/test-db-reset.ts`'s `SCHEMA_FILES` appends
migration 012 last (after 011); ordering relative to 005-011 does not matter
beyond "after `CampSchedule`/`CampPricing` exist" (created in migration
001), already satisfied. As of this slice's Wave 5, both
`verification-authority.test.ts` and `review-apply.test.ts` have zero
`it.todo` placeholders remaining and cover every AC2-AC7 case named in the
plan's Definition Of Done, including the all-9-`TrustStatus`-inputs mapping
table and the disputed-Session-caps-Camp rollup case.
