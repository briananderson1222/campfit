/**
 * tests/integration/review-apply.test.ts — AC5 integration suite for
 * `lib/admin/review-apply.ts`'s `applyProposalReview`, against a real
 * throwaway Postgres (never mocked `pg`) so the SQL itself (relation
 * replace-all, `SELECT ... FOR UPDATE`, real concurrent commits) is proven,
 * not just the TypeScript control flow. Supersedes
 * `tests/integration/_infra-smoke.test.ts` (deleted alongside this file).
 *
 * Seeding strategy: each test builds its own Camp + CampChangeProposal via
 * direct SQL (the "Current Value" / "Proposal" CONTEXT.md vocabulary), then
 * builds its Survey review session/events through the *real* production
 * helpers (`getOrCreateSurveyReviewSessionForProposal`,
 * `buildReviewSessionEvents`, `replaceSurveyReviewEvents`) rather than
 * hand-rolling `SurveyReviewSession`/`SurveyReviewEvent` row shapes — this
 * guarantees the seeded rows are exactly what the real review workbench
 * would have persisted. `applyProposalReview` is called directly (no HTTP
 * layer). `afterEach` truncates per the Test DB Provisioning Plan.
 *
 * F1 defense-in-depth: every seed/truncate/assert query in this file goes
 * through `./test-db`'s `getTestPool()` — a pool built directly from
 * `TEST_DATABASE_URL`, independent of `global-setup.ts`'s env remap — and
 * `beforeAll` awaits `assertTestDatabase()` first, which throws loudly if the
 * sentinel table `resetTestDatabase()` writes is missing. See
 * `tests/integration/test-db.ts` for the full rationale. `applyProposalReview`
 * itself (the module under test) is unaffected: it keeps using `@/lib/db`'s
 * shared pool exactly as it does in production, via `global-setup.ts`'s
 * env-var remap.
 *
 * Previously-discovered schema gap (not part of this module): the
 * `"appliedFields"`/`"priority"` columns on `"CampChangeProposal"` that
 * `lib/admin/review-repository.ts`'s `partialApprove` (pre-existing code,
 * not touched by this task) reads/writes are now tracked by
 * `prisma/migrations/011_proposal_applied_fields.sql` (an idempotent `ADD
 * COLUMN IF NOT EXISTS`), wired into `scripts/test-db-reset.ts`'s schema-file
 * order — no ad-hoc `ALTER TABLE` in this file anymore.
 */
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildReviewSessionEvents } from "@kontourai/survey/review-workbench";
import type { ReviewQueueSessionState } from "@kontourai/survey/review-workbench";

import { getPool as getProductionPool } from "@/lib/db";
import {
  applyProposalReview,
  ReviewApplyConflictError,
  ReviewApplyValueError,
  ReviewApplyEvidenceError,
  SurveyReviewSessionStaleError,
} from "@/lib/admin/review-apply";
import { descriptionRevision } from "@/lib/admin/description-source";
import { appendChoices } from "@/lib/admin/review-journal";
import { getProposal } from "@/lib/admin/review-repository";
import { campCanonicalClaimId } from "@/lib/admin/trust-projection";
import { appendEvent, appendEvidence, persistClaim } from "@/lib/admin/claim-store";
import { SESSION_SUBJECT_TYPE } from "@/lib/admin/session-identity";
import { sessionClaimId } from "@/lib/admin/verification-policy";
import { campfitSessionVocabulary } from "@/lib/trust-vocabulary";
import {
  getOrCreateSurveyReviewSessionForProposal,
  getSurveyReviewSessionForProposal,
  hashSurveyReviewSnapshot,
  type SurveyReviewSessionRecord,
} from "@/lib/admin/survey-review-sessions";
import { deriveCampApplyFromSurveySession } from "@/lib/admin/survey-review-apply";
import type { CampReviewQueueSession } from "@/lib/admin/survey-review-items";
import {
  replaceSurveyReviewEvents,
  SurveyReviewEventConflictError,
  SurveyReviewEventValidationError,
  validateSurveyReviewEventsForSession,
} from "@/lib/admin/survey-review-events";
import type { CampChangeProposal, FieldDiff, ProposedChanges } from "@/lib/admin/types";

import { assertTestDatabase, closeTestPool, getTestPool } from "./test-db";

const REVIEWER = "reviewer@campfit.test";

type SurveyDecision = "accept-proposed" | "keep-current" | "reject-proposed";

function fieldDiff(old: unknown, next: unknown, overrides: Partial<FieldDiff> = {}): FieldDiff {
  return {
    old,
    new: next,
    confidence: 0.9,
    excerpt: "Verbatim excerpt from the source page.",
    sourceUrl: "https://example.test/camp",
    mode: "update",
    ...overrides,
  };
}

async function insertCamp(
  pool: Pool,
  overrides: {
    description?: string;
    contactPhone?: string | null;
    websiteUrl?: string;
  } = {},
): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO "Camp" (slug, name, "campType", category, description, "contactPhone", "websiteUrl")
     VALUES ($1, $2, 'SUMMER_DAY', 'SPORTS', $3, $4, $5)
     RETURNING id`,
    [
      `test-camp-${randomUUID()}`,
      "Test Camp",
      overrides.description ?? "",
      overrides.contactPhone ?? null,
      overrides.websiteUrl ?? "",
    ],
  );
  return result.rows[0]!.id;
}

async function insertProposal(
  pool: Pool,
  opts: {
    campId: string;
    proposedChanges: ProposedChanges;
    status?: "PENDING" | "APPROVED" | "REJECTED" | "SKIPPED";
    crawlRunId?: string | null;
  },
): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO "CampChangeProposal" ("campId", "crawlRunId", "sourceUrl", "proposedChanges", "overallConfidence", "extractionModel", status)
     VALUES ($1, $2, 'https://example.test/camp', $3::jsonb, 0.9, 'test-extraction-model', $4)
     RETURNING id`,
    [opts.campId, opts.crawlRunId ?? null, JSON.stringify(opts.proposedChanges), opts.status ?? "PENDING"],
  );
  return result.rows[0]!.id;
}

/** Seed a Camp + CampChangeProposal, then load a real Survey review session for it. */
async function seedReview(opts: {
  proposedChanges: ProposedChanges;
  campOverrides?: Parameters<typeof insertCamp>[1];
  proposalStatus?: "PENDING" | "APPROVED" | "REJECTED" | "SKIPPED";
}): Promise<{
  campId: string;
  proposalId: string;
  proposal: CampChangeProposal;
  session: SurveyReviewSessionRecord;
}> {
  const pool = getTestPool();
  const campId = await insertCamp(pool, opts.campOverrides);
  const proposalId = await insertProposal(pool, {
    campId,
    proposedChanges: opts.proposedChanges,
    status: opts.proposalStatus,
  });
  const proposal = await getProposal(proposalId);
  if (!proposal) throw new Error("seedReview: proposal not found immediately after insert");
  const session = await getOrCreateSurveyReviewSessionForProposal(proposal, { actorId: REVIEWER });
  return { campId, proposalId, proposal, session };
}

/** Build decision events for the given `{ field: decision }` map and persist them as the real review workbench would. */
async function decide(
  session: SurveyReviewSessionRecord,
  decisionsByField: Record<string, SurveyDecision>,
  opts: { proposal?: CampChangeProposal; edits?: Record<string, unknown> } = {},
): Promise<void> {
  const decisionsByItemName: Record<string, SurveyDecision> = {};
  for (const item of session.snapshot.items) {
    const decision = decisionsByField[item.spec.target];
    if (decision) decisionsByItemName[item.metadata.name] = decision;
  }
  const events = buildReviewSessionEvents({
    ...(session.snapshot as ReviewQueueSessionState),
    decisionsByItemName,
    editedValuesByItemName: Object.fromEntries(session.snapshot.items
      .filter(item => opts.edits && Object.hasOwn(opts.edits, item.spec.target))
      .map(item => [item.metadata.name, opts.edits![item.spec.target]])),
  });
  await replaceSurveyReviewEvents({
    proposalId: session.proposalId,
    reviewSessionId: session.id,
    proposal: opts.proposal,
    events,
    actorEmail: REVIEWER,
  });
}

async function queryCamp(pool: Pool, campId: string) {
  const result = await pool.query(
    `SELECT description, "contactPhone", "fieldSources", "dataConfidence", "lastVerifiedAt" FROM "Camp" WHERE id = $1`,
    [campId],
  );
  return result.rows[0] as {
    description: string;
    contactPhone: string | null;
    fieldSources: Record<string, unknown> | null;
    dataConfidence: string;
    lastVerifiedAt: string | null;
  } | undefined;
}

async function queryProposal(pool: Pool, proposalId: string) {
  const result = await pool.query(
    `SELECT status, "appliedFields", priority FROM "CampChangeProposal" WHERE id = $1`,
    [proposalId],
  );
  return result.rows[0] as { status: string; appliedFields: string[] | null; priority: number } | undefined;
}

beforeAll(async () => {
  // F1 layer (b): refuse to run any seed/truncate query below until the
  // sentinel table confirms TEST_DATABASE_URL points at a database that was
  // actually provisioned by resetTestDatabase(). See tests/integration/
  // test-db.ts and the file-header note above.
  await assertTestDatabase();
});

afterEach(async () => {
  const pool = getTestPool();
  await pool.query(`TRUNCATE "Camp" RESTART IDENTITY CASCADE;`);
  await pool.query(`TRUNCATE "CrawlMetric";`);
  // Verification-authority cutover: applyProposalReview now persists Claim/
  // Evidence/VerificationEvent rows via recordAppliedFieldEvidence. These
  // carry no FK to "Camp" (subjectId is a plain TEXT column — see
  // verification-authority.test.ts's afterEach for the same rationale), so
  // truncating "Camp" above does not cascade into them.
  await pool.query(
    `TRUNCATE "SurfaceClaimDefinition", "SurfaceVerificationPolicy", "SurfaceClaimGroup" RESTART IDENTITY CASCADE;`,
  );
});

afterAll(async () => {
  await closeTestPool();
  // Also end the production-pool singleton the module under test
  // (applyProposalReview et al.) built via @/lib/db's env-remapped
  // TEST_DATABASE_URL, so the test process can exit cleanly.
  await getProductionPool().end();
});

describe("applyProposalReview", () => {
  it("keeps session-specific prices when a crawl proposes a camp-wide replacement",async()=>{
    const {session,campId,proposalId}=await seedReview({proposedChanges:{
      pricing: fieldDiff([], [{label:'Week',amount:500,unit:'PER_WEEK',durationWeeks:1,ageQualifier:null,discountNotes:null}]),
    }});
    const pool=getTestPool();
    await pool.query(`WITH s AS (INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate")
      VALUES ($1,'Week','2027-06-07','2027-06-11') RETURNING id)
      INSERT INTO "CampPricing" ("campId","scheduleId",label,amount,unit)
      SELECT $1,s.id,'Week',350,'PER_SESSION' FROM s`,[campId]);
    await decide(session,{pricing:'accept-proposed'});
    await expect(applyProposalReview({proposalId,reviewSessionId:session.id,reviewer:REVIEWER})).rejects.toThrow('session-specific fees');
    expect((await pool.query('SELECT FROM "CampPricing" WHERE "campId"=$1 AND "scheduleId" IS NOT NULL AND amount=350',[campId])).rowCount).toBe(1);
  });
  it("links a crawled fee to the session its label names, replacing staff links it keeps", async () => {
    const pool = getTestPool();
    const { session, campId, proposalId } = await seedReview({ proposedChanges: {
      pricing: fieldDiff([], [
        { label: 'Week 1: June 7-11 · tuition', amount: 400, unit: 'PER_SESSION', durationWeeks: null, ageQualifier: null, discountNotes: null },
        { label: 'Week 2: June 14-18 · tuition', amount: 420, unit: 'PER_SESSION', durationWeeks: null, ageQualifier: null, discountNotes: null },
        { label: 'Deposit', amount: 50, unit: 'FLAT', durationWeeks: null, ageQualifier: null, discountNotes: null },
      ]),
    } });
    await pool.query(`WITH s AS (INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate")
      VALUES ($1,'Week 1: June 7-11','2027-06-07','2027-06-11'),($1,'Week 2: June 14-18','2027-06-14','2027-06-18') RETURNING id,label)
      INSERT INTO "CampPricing" ("campId","scheduleId",label,amount,unit)
      SELECT $1,s.id,'Week 1 fee',350,'PER_SESSION' FROM s WHERE label LIKE 'Week 1%'`, [campId]);
    await decide(session, { pricing: 'accept-proposed' });
    await applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: REVIEWER });
    const { rows } = await pool.query(`SELECT p.label, p.amount::int, s.label AS session FROM "CampPricing" p
      LEFT JOIN "CampSchedule" s ON s.id = p."scheduleId" WHERE p."campId"=$1 ORDER BY p.amount`, [campId]);
    expect(rows).toEqual([
      { label: 'Deposit', amount: 50, session: null },
      { label: 'Week 1: June 7-11 · tuition', amount: 400, session: 'Week 1: June 7-11' },
      { label: 'Week 2: June 14-18 · tuition', amount: 420, session: 'Week 2: June 14-18' },
    ]);
  });
  it("protects newer staff edits while allowing the rest of a saved review", async () => {
    const { session, campId, proposalId } = await seedReview({
      proposedChanges: { description: fieldDiff("", "Old suggestion"), lunchIncluded: fieldDiff(null, true) },
    });
    await decide(session, { description: "accept-proposed", lunchIncluded: "accept-proposed" });
    const { updateAdminCampFields } = await import("@/lib/admin/camp-repository");
    await updateAdminCampFields(campId, [["description", "Current camp"]], REVIEWER);
    const apply = () => applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: REVIEWER });
    await expect(apply()).rejects.toThrow("Newer edits exist for description");
    expect((await getProposal(proposalId))?.status).toBe("PENDING");
    await decide(session, { description: "keep-current", lunchIncluded: "accept-proposed" });
    await apply();
    expect((await getTestPool().query(`SELECT description, "lunchIncluded" FROM "Camp" WHERE id=$1`, [campId])).rows[0])
      .toEqual({ description: "Current camp", lunchIncluded: true });
  });

  it("binds a family rewrite to the listing and source at handoff and again at apply", async () => {
    const { proposal, proposalId, campId, session } = await seedReview({
      proposedChanges: { description: fieldDiff("", "Pottery camp.", { excerpt: "Wheel throwing for ages 9 to 13." }) },
    });
    const pool = getTestPool();
    const edited = "Campers ages 9 to 13 try wheel throwing.";
    const note = "Explain what campers do.";
    const save = (text = edited, reason = note) => replaceSurveyReviewEvents({
      proposalId, proposal, reviewSessionId: session.id, expectedEventCount: 0, actorEmail: REVIEWER,
      events: appendChoices(session.snapshot, [], [{
        item: session.snapshot.items[0], decision: "accept-proposed", edited: text, note: reason,
        descriptionRevision: descriptionRevision(proposal),
      }]),
    });
    await expect(save(edited + " In July.")).rejects.toThrow(SurveyReviewEventValidationError);
    await expect(save(edited, "")).rejects.toThrow(SurveyReviewEventValidationError);
    await pool.query(`UPDATE "Camp" SET description='Changed elsewhere' WHERE id=$1`, [campId]);
    await expect(save()).rejects.toThrow(SurveyReviewSessionStaleError);
    await pool.query(`UPDATE "Camp" SET description='' WHERE id=$1`, [campId]);
    await save();
    expect((await queryCamp(pool, campId))?.description).toBe("");
    const journal = await pool.query(`SELECT actor, rationale FROM "SurveyReviewEvent" WHERE "proposalId"=$1 ORDER BY sequence`, [proposalId]);
    expect(journal.rows).toEqual([{ actor: REVIEWER, rationale: note }, { actor: REVIEWER, rationale: null }]);
    const apply = () => applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: REVIEWER, expectedEventCount: 2 });
    await pool.query(`UPDATE "CampChangeProposal" SET "snapshotBodyHash"='another capture' WHERE id=$1`, [proposalId]);
    await expect(apply()).rejects.toThrow(ReviewApplyConflictError);
    expect((await queryCamp(pool, campId))?.description).toBe("");
    await pool.query(`UPDATE "CampChangeProposal" SET "snapshotBodyHash"=NULL WHERE id=$1`, [proposalId]);
    await apply();
    expect((await queryCamp(pool, campId))?.description).toBe(edited);
    expect((await getProposal(proposalId))?.proposedChanges.description.new).toBe("Pottery camp.");
    const events = await pool.query(`SELECT status FROM "SurfaceVerificationEvent" WHERE "claimId"=$1`,
      [campCanonicalClaimId(campId, "description")]);
    expect(events.rows).toEqual([{ status: "proposed" }]);
  });

  it("writes the typed correction, keeps the proposed value, and credits the reviewer", async () => {
    const { session, campId, proposalId } = await seedReview({
      proposedChanges: { lunchIncluded: fieldDiff(null, true), name: fieldDiff("Test Camp", "Old Name") },
    });
    await decide(session, { lunchIncluded: "accept-proposed", name: "accept-proposed" },
      { edits: { lunchIncluded: false, name: "New Name" } });
    await applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: REVIEWER });
    const pool = getTestPool();
    expect((await pool.query(`SELECT "lunchIncluded", name FROM "Camp" WHERE id = $1`, [campId])).rows[0])
      .toEqual({ lunchIncluded: false, name: "New Name" });
    expect((await getProposal(proposalId))?.proposedChanges.name.new).toBe("Old Name");
    const evidence = await pool.query(`SELECT "sourceRef", "evidenceType" FROM "SurfaceEvidence" WHERE metadata->>'proposalId' = $1`, [proposalId]);
    expect(evidence.rows).toHaveLength(2);
    for (const row of evidence.rows) expect(row).toEqual({ sourceRef: `campfit-reviewer:${REVIEWER}`, evidenceType: "human_attestation" });
  });

  it("refuses an unusable website correction without closing the proposal", async () => {
    const { session, proposalId } = await seedReview({ proposedChanges: { websiteUrl: fieldDiff(null, "https://example.test") } });
    await decide(session, { websiteUrl: "accept-proposed" }, { edits: { websiteUrl: "invalid" } });
    await expect(applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: REVIEWER })).rejects.toBeInstanceOf(ReviewApplyValueError);
    expect((await getProposal(proposalId))?.status).toBe("PENDING");
  });

  it("case 1: full apply resolves APPROVED, applies fields, and patches fieldSources", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "", contactPhone: null },
      proposedChanges: {
        description: fieldDiff("", "A vibrant outdoor summer day camp.", { mode: "populate" }),
        contactPhone: fieldDiff(null, "303-555-0142", { mode: "populate" }),
      },
    });

    await decide(session, { description: "accept-proposed", contactPhone: "accept-proposed" });

    const result = await applyProposalReview({
      proposalId,
      reviewSessionId: session.id,
      reviewer: REVIEWER,
      keepPending: false,
    });

    expect(result.status).toBe("APPROVED");
    expect(result.kept).toBe(false);
    expect(result.appliedFields.slice().sort()).toEqual(["contactPhone", "description"]);
    expect(result.rejectedFields).toEqual([]);

    const proposalRow = await queryProposal(pool, proposalId);
    expect(proposalRow?.status).toBe("APPROVED");

    const campRow = await queryCamp(pool, campId);
    expect(campRow?.description).toBe("A vibrant outdoor summer day camp.");
    expect(campRow?.contactPhone).toBe("303-555-0142");
    expect(campRow?.fieldSources).toMatchObject({
      description: { sourceUrl: "https://example.test/camp" },
      contactPhone: { sourceUrl: "https://example.test/camp" },
    });

    // Verification-authority cutover: recomputeVerification (direct
    // isFullyVerified/UPDATE) is retired — dataConfidence/lastVerifiedAt are
    // now derived by refreshCampVerificationCache from the persisted Claim
    // ledger. Only "description" is one of the 8 Verified Camp Claim Set
    // fields (`contactPhone` is not); the other 7 required fields (campType,
    // category, registrationStatus, city, websiteUrl, ageGroups, pricing)
    // have no Claim at all yet, so the Camp cannot reach VERIFIED from this
    // apply alone — the derived, non-VERIFIED (PLACEHOLDER, the column
    // DEFAULT) outcome is itself the assertion this cutover requires,
    // per the module's field-coverage-based (not proposal-based) semantics.
    expect(campRow?.dataConfidence).toBe("PLACEHOLDER");
    expect(campRow?.lastVerifiedAt).not.toBeNull();

    // The applied "description" field's Review Decision is real, persisted
    // Evidence on its canonical Claim (recordAppliedFieldEvidence ->
    // recordEvidence), not merely a discarded validation side effect.
    const descriptionClaimId = campCanonicalClaimId(campId, "description");
    const claimRows = await pool.query<{ id: string }>(
      `SELECT id FROM "SurfaceClaimDefinition" WHERE id = $1`,
      [descriptionClaimId],
    );
    expect(claimRows.rows).toHaveLength(1);
    const eventRows = await pool.query<{ status: string }>(
      `SELECT status FROM "SurfaceVerificationEvent" WHERE "claimId" = $1`,
      [descriptionClaimId],
    );
    // This proposal has no stored snapshot, so its excerpt was never checked:
    // the value is applied, and the claim's event says proposed, not verified.
    expect(eventRows.rows).toEqual([{ status: "proposed" }]);
  });

  it("case 2: keepPending applies fields, keeps proposal PENDING at priority -1, and merges appliedFields", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "", contactPhone: null },
      proposedChanges: {
        description: fieldDiff("", "Outdoor day camp for ages 7-12.", { mode: "populate" }),
        contactPhone: fieldDiff(null, "303-555-0199", { mode: "populate" }),
      },
    });

    await decide(session, { description: "accept-proposed" });

    const firstResult = await applyProposalReview({
      proposalId,
      reviewSessionId: session.id,
      reviewer: REVIEWER,
      keepPending: true,
    });

    expect(firstResult.status).toBe("PENDING");
    expect(firstResult.kept).toBe(true);
    expect(firstResult.appliedFields).toEqual(["description"]);

    const afterFirst = await queryProposal(pool, proposalId);
    expect(afterFirst?.status).toBe("PENDING");
    expect(afterFirst?.priority).toBe(-1);
    expect(afterFirst?.appliedFields).toEqual(["description"]);

    const campAfterFirst = await queryCamp(pool, campId);
    expect(campAfterFirst?.description).toBe("Outdoor day camp for ages 7-12.");

    // Second partial approval against the same proposal / same review
    // session (still fresh — proposedChanges didn't change, only
    // appliedFields/priority metadata did) must merge into the prior
    // partial-approval fields rather than overwrite them.
    const proposalAfterFirst = await getProposal(proposalId);
    expect(proposalAfterFirst).not.toBeNull();
    await decide(session, { contactPhone: "accept-proposed" }, { proposal: proposalAfterFirst! });

    const secondResult = await applyProposalReview({
      proposalId,
      reviewSessionId: session.id,
      reviewer: REVIEWER,
      keepPending: true,
    });

    expect(secondResult.status).toBe("PENDING");
    expect(secondResult.kept).toBe(true);
    expect(secondResult.appliedFields).toEqual(["contactPhone"]);

    const afterSecond = await queryProposal(pool, proposalId);
    expect(afterSecond?.status).toBe("PENDING");
    expect(afterSecond?.priority).toBe(-1);
    expect(afterSecond?.appliedFields?.slice().sort()).toEqual(["contactPhone", "description"]);

    const campAfterSecond = await queryCamp(pool, campId);
    expect(campAfterSecond?.contactPhone).toBe("303-555-0199");
  });

  it("case 2b: concurrent keepPending applies for the same field set — the second becomes a no-op for the already-applied field, exactly one CampChangeLog row is written, and exactly one field_rejected metric row is recorded (F10)", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "", contactPhone: null },
      proposedChanges: {
        description: fieldDiff("", "Concurrent keepPending candidate description.", { mode: "populate" }),
        // A contested rejected field alongside the contested approved field
        // above: both requests derive the same rejectedFields (F10 —
        // rejectedFields isn't re-filtered under the lock the way
        // appliedFields is, so this is what proves the second (no-op)
        // request skips provenance recording entirely rather than
        // re-reporting a duplicate `field_rejected` metric row).
        contactPhone: fieldDiff(null, "303-555-0199", { mode: "populate" }),
      },
    });

    await decide(session, { description: "accept-proposed", contactPhone: "reject-proposed" });

    // Both requests derive the same approvedFields (["description"]) from
    // the same fresh review session. keepPending leaves status PENDING
    // after each commit, so — unlike the full-apply case (case 4b) — both
    // requests pass lockAndCheckProposal's PENDING re-check; the race this
    // proves closed is at the appliedFields re-filter under the lock
    // (F4), not the status check.
    const outcomes = await Promise.allSettled([
      applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: "reviewer-a@campfit.test", keepPending: true }),
      applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: "reviewer-b@campfit.test", keepPending: true }),
    ]);

    const fulfilled = outcomes.filter((o): o is PromiseFulfilledResult<Awaited<ReturnType<typeof applyProposalReview>>> => o.status === "fulfilled");
    const rejected = outcomes.filter((o): o is PromiseRejectedResult => o.status === "rejected");

    // Neither request conflicts — both are legitimate keepPending applies;
    // whichever acquires the row lock second just finds nothing new to do.
    expect(rejected).toHaveLength(0);
    expect(fulfilled).toHaveLength(2);
    for (const outcome of fulfilled) {
      expect(outcome.value.status).toBe("PENDING");
      expect(outcome.value.kept).toBe(true);
    }
    // Exactly one of the two applied the field for real; the other's
    // appliedFields is empty (idempotent no-op under the lock).
    const appliedFieldsResults = fulfilled.map((o) => o.value.appliedFields);
    expect(appliedFieldsResults.filter((f) => f.length === 1)).toHaveLength(1);
    expect(appliedFieldsResults.filter((f) => f.length === 0)).toHaveLength(1);

    const afterBoth = await queryProposal(pool, proposalId);
    expect(afterBoth?.status).toBe("PENDING");
    expect(afterBoth?.appliedFields).toEqual(["description"]);

    const campAfterBoth = await queryCamp(pool, campId);
    expect(campAfterBoth?.description).toBe("Concurrent keepPending candidate description.");

    // The core assertion: no duplicate CampChangeLog row for the field —
    // the second (no-op) apply must not have written a second entry.
    const changeLogRows = await pool.query(
      `SELECT id FROM "CampChangeLog" WHERE "campId" = $1 AND "fieldName" = 'description'`,
      [campId],
    );
    expect(changeLogRows.rows).toHaveLength(1);

    // F10: the no-op (appliedFields: []) request must skip provenance
    // recording entirely — including recordReviewDecision — so the
    // contested rejectedFields entry (`contactPhone`, derived identically by
    // both requests from the same fresh review session) is recorded exactly
    // once, not once per request.
    const rejectedMetricRows = await pool.query<{ dimensions: { field: string; proposalId: string } }>(
      `SELECT dimensions FROM "CrawlMetric" WHERE "metricName" = 'field_rejected' AND dimensions->>'field' = 'contactPhone' AND dimensions->>'proposalId' = $1`,
      [proposalId],
    );
    expect(rejectedMetricRows.rows).toHaveLength(1);
  });

  it("case 2c: F13 regression — round 2 keepPending approves nothing but rejects a newly-decided field records that field's rejection provenance (not skipped)", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "", contactPhone: null },
      proposedChanges: {
        description: fieldDiff("", "Round 1 approved description.", { mode: "populate" }),
        contactPhone: fieldDiff(null, "303-555-0111", { mode: "populate" }),
      },
    });

    await decide(session, { description: "accept-proposed" });

    const firstResult = await applyProposalReview({
      proposalId,
      reviewSessionId: session.id,
      reviewer: REVIEWER,
      keepPending: true,
    });

    expect(firstResult.status).toBe("PENDING");
    expect(firstResult.appliedFields).toEqual(["description"]);
    expect(firstResult.provenanceErrors).toEqual([]);

    // Round 2 is a legitimate, non-duplicate round: it approves nothing new
    // (decision.approvedFields is empty *from deriveDecision itself*, not
    // emptied by the under-lock re-filter) and rejects contactPhone, a field
    // never previously decided. Per F13 this must NOT be treated as the
    // duplicate-retry no-op — provenance (including the field_rejected
    // metric for contactPhone) must be recorded.
    const proposalAfterFirst = await getProposal(proposalId);
    expect(proposalAfterFirst).not.toBeNull();
    await decide(session, { contactPhone: "reject-proposed" }, { proposal: proposalAfterFirst! });

    const secondResult = await applyProposalReview({
      proposalId,
      reviewSessionId: session.id,
      reviewer: REVIEWER,
      keepPending: true,
    });

    expect(secondResult.status).toBe("PENDING");
    expect(secondResult.kept).toBe(true);
    expect(secondResult.appliedFields).toEqual([]);
    expect(secondResult.rejectedFields).toEqual(["contactPhone"]);
    expect(secondResult.provenanceErrors).toEqual([]);

    const proposalAfterSecond = await queryProposal(pool, proposalId);
    expect(proposalAfterSecond?.status).toBe("PENDING");
    expect(proposalAfterSecond?.appliedFields).toEqual(["description"]);

    const campAfterSecond = await queryCamp(pool, campId);
    expect(campAfterSecond?.contactPhone).toBeNull();

    const rejectedMetricRows = await pool.query<{ dimensions: { field: string; proposalId: string } }>(
      `SELECT dimensions FROM "CrawlMetric" WHERE "metricName" = 'field_rejected' AND dimensions->>'field' = 'contactPhone' AND dimensions->>'proposalId' = $1`,
      [proposalId],
    );
    expect(rejectedMetricRows.rows).toHaveLength(1);
  });

  it("case 2d: F14 regression — the very first keepPending call on a fresh proposal, approving nothing and rejecting one field, does not throw a NOT NULL violation on appliedFields", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "" },
      proposedChanges: {
        description: fieldDiff("", "Some proposed description.", { mode: "populate" }),
      },
    });

    await decide(session, { description: "reject-proposed" });

    // Before F14's fix, this was the very first keepPending call on this
    // proposal (its "appliedFields" column still at its column default,
    // '{}') approving nothing, so partialApprove's array_agg-over-empty-
    // unnest merge produced NULL and violated the NOT NULL constraint added
    // by migration 011 — this call must succeed instead.
    const result = await applyProposalReview({
      proposalId,
      reviewSessionId: session.id,
      reviewer: REVIEWER,
      keepPending: true,
    });

    expect(result.status).toBe("PENDING");
    expect(result.kept).toBe(true);
    expect(result.appliedFields).toEqual([]);
    expect(result.rejectedFields).toEqual(["description"]);
    expect(result.provenanceErrors).toEqual([]);

    const proposalRow = await queryProposal(pool, proposalId);
    expect(proposalRow?.status).toBe("PENDING");
    expect(proposalRow?.priority).toBe(-1);
    expect(proposalRow?.appliedFields).toEqual([]);

    const campRow = await queryCamp(pool, campId);
    expect(campRow?.description).toBe("");

    const rejectedMetricRows = await pool.query<{ dimensions: { field: string; proposalId: string } }>(
      `SELECT dimensions FROM "CrawlMetric" WHERE "metricName" = 'field_rejected' AND dimensions->>'field' = 'description' AND dimensions->>'proposalId' = $1`,
      [proposalId],
    );
    expect(rejectedMetricRows.rows).toHaveLength(1);
  });

  it("case 3: a stale survey session rejects with SurveyReviewSessionStaleError and writes nothing", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "" },
      proposedChanges: {
        description: fieldDiff("", "Original proposed description.", { mode: "populate" }),
      },
    });

    await decide(session, { description: "accept-proposed" });

    // Mutate the proposal's proposedChanges out from under the already-built
    // session snapshot — the next freshness re-derivation
    // (assertSurveyReviewSessionFreshForProposal) will hash a different
    // candidate value and detect staleness.
    await pool.query(
      `UPDATE "CampChangeProposal" SET "proposedChanges" = $1::jsonb WHERE id = $2`,
      [
        JSON.stringify({
          description: fieldDiff("", "A different extracted description.", { mode: "populate" }),
        }),
        proposalId,
      ],
    );

    await expect(
      applyProposalReview({
        proposalId,
        reviewSessionId: session.id,
        reviewer: REVIEWER,
        keepPending: false,
      }),
    ).rejects.toBeInstanceOf(SurveyReviewSessionStaleError);

    const proposalRow = await queryProposal(pool, proposalId);
    expect(proposalRow?.status).toBe("PENDING");

    const campRow = await queryCamp(pool, campId);
    expect(campRow?.description).toBe("");
  });

  it("case 4: a non-PENDING proposal rejects with ReviewApplyConflictError", async () => {
    const pool = getTestPool();
    // Seed the proposal as already-resolved (APPROVED) from the start, with
    // a session whose captured proposalStatus matches — this reaches the
    // module's own row-locked PENDING re-check (rather than being rejected
    // earlier as a "stale" session, which is what would happen if the
    // session had been built while status was still PENDING).
    const { proposalId, session } = await seedReview({
      proposedChanges: {
        description: fieldDiff("", "Some proposed description.", { mode: "populate" }),
      },
      proposalStatus: "APPROVED",
    });

    await expect(decide(session, { description: "accept-proposed" })).rejects.toBeInstanceOf(SurveyReviewEventConflictError);

    await expect(
      applyProposalReview({
        proposalId,
        reviewSessionId: session.id,
        reviewer: REVIEWER,
        keepPending: false,
      }),
    ).rejects.toBeInstanceOf(ReviewApplyConflictError);
  });

  it("case 4b: concurrent double-apply against the same PENDING proposal — exactly one fulfills, one rejects with ReviewApplyConflictError", async () => {
    const { proposalId, session } = await seedReview({
      proposedChanges: {
        description: fieldDiff("", "Concurrent apply candidate description.", { mode: "populate" }),
      },
    });

    await decide(session, { description: "accept-proposed" });

    const outcomes = await Promise.allSettled([
      applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: "reviewer-a@campfit.test", keepPending: false }),
      applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: "reviewer-b@campfit.test", keepPending: false }),
    ]);

    const fulfilled = outcomes.filter((o): o is PromiseFulfilledResult<Awaited<ReturnType<typeof applyProposalReview>>> => o.status === "fulfilled");
    const rejected = outcomes.filter((o): o is PromiseRejectedResult => o.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(ReviewApplyConflictError);
    expect(fulfilled[0]!.value.status).toBe("APPROVED");
  });

  it("case 4c: a non-PENDING proposal with a fresh-looking session rejects with ReviewApplyConflictError, not a derivation error", async () => {
    // Seed the proposal as already-resolved (APPROVED) from the start, with
    // a session whose captured proposalStatus matches (so it reads as
    // "fresh" per isSurveyReviewSessionFresh) — but deliberately skip
    // decide(), so no SurveyReviewEvent rows exist for this session. In
    // 'full' mode, deriveCampApplyFromSurveySession requires every item
    // resolved and would throw SurveyReviewApplyError (mapped to 400) for
    // this session on its own. The fast-fail immediately after getProposal
    // must reject with ReviewApplyConflictError before ever reaching that
    // derivation step, proving the 409 wins over the 400 for a proposal
    // that is already resolved.
    const { proposalId, session } = await seedReview({
      proposedChanges: {
        description: fieldDiff("", "Some other proposed description.", { mode: "populate" }),
      },
      proposalStatus: "APPROVED",
    });

    await expect(
      applyProposalReview({
        proposalId,
        reviewSessionId: session.id,
        reviewer: REVIEWER,
        keepPending: false,
      }),
    ).rejects.toBeInstanceOf(ReviewApplyConflictError);
  });

  it("case 5: relation replace-all deletes prior ageGroups/pricing rows and inserts exactly the new set", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      proposedChanges: {
        ageGroups: fieldDiff(
          [{ label: "Old Age Group", minAge: 5, maxAge: 8, minGrade: null, maxGrade: null }],
          [{ label: "New Age Group", minAge: 6, maxAge: 10, minGrade: null, maxGrade: null }],
        ),
        pricing: fieldDiff(
          [{ label: "Old Price", amount: 100, unit: "PER_WEEK", durationWeeks: 1, ageQualifier: null, discountNotes: null }],
          [{ label: "New Price", amount: 150, unit: "PER_WEEK", durationWeeks: 1, ageQualifier: null, discountNotes: null }],
        ),
      },
    });

    await pool.query(
      `INSERT INTO "CampAgeGroup" (id, "campId", label, "minAge", "maxAge") VALUES (gen_random_uuid()::text, $1, 'Old Age Group', 5, 8)`,
      [campId],
    );
    await pool.query(
      `INSERT INTO "CampPricing" (id, "campId", label, amount, unit) VALUES (gen_random_uuid()::text, $1, 'Old Price', 100, 'PER_WEEK')`,
      [campId],
    );

    await decide(session, { ageGroups: "accept-proposed", pricing: "accept-proposed" });

    const result = await applyProposalReview({
      proposalId,
      reviewSessionId: session.id,
      reviewer: REVIEWER,
      keepPending: false,
    });

    expect(result.status).toBe("APPROVED");
    expect(result.appliedFields.slice().sort()).toEqual(["ageGroups", "pricing"]);

    const ageGroups = await pool.query(`SELECT label, "minAge", "maxAge" FROM "CampAgeGroup" WHERE "campId" = $1`, [campId]);
    expect(ageGroups.rows).toEqual([{ label: "New Age Group", minAge: 6, maxAge: 10 }]);

    const pricing = await pool.query(`SELECT label, amount, unit FROM "CampPricing" WHERE "campId" = $1`, [campId]);
    expect(pricing.rows).toEqual([{ label: "New Price", amount: "150.00", unit: "PER_WEEK" }]);
  });

  it("case 5b: schedules keyed-upsert preserves a matched session's id across re-approval, archives (not deletes) a dropped session, and inserts a genuinely new one", async () => {
    const pool = getTestPool();
    const { campId, proposalId: firstProposalId, session: firstSession } = await seedReview({
      proposedChanges: {
        schedules: fieldDiff(
          [],
          [
            { label: "Session A", startDate: "2026-07-06", endDate: "2026-07-10", startTime: "09:00", endTime: "15:00", earlyDropOff: null, latePickup: null },
            { label: "Session B", startDate: "2026-07-13", endDate: "2026-07-17", startTime: null, endTime: null, earlyDropOff: null, latePickup: null },
          ],
        ),
      },
    });

    await decide(firstSession, { schedules: "accept-proposed" });
    const firstResult = await applyProposalReview({
      proposalId: firstProposalId,
      reviewSessionId: firstSession.id,
      reviewer: REVIEWER,
      keepPending: false,
    });
    expect(firstResult.appliedFields).toEqual(["schedules"]);

    const afterFirst = await pool.query<{ id: string; label: string }>(
      `SELECT id, label FROM "CampSchedule" WHERE "campId" = $1 AND "archivedAt" IS NULL ORDER BY label`,
      [campId],
    );
    expect(afterFirst.rows.map((r) => r.label)).toEqual(["Session A", "Session B"]);
    const sessionAId = afterFirst.rows.find((r) => r.label === "Session A")!.id;
    const sessionBId = afterFirst.rows.find((r) => r.label === "Session B")!.id;

    // Second Review: "Session A" re-appears unchanged (same label+dates,
    // slightly different startTime — the natural key ignores startTime, so
    // this must still be a match, not a rename), "Session B" is dropped, and
    // a genuinely new "Session C" is added.
    const secondProposalId = await (async () => {
      const insertResult = await pool.query<{ id: string }>(
        `INSERT INTO "CampChangeProposal" ("campId", "sourceUrl", "proposedChanges", "overallConfidence", "extractionModel", status)
         VALUES ($1, 'https://example.test/camp', $2::jsonb, 0.9, 'test-extraction-model', 'PENDING')
         RETURNING id`,
        [
          campId,
          JSON.stringify({
            schedules: fieldDiff(
              [
                { label: "Session A", startDate: "2026-07-06", endDate: "2026-07-10", startTime: "09:00", endTime: "15:00", earlyDropOff: null, latePickup: null },
                { label: "Session B", startDate: "2026-07-13", endDate: "2026-07-17", startTime: null, endTime: null, earlyDropOff: null, latePickup: null },
              ],
              [
                { label: "Session A", startDate: "2026-07-06", endDate: "2026-07-10", startTime: "10:00", endTime: "16:00", earlyDropOff: null, latePickup: null },
                { label: "Session C", startDate: "2026-08-03", endDate: "2026-08-07", startTime: null, endTime: null, earlyDropOff: null, latePickup: null },
              ],
              // A crawl's time is applied only with its own citation (review-apply.ts, sessionRowsToApply).
              { rowCitations: [{ excerpt: "Session A: July 6-10", times: [{ excerpt: "10am-4pm" }] }, { excerpt: "Session C: Aug 3-7" }] },
            ),
          }),
        ],
      );
      return insertResult.rows[0]!.id;
    })();
    const secondProposal = await getProposal(secondProposalId);
    if (!secondProposal) throw new Error("case 5b: second proposal not found immediately after insert");
    const secondSession = await getOrCreateSurveyReviewSessionForProposal(secondProposal, { actorId: REVIEWER });

    await decide(secondSession, { schedules: "accept-proposed" });
    const secondResult = await applyProposalReview({
      proposalId: secondProposalId,
      reviewSessionId: secondSession.id,
      reviewer: REVIEWER,
      keepPending: false,
    });
    expect(secondResult.appliedFields).toEqual(["schedules"]);

    const allRows = await pool.query<{ id: string; label: string; archivedAt: string | null; startTime: string | null }>(
      `SELECT id, label, "archivedAt", "startTime" FROM "CampSchedule" WHERE "campId" = $1 ORDER BY label`,
      [campId],
    );
    // Session A: same id, updated startTime, not archived (matched in place).
    const sessionARow = allRows.rows.find((r) => r.label === "Session A")!;
    expect(sessionARow.id).toBe(sessionAId);
    expect(sessionARow.archivedAt).toBeNull();
    expect(sessionARow.startTime).toBe("10:00");

    // Session B: same id, now archived (soft-archive, not deleted).
    const sessionBRow = allRows.rows.find((r) => r.label === "Session B")!;
    expect(sessionBRow.id).toBe(sessionBId);
    expect(sessionBRow.archivedAt).not.toBeNull();

    // Session C: a freshly inserted, non-archived row.
    const sessionCRow = allRows.rows.find((r) => r.label === "Session C")!;
    expect(sessionCRow.archivedAt).toBeNull();

    expect(allRows.rows).toHaveLength(3);
  });

  it("case 6: a post-commit provenance failure (recordReviewDecision) is tolerated and surfaced, not thrown, and the apply is still committed", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "" },
      proposedChanges: {
        description: fieldDiff("", "Description that should still be committed.", { mode: "populate" }),
      },
    });

    await decide(session, { description: "accept-proposed" });

    // Force recordReviewDecision's CrawlMetric insert to fail post-commit,
    // without touching lib/admin/review-apply.ts or metrics-repository.ts:
    // rename the table away for the duration of this call, then restore it.
    await pool.query(`ALTER TABLE "CrawlMetric" RENAME TO "CrawlMetric_disabled_for_case6"`);
    let result: Awaited<ReturnType<typeof applyProposalReview>>;
    try {
      result = await applyProposalReview({
        proposalId,
        reviewSessionId: session.id,
        reviewer: REVIEWER,
        keepPending: false,
      });
    } finally {
      await pool.query(`ALTER TABLE "CrawlMetric_disabled_for_case6" RENAME TO "CrawlMetric"`);
    }

    expect(result.status).toBe("APPROVED");
    expect(result.provenanceErrors).toHaveLength(1);
    expect(result.provenanceErrors[0]!.step).toBe("recordReviewDecision");
    expect(result.provenanceErrors[0]!.message).toBeTruthy();

    // The apply's own writes (Camp fields + proposal status) already
    // committed before the post-commit provenance step ran — re-query to
    // prove they survive the provenance failure.
    const proposalRow = await queryProposal(pool, proposalId);
    expect(proposalRow?.status).toBe("APPROVED");

    const campRow = await queryCamp(pool, campId);
    expect(campRow?.description).toBe("Description that should still be committed.");
  });

  it("case 7: when the review record cannot be written, nothing is applied and the proposal stays pending", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "" },
      proposedChanges: {
        description: fieldDiff("", "Not committed: the review record could not be written.", { mode: "populate" }),
      },
    });

    await decide(session, { description: "accept-proposed" });

    // The evidence write runs inside the apply transaction. Make it fail by
    // renaming its table for the duration of the call.
    await pool.query(`ALTER TABLE "SurfaceEvidence" RENAME TO "SurfaceEvidence_disabled_for_case7"`);
    let refusal: unknown;
    try {
      refusal = await applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: REVIEWER, keepPending: false })
        .then(() => null, (error: unknown) => error);
    } finally {
      await pool.query(`ALTER TABLE "SurfaceEvidence_disabled_for_case7" RENAME TO "SurfaceEvidence"`);
    }

    expect(refusal).toBeInstanceOf(ReviewApplyEvidenceError);
    expect((await queryProposal(pool, proposalId))?.status).toBe("PENDING");
    expect((await queryCamp(pool, campId))?.description).toBe("");
    const changeLogRows = await pool.query(`SELECT id FROM "CampChangeLog" WHERE "campId" = $1`, [campId]);
    expect(changeLogRows.rows).toHaveLength(0);
  });

  it("case 8 (V3 fix, AC6 end-to-end): approving a Proposal that removes a Session with a persisted Claim, via the live applyProposalReview path, yields a revoked VerificationEvent for that Session's Claim", async () => {
    const pool = getTestPool();
    const campId = await insertCamp(pool);

    // Seed an existing, non-archived Session directly (bypassing an initial
    // Review Apply — session-identity.ts's natural-key matching only cares
    // about the current CampSchedule rows, not how they got there).
    const { rows: [scheduleRow] } = await pool.query<{ id: string }>(
      `INSERT INTO "CampSchedule" (id, "campId", label, "startDate", "endDate")
       VALUES (gen_random_uuid()::text, $1, 'Session A', '2026-07-06', '2026-07-10')
       RETURNING id`,
      [campId],
    );
    const scheduleId = scheduleRow!.id;

    // A real, already-persisted Claim for this Session — proves the "revoked"
    // event lands on genuine, pre-existing audit history, not a fixture.
    const claimId = sessionClaimId(scheduleId, "dates");
    await persistClaim(pool, {
      id: claimId,
      subjectType: SESSION_SUBJECT_TYPE,
      subjectId: scheduleId,
      facet: campfitSessionVocabulary.facet,
      claimType: campfitSessionVocabulary.claimTypes.dates,
      fieldOrBehavior: "dates",
    });
    await appendEvidence(pool, {
      id: `${claimId}.evidence.crawl_observation`,
      claimId,
      evidenceType: "crawl_observation",
      method: "observation",
      sourceRef: "https://example.test/camp",
      excerptOrSummary: "Session A dates sourced from the provider's own schedule listing.",
      observedAt: new Date().toISOString(),
      collectedBy: "campfit-crawler",
    });
    await appendEvent(pool, {
      id: `${claimId}.event.verified`,
      claimId,
      status: "verified",
      type: "verification",
      actor: "campfit-crawler",
      method: "observation",
      evidenceIds: [`${claimId}.evidence.crawl_observation`],
      createdAt: new Date().toISOString(),
    });

    // A Proposal whose `schedules` diff drops Session A entirely (old: one
    // session, new: none) — the live archive path this fix wires up.
    const proposalId = await insertProposal(pool, {
      campId,
      proposedChanges: {
        schedules: fieldDiff(
          [{ label: "Session A", startDate: "2026-07-06", endDate: "2026-07-10", startTime: null, endTime: null, earlyDropOff: null, latePickup: null }],
          [],
        ),
      },
    });
    const proposal = await getProposal(proposalId);
    if (!proposal) throw new Error("case 8: proposal not found immediately after insert");
    const session = await getOrCreateSurveyReviewSessionForProposal(proposal, { actorId: REVIEWER });
    await decide(session, { schedules: "accept-proposed" });

    const result = await applyProposalReview({
      proposalId,
      reviewSessionId: session.id,
      reviewer: REVIEWER,
      keepPending: false,
    });

    expect(result.status).toBe("APPROVED");
    expect(result.appliedFields).toEqual(["schedules"]);
    // The revocation succeeded — no provenanceError for it.
    expect(result.provenanceErrors.map((e) => e.step)).not.toContain("revokeArchivedSessionClaims");

    // The Session itself is archived (pre-existing coverage, case 5b).
    const scheduleAfter = await pool.query<{ archivedAt: string | null }>(
      `SELECT "archivedAt" FROM "CampSchedule" WHERE id = $1`,
      [scheduleId],
    );
    expect(scheduleAfter.rows[0]?.archivedAt).not.toBeNull();

    // The NEW assertion this fix delivers: a `revoked` VerificationEvent now
    // exists for the archived Session's already-persisted Claim, produced by
    // the LIVE applyProposalReview path — not by calling
    // revokeArchivedSessionClaims directly (that's verification-authority.
    // test.ts's unit-level coverage of the same function).
    const revokedEvents = await pool.query<{ claimId: string; status: string; method: string }>(
      `SELECT "claimId", status, method FROM "SurfaceVerificationEvent" WHERE "claimId" = $1 AND status = 'revoked'`,
      [claimId],
    );
    expect(revokedEvents.rows).toEqual([{ claimId, status: "revoked", method: "review-apply" }]);
  });
});

/**
 * Queue-binding attestation (@kontourai/survey 2.4.0, campfit#152): a review
 * decision is only projectable against the exact queue bytes it was recorded
 * against. The binding is taken ONCE — by
 * `getOrCreateSurveyReviewSessionForProposal`, when the round opens, in the
 * same transaction as the queue row — and every later read/apply validates
 * the stored queue against that STORED binding, never one recomputed from the
 * bytes being checked.
 *
 * The discriminating tamper below is the coordinated one: the snapshot's
 * bytes are edited AND the `snapshotHash` column is rewritten to agree — the
 * exact "digest a writer recomputes as it saves" tautology (survey#213 /
 * fieldwork#60) that a stored-hash-vs-stored-bytes comparison can never see.
 * Only the open-time binding refuses it.
 */
describe("queue-binding attestation", () => {
  /** Post-open queue edit that keeps the item set (so only bytes move). */
  function tamperSnapshot(snapshot: CampReviewQueueSession): CampReviewQueueSession {
    const clone = JSON.parse(JSON.stringify(snapshot)) as CampReviewQueueSession;
    return {
      ...clone,
      notesByItemName: { [clone.items[0]!.metadata.name]: "note injected after the round opened" },
    };
  }

  /** Coordinated write: edited queue + a snapshotHash recomputed to agree with it. Binding left as opened. */
  async function tamperStoredQueue(session: SurveyReviewSessionRecord): Promise<CampReviewQueueSession> {
    const tampered = tamperSnapshot(session.snapshot);
    await getTestPool().query(
      `UPDATE "SurveyReviewSession" SET snapshot = $1::jsonb, "snapshotHash" = $2 WHERE id = $3`,
      [JSON.stringify(tampered), hashSurveyReviewSnapshot(tampered), session.id],
    );
    return tampered;
  }

  it("honest round-trip: the round opens with a persisted binding and an untouched queue applies cleanly", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "" },
      proposedChanges: {
        description: fieldDiff("", "Bound proposed description.", { mode: "populate" }),
      },
    });

    // The binding was persisted beside the queue when the round opened, and
    // it attests exactly the stored queue: same digest the session row
    // carries, same item set, same session name.
    expect(session.binding).not.toBeNull();
    expect(session.binding!.kind).toBe("ReviewQueueBinding");
    expect(session.binding!.spec.snapshotHash).toBe(session.snapshotHash);
    expect(session.binding!.spec.itemNames).toEqual(
      session.snapshot.items.map((item) => item.metadata.name).sort(),
    );

    await decide(session, { description: "accept-proposed" });
    const result = await applyProposalReview({
      proposalId,
      reviewSessionId: session.id,
      reviewer: REVIEWER,
      keepPending: false,
    });

    expect(result.status).toBe("APPROVED");
    expect(result.appliedFields).toEqual(["description"]);
    const campRow = await queryCamp(pool, campId);
    expect(campRow?.description).toBe("Bound proposed description.");
  });

  it("read: refuses a queue edited after the round opened, even when the hash column was rewritten to agree", async () => {
    const { proposalId, session } = await seedReview({
      proposedChanges: {
        description: fieldDiff("", "Description under review.", { mode: "populate" }),
      },
    });

    await tamperStoredQueue(session);

    // The stored hash agrees with the stored bytes (the tautology), so only
    // the open-time binding can notice the queue moved.
    await expect(
      getSurveyReviewSessionForProposal({ proposalId, reviewSessionId: session.id }),
    ).rejects.toBeInstanceOf(SurveyReviewSessionStaleError);
  });

  it("apply: refuses the same coordinated post-open edit end-to-end and writes nothing", async () => {
    const pool = getTestPool();
    const { campId, proposalId, session } = await seedReview({
      campOverrides: { description: "" },
      proposedChanges: {
        description: fieldDiff("", "Honest proposed description.", { mode: "populate" }),
      },
    });

    // Decisions recorded against the honest queue, THEN the queue moves.
    await decide(session, { description: "accept-proposed" });
    await tamperStoredQueue(session);

    await expect(
      applyProposalReview({
        proposalId,
        reviewSessionId: session.id,
        reviewer: REVIEWER,
        keepPending: false,
      }),
    ).rejects.toBeInstanceOf(SurveyReviewSessionStaleError);

    const proposalRow = await queryProposal(pool, proposalId);
    expect(proposalRow?.status).toBe("PENDING");
    const campRow = await queryCamp(pool, campId);
    expect(campRow?.description).toBe("");
  });

  it("apply kernel: the binding refuses a moved queue independently of the read-path guard", async () => {
    // Direct call into deriveCampApplyFromSurveySession — bypassing
    // getSurveyReviewSessionForProposal's own refusal — so this test stays
    // red if ONLY the kernel's binding assertion is removed. The record-level
    // snapshotHash is deliberately recomputed to agree with the moved bytes,
    // so the pre-existing freshness comparison passes and the binding is the
    // sole refusing guard.
    const { proposal, session } = await seedReview({
      proposedChanges: {
        description: fieldDiff("", "Kernel-guard description.", { mode: "populate" }),
      },
    });

    const tampered = tamperSnapshot(session.snapshot);
    const events = buildReviewSessionEvents({
      ...(tampered as ReviewQueueSessionState),
      decisionsByItemName: { [tampered.items[0]!.metadata.name]: "accept-proposed" },
    });

    expect(() =>
      deriveCampApplyFromSurveySession({
        proposal,
        session: tampered,
        events,
        mode: "full",
        serverSession: {
          sessionName: session.sessionName,
          snapshotHash: hashSurveyReviewSnapshot(tampered),
          updatedAt: session.updatedAt,
          binding: session.binding!,
        },
      }),
    ).toThrow(SurveyReviewSessionStaleError);
  });

  it("events path: the stored binding refuses event writes derived against a moved queue", async () => {
    // Direct call into validateSurveyReviewEventsForSession — the function
    // that passes the stored binding to deriveServerReviewSessionApplyResult —
    // with a record whose snapshotHash agrees with the moved bytes, so the
    // binding pass-through is the sole refusing guard.
    const { session } = await seedReview({
      proposedChanges: {
        description: fieldDiff("", "Events-guard description.", { mode: "populate" }),
      },
    });

    const tampered = tamperSnapshot(session.snapshot);
    const events = buildReviewSessionEvents({
      ...(tampered as ReviewQueueSessionState),
      decisionsByItemName: { [tampered.items[0]!.metadata.name]: "accept-proposed" },
    });

    expect(() =>
      validateSurveyReviewEventsForSession(
        {
          ...session,
          snapshot: tampered,
          snapshotHash: hashSurveyReviewSnapshot(tampered),
        },
        events,
      ),
    ).toThrow(SurveyReviewEventValidationError);
  });

  it("read: refuses a binding taken for a different session's queue", async () => {
    const foreign = await seedReview({
      proposedChanges: {
        description: fieldDiff("", "Foreign session description.", { mode: "populate" }),
      },
    });
    const target = await seedReview({
      proposedChanges: {
        contactPhone: fieldDiff(null, "555-0100"),
      },
    });

    // Swap in the OTHER round's binding. The stored hash still agrees with
    // the stored bytes and the queue still matches the proposal, so the two
    // pre-existing hash comparisons both pass — only the binding's item-set/
    // digest comparison can refuse.
    await getTestPool().query(
      `UPDATE "SurveyReviewSession" SET binding = $1::jsonb WHERE id = $2`,
      [JSON.stringify(foreign.session.binding), target.session.id],
    );

    await expect(
      getSurveyReviewSessionForProposal({
        proposalId: target.proposalId,
        reviewSessionId: target.session.id,
      }),
    ).rejects.toBeInstanceOf(SurveyReviewSessionStaleError);
  });

  it("open: a session carrying a foreign binding is recreated with its own, never served as fresh", async () => {
    const foreign = await seedReview({
      proposedChanges: {
        description: fieldDiff("", "Foreign session description.", { mode: "populate" }),
      },
    });
    const target = await seedReview({
      proposedChanges: {
        contactPhone: fieldDiff(null, "555-0100"),
      },
    });

    await getTestPool().query(
      `UPDATE "SurveyReviewSession" SET binding = $1::jsonb WHERE id = $2`,
      [JSON.stringify(foreign.session.binding), target.session.id],
    );

    // The open path must treat the unattested row as not-fresh and mint a
    // NEW round with its own binding — not hand the tampered one back.
    const reopened = await getOrCreateSurveyReviewSessionForProposal(target.proposal, { actorId: REVIEWER });
    expect(reopened.id).not.toBe(target.session.id);
    expect(reopened.binding).not.toBeNull();
    expect(reopened.binding!.spec.snapshotHash).toBe(reopened.snapshotHash);
  });
});
