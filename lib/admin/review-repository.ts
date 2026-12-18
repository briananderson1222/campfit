import { rememberKeptFields } from './review-kept';
import { providerReport, missingReport, pickupReport } from './provider-attention';
import { OLDER_FOLLOW_UP_SQL, type olderInstructions } from './review-resolution';
import { recordProgramDateMatch } from '@/lib/ingestion/recrawl-freshness';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import type { Camp } from '@/lib/types';
import { checkReviewEvidence, type ReviewEvidence } from './review-evidence';
import { createCampfitSnapshotStore } from '@/lib/ingestion/traverse-snapshot-store';
import { PAST_REGISTRATION_SQL, NEWER_FIELDS_SQL, CONTEXT_FIELDS_SQL, SUPERSEDED_FIELDS_SQL, INDIVIDUAL_REVIEW_SQL } from './review-conflicts';
import type { ReportType } from '@/lib/camp-report';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';
import { NO_REVIEW_WORK_SQL, UNTOUCHED_REVIEW_SQL, UPCOMING_CHANGE_SQL } from './crawl-queue';
import { lockCampClaims } from './unreviewed-change';
import type { Pool, PoolClient } from 'pg';
import type { SnapshotStore } from '@kontourai/traverse/fetch';

import { getPool } from '@/lib/db';
import type { CampChangeProposal, ProposedChanges, ProposalStatus } from './types';
import { communityScopeSql } from './community-access';
import { getCampFieldTimeline } from './field-metadata';
import { CAMP_SCALAR_FIELDS } from './proposal-fields';
import { deriveFieldCorroboration, type FieldCorroboration, type ProposalHistoryRow } from './claim-corroboration';
import { evaluateShadowAutoAccept } from './shadow-auto-accept';
import { resolveProposalSnapshots } from './shadow-auto-accept-read';
import { isBatchSelectableFieldClaim, reviewCaution } from './proposal-classification';

export type ReviewVersion = {
  id: string;
  reviewSessionId: string;
  expectedEventCount: number;
  appliedFields: string[];
};

// Lock first, then read the journal in a new statement. A save racing the
// lock can commit while we wait. Its events must be visible to this check.
async function lockReviewVersion(client: PoolClient, opts: ReviewVersion, campId?: string) {
  const locked = await client.query(
    `SELECT id FROM "CampChangeProposal" WHERE id = $1 AND status = 'PENDING'
       AND "appliedFields" @> $2::text[] AND "appliedFields" <@ $2::text[]
       AND ($3::text IS NULL OR "campId"=$3) FOR UPDATE`,
    [opts.id, opts.appliedFields, campId ?? null],
  );
  if (!locked.rowCount) return false;
  const journal = await client.query(
    `SELECT count(e.id) AS count FROM "SurveyReviewSession" s
       LEFT JOIN "SurveyReviewEvent" e ON e."reviewSessionId" = s.id
       WHERE s.id = $1 AND s."proposalId" = $2 GROUP BY s.id`,
    [opts.reviewSessionId, opts.id],
  );
  return Number(journal.rows[0]?.count) === opts.expectedEventCount;
}

export async function createProposal(opts: {
  campId: string;
  crawlRunId: string;
  scheduleBaseline?: Camp;
  /** Recheck pending work inside the write transaction. */
  refreshGuard?: 'empty' | 'stale' | 'manual' | ReviewVersion;
  sourceUrl: string;
  rawExtraction: Record<string, unknown>;
  proposedChanges: ProposedChanges;
  overallConfidence: number;
  extractionModel: string;
  /**
   * Snapshot provenance (migration 015_proposal_snapshot_ref.sql — both
   * columns already exist, nullable). Optional and additive: absent (or
   * explicitly `null`, e.g. when the underlying traverse fetch never
   * captured a snapshot) stays `null` on the row rather than a fabricated
   * value. Populated by both `runCrawlPipeline` strategies as of
   * campfit#97 — see crawl-pipeline.ts's two `createProposal` call sites.
   */
  snapshotRef?: string | null;
  snapshotBodyHash?: string | null;
}): Promise<string> {
  // The new proposal supersedes the camp's older PENDING ones. Insert and
  // supersede are one transaction, insert first: if the insert fails nothing
  // is skipped, so a pending proposal is only ever replaced by one that
  // exists. A per-camp transaction lock serializes concurrent writers, so two
  // crawls of one camp finishing together leave exactly one PENDING (the
  // later one), never zero and never two.
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // The camp lock first (the lock order in unreviewed-change.ts): a review
    // apply holds it while it locks this camp's proposal rows, so taking it
    // here first means a crawl waits for the apply instead of deadlocking
    // with it over the Camp and proposal rows.
    await lockCampClaims(client, opts.campId);
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`camp-proposal:${opts.campId}`]);
    // A new representative response can arrive during the crawl, including
    // after a reviewer explicitly requested a replacement. Preserve it.
    const feedback = await client.query(`SELECT FROM "CampReport" r JOIN "CampChangeProposal" p
      ON p.id=r."providerProposal" WHERE p."campId"=$1 AND p.status='PENDING' AND r.status='PENDING' LIMIT 1`,[opts.campId]);
    if (feedback.rowCount) throw new Error('review-preserved: provider feedback is awaiting review.');
    if (opts.refreshGuard === 'stale' || typeof opts.refreshGuard === 'object') {
      // Even an untouched queue entry can have a newer listing under it.
      // Never replace it with a capture made while staff were editing.
      const stable = await client.query(
        `SELECT FROM "Camp" c JOIN "CrawlRun" r ON r.id=$3
         WHERE c.id=$1 AND c."websiteUrl"=$2
           AND NOT EXISTS (SELECT FROM "CampChangeLog" edit
             WHERE edit."campId"=c.id AND edit."changedAt">r."startedAt")`,
        [opts.campId, opts.sourceUrl, opts.crawlRunId],
      );
      if (!stable.rowCount || !opts.snapshotRef || !opts.snapshotBodyHash || opts.rawExtraction.incomplete ||
          !Object.keys(opts.proposedChanges).length) {
        throw new Error('review-preserved: listing changed or the new capture was incomplete.');
      }
    }
    if (typeof opts.refreshGuard === 'object') {
      // A reviewer requested a replacement. Keep the old review on a failed,
      // empty or partial crawl, a source change or any intervening decision.
      const version = opts.refreshGuard;
      const other = await client.query(
        `SELECT FROM "CampChangeProposal" WHERE "campId"=$1 AND status='PENDING' AND id<>$2`,
        [opts.campId, version.id],
      );
      if (other.rowCount || !await lockReviewVersion(client, version, opts.campId)) {
        throw new Error('review-preserved: the review changed during the crawl.');
      }
    } else if (opts.refreshGuard) {
      // A later staff edit to the exact field retires its old suggestion.
      // Related edits alone never justify dropping an outstanding field.
      const { rows } = await client.query<{ untouched: boolean; covered: boolean }>(`
        SELECT (${opts.refreshGuard === 'manual' ? NO_REVIEW_WORK_SQL : UNTOUCHED_REVIEW_SQL}
          AND ($3::boolean OR proposal."sourceUrl"=$4)) AS untouched,
          NOT EXISTS (SELECT 1 FROM jsonb_object_keys(proposal."proposedChanges") AS f(key)
            WHERE NOT (f.key = ANY($2::text[]))
              AND NOT EXISTS (SELECT FROM "CampChangeLog" edit
                WHERE edit."campId"=proposal."campId" AND edit."changedAt">proposal."createdAt"
                  AND edit."proposalId" IS DISTINCT FROM proposal.id AND edit."fieldName"=f.key)) AS covered
        FROM "CampChangeProposal" proposal
        WHERE proposal."campId" = $1 AND proposal.status = 'PENDING' FOR UPDATE OF proposal`,
        [opts.campId, Object.keys(opts.proposedChanges), opts.refreshGuard !== 'stale', opts.sourceUrl]);
      const preserve = opts.refreshGuard === 'manual' ? rows.some(row => !row.untouched)
        : opts.refreshGuard === 'empty' ? rows.length > 0
        : rows.length !== 1 || !rows[0].untouched || !rows[0].covered;
      if (preserve) {
        throw new Error('review-preserved: open review changed, has reviewer work, or contains evidence missing from this extraction.');
      }
    }
    if (opts.scheduleBaseline) {
      // Commit the limited read and proposal together, with every existing
      // session still in place and no prior rejection of these additions.
      const baseline = opts.scheduleBaseline;
      const safe = await client.query(
        `SELECT FROM "Camp" c JOIN "CrawlRun" r ON r.id=$2
        WHERE c.id=$1 AND ${PUBLIC_CAMP_SQL} AND c."providerId" IS NOT DISTINCT FROM $3
        AND NOT EXISTS (SELECT FROM "CampChangeLog" edit
          WHERE edit."campId"=c.id AND edit."changedAt">r."startedAt")
        AND NOT EXISTS (SELECT FROM "CampChangeProposal" prior WHERE prior."campId"=c.id
          AND prior."proposedChanges"#>'{schedules,new}'=$4::jsonb AND prior.status IN ('REJECTED','SKIPPED'))
        FOR UPDATE OF c`,
        [
          opts.campId,
          opts.crawlRunId,
          baseline.providerId ?? null,
          JSON.stringify(opts.proposedChanges.schedules?.new),
        ],
      );
      if (
        !safe.rowCount ||
        !opts.snapshotRef ||
        !opts.snapshotBodyHash ||
        Object.keys(opts.proposedChanges).length !== 1 ||
        baseline.id !== opts.campId ||
        baseline.websiteUrl !== opts.sourceUrl ||
        opts.refreshGuard !== 'empty' ||
        opts.proposedChanges.schedules?.mode !== 'add_items' ||
        !(await recordProgramDateMatch(client, baseline))
      )
        throw new Error('review-preserved: schedule changed or options were previously declined.');
    }
    // `createdAt` is stamped here, after the lock, not by the column default
    // (`now()`, the transaction's start, taken before the lock wait). Whoever
    // takes the lock last then also has the latest `createdAt`, so the crawl's
    // "latest proposal" (ordered by `createdAt`) is the surviving PENDING one.
    const result = await client.query<{ id: string }>(
      `INSERT INTO "CampChangeProposal"
         ("campId", "crawlRunId", "sourceUrl", "rawExtraction", "proposedChanges", "overallConfidence", "extractionModel", "snapshotRef", "snapshotBodyHash", "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, clock_timestamp()) RETURNING id`,
      [opts.campId, opts.crawlRunId, opts.sourceUrl,
       JSON.stringify(opts.rawExtraction), JSON.stringify(opts.proposedChanges),
       opts.overallConfidence, opts.extractionModel,
       opts.snapshotRef ?? null, opts.snapshotBodyHash ?? null]
    );
    const id = result.rows[0]!.id;
    await client.query(
      `UPDATE "CampChangeProposal"
       SET status = 'SKIPPED',
           "reviewerNotes" = COALESCE("reviewerNotes", '') || ' [Superseded by newer crawl]',
           "reviewedAt" = now()
       WHERE "campId" = $1 AND status = 'PENDING' AND id <> $2`,
      [opts.campId, id]
    );
    await client.query('COMMIT');
    return id;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Shared WHERE-clause/param builder for the "pending Camp proposal" base
 * query — factored out of `getPendingProposals` (campfit#51, Wave 2 Task
 * 2.1) so `getRankedReviewQueue` (below) shares the SAME filter semantics
 * (status/minConfidence/campId/providerId/community scope) rather than
 * duplicating them. Returns only the WHERE clause + its positional param
 * values; callers append their own SELECT/JOIN/ORDER BY/LIMIT.
 */
function buildPendingProposalsBaseQuery(opts: {
  minConfidence?: number;
  campId?: string;
  providerId?: string;
  runId?: string;
  focus?: string;
  communitySlugs?: string[];
}): { whereClause: string; filterValues: unknown[]; communityScopeClause: string } {
  const { minConfidence = 0, campId, providerId, communitySlugs } = opts;
  const filters = [`p.status = 'PENDING'`, `p."overallConfidence" >= $1`];
  const filterValues: unknown[] = [minConfidence];
  const communityScope = communityScopeSql(communitySlugs, `c."communitySlug"`, filterValues.length + 1);

  if (communityScope.values.length > 0) {
    filterValues.push(...communityScope.values);
  }

  if (campId) {
    filterValues.push(campId);
    filters.push(`p."campId" = $${filterValues.length}`);
  }
  if (providerId) {
    filterValues.push(providerId);
    filters.push(`c."providerId" = $${filterValues.length}`);
  }

  if (opts.runId) {
    filterValues.push(opts.runId);
    filters.push(`p."crawlRunId" = $${filterValues.length}`);
  }
  if (opts.focus === 'recent') filters.push(`p."createdAt" >= now() - interval '24 hours'`);
  if (opts.focus === 'upcoming') filters.push(UPCOMING_CHANGE_SQL);
  if (opts.focus === 'past-registration') filters.push(PAST_REGISTRATION_SQL);
  if (opts.focus === 'details') filters.push(`EXISTS (
    SELECT 1 FROM unnest(ARRAY['schedules','pricing','registrationStatus','registrationOpenDate','registrationCloseDate']) AS f(key)
    WHERE p."proposedChanges" ? f.key AND NOT f.key = ANY(COALESCE(p."appliedFields", '{}'))
  )`);
  if (opts.focus === 'incomplete') filters.push(`jsonb_typeof(p."rawExtraction"->'incomplete') = 'object'`);
  if (opts.focus === 'missing') filters.push(`(p."snapshotRef" IS NULL OR p."snapshotBodyHash" IS NULL)`);
  if (opts.focus === 'changed') filters.push(`cardinality(${CONTEXT_FIELDS_SQL})>0`);
  if (opts.focus === 'older') filters.push(`p."createdAt" < now() - interval '30 days'`);

  return { whereClause: filters.join(' AND '), filterValues, communityScopeClause: communityScope.clause };
}

const PENDING_PROPOSALS_SELECT = `
  SELECT p.*, (p."createdAt" < now() - interval '30 days') AS aged,
         CASE WHEN p."createdAt" < now() - interval '30 days' THEN ${OLDER_FOLLOW_UP_SQL} END AS "olderAction",
         (p."sourceUrl" IS DISTINCT FROM c."websiteUrl") AS "differentSource",
         EXISTS (SELECT FROM "SurveyReviewSession" s WHERE s."proposalId"=p.id) AS "reviewOpened",
         ${INDIVIDUAL_REVIEW_SQL} AS "individualOnly", ${NEWER_FIELDS_SQL} AS "newerFields", ${CONTEXT_FIELDS_SQL} AS "contextFields", c.name AS "campName", c.slug AS "campSlug", c."communitySlug",
         c."providerId", c."lastVerifiedAt",
         (SELECT count(*)::int FROM "SavedCamp" sc WHERE sc."campId"=c.id) AS "familySaves",
         (SELECT count(*)::int FROM "CampSchedule" s WHERE s."campId"=c.id AND s."archivedAt" IS NULL
           AND s."endDate">=current_date) AS "currentSessions",
         r."startedAt" AS "crawlStartedAt", r."completedAt" AS "crawlCompletedAt", r.trigger AS "crawlTrigger"
  FROM "CampChangeProposal" p
  JOIN "Camp" c ON c.id = p."campId"
  LEFT JOIN "CrawlRun" r ON r.id = p."crawlRunId"
`;

export async function getPendingProposals(opts: {
  limit?: number;
  offset?: number;
  minConfidence?: number;
  campId?: string;
  providerId?: string;
  runId?: string;
  focus?: string;
  communitySlugs?: string[];
}): Promise<{ proposals: CampChangeProposal[]; total: number }> {
  const pool = getPool();
  const { limit = 20, offset = 0 } = opts;
  const { whereClause, filterValues, communityScopeClause } = buildPendingProposalsBaseQuery(opts);
  const rowValues = [...filterValues, limit, offset];

  const [rows, countRow] = await Promise.all([
    pool.query(
      `${PENDING_PROPOSALS_SELECT}
       WHERE ${whereClause} AND ${ACTIVE_CAMP_SQL}${communityScopeClause}
       ORDER BY p.priority DESC, p."createdAt" DESC
       LIMIT $${filterValues.length + 1} OFFSET $${filterValues.length + 2}`,
      rowValues
    ),
    pool.query(
      `SELECT COUNT(*)
       FROM "CampChangeProposal" p
       JOIN "Camp" c ON c.id = p."campId"
       WHERE ${whereClause} AND ${ACTIVE_CAMP_SQL}${communityScopeClause}`,
      filterValues
    ),
  ]);

  return {
    proposals: rows.rows,
    total: parseInt(countRow.rows[0].count),
  };
}

/**
 * Read both ends of the confidence range before splitting the two lanes.
 * This keeps low-confidence rows visible even when a backlog exceeds the cap.
 */
export const RANKED_QUEUE_SAFETY_CAP = 1000;

/**
 * Bounded per-camp history depth for corroboration derivation
 * (`getCampProposalHistoryBatch`) — avoids an unbounded history scan for a
 * camp with a long crawl history.
 */
const PROPOSAL_HISTORY_DEPTH_PER_CAMP = 20;

/**
 * One query, bounded per-camp via a window function, returning every Camp's
 * recent `CampChangeProposal` history (any status) as
 * `deriveFieldCorroboration`'s input shape, with each row's `status` and the
 * fields a reviewer rejected on it. The rejected fields come from the
 * per-field `field_rejected` review records `recordReviewDecision` writes to
 * `"CrawlMetric"` (keyed by the proposal's `crawlRunId`, which is indexed, and
 * `dimensions.proposalId`). A rejected value does not corroborate — see
 * claim-corroboration.ts. Grouped into a `Map<campId, ProposalHistoryRow[]>`
 * in JS.
 */
export async function getCampProposalHistoryBatch(pool: Pool, campIds: string[]): Promise<Map<string, ProposalHistoryRow[]>> {
  const map = new Map<string, ProposalHistoryRow[]>();
  if (campIds.length === 0) return map;

  const { rows } = await pool.query<{
    id: string;
    campId: string;
    proposedChanges: ProposedChanges;
    sourceUrl: string;
    crawlRunId: string | null;
    createdAt: string | Date;
    status: ProposalStatus;
    rejectedFields: string[] | null;
    supersededFields: string[];
  }>(
    `SELECT id, "campId", "proposedChanges", "sourceUrl", "crawlRunId", "createdAt", status,
            ${SUPERSEDED_FIELDS_SQL} AS "supersededFields",
            (SELECT array_agg(DISTINCT m.dimensions->>'field')
               FROM "CrawlMetric" m
              WHERE m."crawlRunId" = p."crawlRunId"
                AND m."metricName" = 'field_rejected'
                AND m.dimensions->>'proposalId' = p.id) AS "rejectedFields"
     FROM (
       SELECT id, "campId", "proposedChanges", "sourceUrl", "crawlRunId", "createdAt", status,
              ROW_NUMBER() OVER (PARTITION BY "campId" ORDER BY "createdAt" DESC) AS rn
       FROM "CampChangeProposal"
       WHERE "campId" = ANY($1::text[])
         AND "createdAt" >= now() - interval '30 days'
         AND jsonb_typeof("rawExtraction"->'incomplete') IS DISTINCT FROM 'object'
     ) p
     WHERE rn <= $2`,
    [campIds, PROPOSAL_HISTORY_DEPTH_PER_CAMP],
  );

  for (const row of rows) {
    const historyRow: ProposalHistoryRow = {
      id: row.id,
      proposedChanges: row.proposedChanges,
      sourceUrl: row.sourceUrl,
      crawlRunId: row.crawlRunId,
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
      status: row.status,
      rejectedFields: row.rejectedFields ?? [],
      supersededFields: row.supersededFields,
    };
    const existing = map.get(row.campId);
    if (existing) existing.push(historyRow);
    else map.set(row.campId, [historyRow]);
  }

  return map;
}

/** A pending `CampChangeProposal`, annotated with its per-scalar-field exact-corroboration derivation. */
export interface RankedProposal extends CampChangeProposal {
  aged?: boolean;
  olderAction?: keyof typeof olderInstructions | null;
  differentSource?: boolean;
  reviewOpened?: boolean;
  evidenceState?: ReviewEvidence;
  familySaves?:number;
  currentSessions?:number;
  fieldCorroboration: Record<string, FieldCorroboration>;
  /** Count of this proposal's scalar, non-populate diff fields with exact corroboration. */
  batchEligibleFieldCount: number;
  /** Advisory shadow-mode result only. No review decision is written from it. */
  shadowAutoAccept: boolean;
}

/**
 * Confidence-ranked, two-lane review queue (campfit#51 R1/R2, Wave 2 Task
 * 2.1). Reuses the SAME already-persisted `CampChangeProposal.overallConfidence`
 * ranking signal `getPendingProposals` already exposes via `ConfidenceBadge` —
 * no new scoring engine. Splits the full pending set (within the given
 * community scope) into:
 *
 *  - `batchReady`: >=1 scalar, non-populate diff field claim is
 *    exact-corroborated (`deriveFieldCorroboration`). Populate claims
 *    (`mode: "populate"` or `old == null`) never promote a proposal because
 *    they have no existing value to corroborate against. Mixed proposals
 *    remain here when at least one real diff qualifies. Sorted `priority
 *    DESC, overallConfidence DESC` — safest, fastest to dispose of first.
 *  - `needsReview`: 0 batch-selectable corroborated diff claims (including
 *    every all-populate fresh-discovery proposal), sorted `priority DESC,
 *    overallConfidence ASC` — riskiest/lowest-confidence surfaced first, so
 *    limited reviewer attention lands on what most needs scrutiny.
 *
 * REVIEW H2 FIX — lane-aware capping: fetches the retrieval set via TWO
 * queries against the same PENDING/scope filter — one ordered
 * `overallConfidence DESC LIMIT safetyCap` (the batch-ready lane's own
 * ordering), one ordered `overallConfidence ASC LIMIT safetyCap` (the
 * needs-review lane's own ordering) — and merges them (de-duplicated by
 * id) BEFORE deriving corroboration/splitting into lanes. This guarantees
 * both ends of the confidence distribution are always represented in the
 * working set: a backlog bigger than `safetyCap` can no longer make the
 * TRUE lowest-confidence PENDING proposals invisible to `needsReview`
 * (the old single confidence-DESC-ordered query silently dropped exactly
 * those rows once the backlog exceeded the cap — see `RANKED_QUEUE_SAFETY_CAP`'s
 * own comment). Each final, lane-sorted array is ALSO explicitly re-sliced
 * to `safetyCap` (defense in depth — the two source queries already bound
 * the merged set to at most `2 * safetyCap` distinct rows, so a single lane
 * exceeding `safetyCap` after the split would be unusual but is still
 * capped rather than assumed away).
 *
 * `total` is the HONEST count of every PENDING proposal matching the
 * filter (a plain `COUNT(*)`, unbounded by `safetyCap`) — NOT the size of
 * the (possibly-capped) working set actually ranked. `rankedCount` is that
 * working-set size (`batchReady.length + needsReview.length` before
 * `limit`/`offset` pagination), so a caller can render an honest "showing X
 * of Y" signal whenever `rankedCount < total` (see `page.tsx`).
 *
 * `limit`/`offset` are applied to EACH lane independently in JS — an
 * explicit, named simplification since the two lanes are visually separate
 * sections in the UI, not one combined list (pagination is per-lane, not a
 * single combined page).
 */
export async function getRankedReviewQueue(opts: {
  limit?: number;
  offset?: number;
  communitySlugs?: string[];
  /**
   * Deviation from the plan's literally-declared signature (Wave 2 Task
   * 2.1 named only `limit`/`offset`/`communitySlugs`): `campId`/`providerId`
   * are threaded through here too, reusing
   * `buildPendingProposalsBaseQuery`'s existing support for both, so
   * `page.tsx`'s existing `?campId=`/`?providerId=` filtered links (from
   * `camp-editor.tsx`, `camps-table.tsx`, `first-crawl-offer.tsx`,
   * providers' detail page) keep working once the proposals tab switches to
   * this function — dropping them would silently regress those existing
   * filtered views back to an unfiltered full queue. Flagged here rather
   * than silently added with no trace.
   */
  campId?: string;
  providerId?: string;
  runId?: string;
  focus?: string;
  /**
   * Override for `RANKED_QUEUE_SAFETY_CAP` (review H2 fix) — a test can
   * lower this to prove lane-aware capping without seeding 1000+ rows.
   * Defaults to the real safety constant in production use.
   */
  safetyCap?: number;
  /** Test seam for a real isolated SnapshotStore; production uses the shared filesystem store. */
  snapshotStore?: SnapshotStore;
}): Promise<{ batchReady: RankedProposal[]; needsReview: RankedProposal[]; total: number; rankedCount: number; batchTotal: number; individualTotal: number }> {
  const pool = getPool();
  const { limit, offset = 0, safetyCap = RANKED_QUEUE_SAFETY_CAP } = opts;
  const { whereClause, filterValues, communityScopeClause } = buildPendingProposalsBaseQuery(opts);
  const capParamIndex = filterValues.length + 1;

  const [highConfidenceResult, lowConfidenceResult, countResult] = await Promise.all([
    pool.query<CampChangeProposal>(
      `${PENDING_PROPOSALS_SELECT}
       WHERE ${whereClause} AND ${ACTIVE_CAMP_SQL}${communityScopeClause}
       ORDER BY p.priority DESC, "familySaves" DESC, "currentSessions" DESC, p."overallConfidence" DESC, p."createdAt" DESC, p.id
       LIMIT $${capParamIndex}`,
      [...filterValues, safetyCap],
    ),
    pool.query<CampChangeProposal>(
      `${PENDING_PROPOSALS_SELECT}
       WHERE ${whereClause} AND ${ACTIVE_CAMP_SQL}${communityScopeClause}
       ORDER BY p.priority DESC, "familySaves" DESC, "currentSessions" DESC, p."overallConfidence" ASC, p."createdAt" DESC, p.id
       LIMIT $${capParamIndex}`,
      [...filterValues, safetyCap],
    ),
    pool.query<{ count: string }>(
      `SELECT COUNT(*)
       FROM "CampChangeProposal" p
       JOIN "Camp" c ON c.id = p."campId"
       WHERE ${whereClause} AND ${ACTIVE_CAMP_SQL}${communityScopeClause}`,
      filterValues,
    ),
  ]);

  const rowsById = new Map<string, CampChangeProposal>();
  for (const row of [...highConfidenceResult.rows, ...lowConfidenceResult.rows]) {
    rowsById.set(row.id, row);
  }
  const rows = Array.from(rowsById.values());

  const campIds = Array.from(new Set(rows.map((row) => row.campId)));
  const historyByCamp = await getCampProposalHistoryBatch(pool, campIds);

  const ranked: RankedProposal[] = rows.map((proposal) => {
    const history = historyByCamp.get(proposal.campId) ?? [];
    // A partial batch can leave the proposal open. Rank and display only
    // outstanding fields, keeping the stored proposal intact for Survey.
    const applied = new Set(proposal.appliedFields ?? []);
    const proposedChanges = Object.fromEntries(
      Object.entries(proposal.proposedChanges).filter(([field]) => !applied.has(field)),
    );
    const fieldCorroboration: Record<string, FieldCorroboration> = {};
    let batchEligibleFieldCount = 0;
    for (const field of Object.keys(proposedChanges)) {
      if (!CAMP_SCALAR_FIELDS.includes(field)) continue;
      const corroboration = deriveFieldCorroboration({
        targetProposalId: proposal.id,
        targetCrawlRunId: proposal.crawlRunId,
        field,
        history,
      });
      fieldCorroboration[field] = corroboration;
      if (!proposal.individualOnly && !proposal.newerFields?.includes(field) && isBatchSelectableFieldClaim(proposal.proposedChanges[field], corroboration.exact, field)) {
        batchEligibleFieldCount += 1;
      }
    }
    return { ...proposal, proposedChanges, fieldCorroboration, batchEligibleFieldCount, shadowAutoAccept: false };
  });

  const impact = (a:RankedProposal,b:RankedProposal) => (b.priority-a.priority) ||
    ((b.familySaves??0)-(a.familySaves??0)) || ((b.currentSessions??0)-(a.currentSessions??0));
  const batchReady = ranked
    .filter((proposal) => proposal.batchEligibleFieldCount > 0)
    .sort((a, b) => impact(a,b) || (b.overallConfidence - a.overallConfidence))
    .slice(0, safetyCap);
  const needsReview = ranked
    .filter((proposal) => proposal.batchEligibleFieldCount === 0)
    .sort((a, b) => impact(a,b) || (a.overallConfidence - b.overallConfidence))
    .slice(0, safetyCap);

  const paginate = (list: RankedProposal[]) => (limit === undefined ? list : list.slice(offset, offset + limit));

  const batchPage = paginate(batchReady);
  const individualPage = paginate(needsReview);
  // Page-scoped, with no session creation or extra storage calls on normal navigation.
  if (opts.focus === 'older' && individualPage.length) {
    await checkReviewEvidence(individualPage, opts.snapshotStore ?? createCampfitSnapshotStore(),
      (row, state) => { row.evidenceState = state; });
  }
  // Only read remote snapshots for visible rows whose advisory badge could
  // pass. Never grant a badge without resolving the actual evidence.
  const candidates = [...batchPage, ...individualPage].filter(row => !row.individualOnly && !row.contextFields?.length && !Object.entries(row.proposedChanges).some(([field,diff])=>reviewCaution(field,diff)) && evaluateShadowAutoAccept({
    overallConfidence: row.overallConfidence, proposedChanges: row.proposedChanges, snapshotResolved: true,
  }).wouldAutoAccept);
  const resolved = await resolveProposalSnapshots(
    candidates.map(row => ({ ...row, preparedArtifact: row.rawExtraction?.preparedArtifact })),
    { store: opts.snapshotStore },
  );
  candidates.forEach((row, index) => { row.shadowAutoAccept = resolved[index] === true; });

  return {
    batchReady: batchPage,
    needsReview: individualPage,
    batchTotal: batchReady.length,
    individualTotal: needsReview.length,
    total: parseInt(countResult.rows[0]!.count, 10),
    rankedCount: batchReady.length + needsReview.length,
  };
}

export interface ReviewedShadowProposalRow {
  readonly id: string;
  readonly status: 'APPROVED' | 'REJECTED';
  readonly overallConfidence: number | null;
  readonly proposedChanges: ProposedChanges;
  readonly snapshotRef: string | null;
  readonly snapshotBodyHash: string | null;
  readonly preparedArtifact?: unknown;
}

/** Read-only source rows for the offline shadow precision report. */
export async function getReviewedShadowProposals(): Promise<ReviewedShadowProposalRow[]> {
  const { rows } = await getPool().query<ReviewedShadowProposalRow>(
    `SELECT id, status, "overallConfidence", "proposedChanges", "snapshotRef", "snapshotBodyHash",
            "rawExtraction"->'preparedArtifact' AS "preparedArtifact"
     FROM "CampChangeProposal"
     WHERE status IN ('APPROVED', 'REJECTED')
     ORDER BY "createdAt" ASC, id ASC`,
  );
  return rows;
}

export async function getProposal(id: string): Promise<CampChangeProposal | null> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT p.*, ${INDIVIDUAL_REVIEW_SQL} AS "individualOnly", ${NEWER_FIELDS_SQL} AS "newerFields", ${CONTEXT_FIELDS_SQL} AS "contextFields",
            c.name AS "campName", c.slug AS "campSlug", c."communitySlug",
            c."providerId", c."lastVerifiedAt",
            r."startedAt" AS "crawlStartedAt", r."completedAt" AS "crawlCompletedAt",
            r.trigger AS "crawlTrigger", r."triggeredBy" AS "crawlTriggeredBy",
            (SELECT min(s."startDate")::text FROM "CampSchedule" s
              WHERE s."campId"=c.id AND s."archivedAt" IS NULL
                AND s."startDate">=(now() AT TIME ZONE 'America/Denver')::date) AS "nextSessionDate",
            row_to_json(c.*) AS "campData"
     FROM "CampChangeProposal" p
     JOIN "Camp" c ON c.id = p."campId"
     LEFT JOIN "CrawlRun" r ON r.id = p."crawlRunId"
     WHERE p.id = $1`,
    [id]
  );
  const proposal = result.rows[0] ?? null;
  if (!proposal) return null;
  proposal.fieldTimeline = await getCampFieldTimeline(proposal.campId).catch(() => ({}));
  // node-postgres parses TIMESTAMPTZ columns into JS Date objects, not the
  // `string`/`string | null` these fields are typed as on CampChangeProposal
  // (createdAt, reviewedAt, crawlStartedAt, crawlCompletedAt). That mismatch
  // was previously invisible because every caller either JSON-serializes the
  // proposal (Date -> ISO string, transparently) or re-wraps a field in
  // `new Date(...)`; it surfaced for createdAt specifically because
  // lib/admin/review-apply.ts forwards it unchanged as `proposalCreatedAt`
  // into buildCampReviewTrustInput, whose @kontourai/surface validation
  // requires a real string and throws "Missing required string field:
  // createdAt" otherwise. Normalize every TIMESTAMPTZ-sourced field on this
  // row the same way (not just createdAt), so the same failure class can't
  // resurface for a sibling field the moment a future caller forwards one of
  // them into a similarly strict validator. Same idiom as
  // survey-review-sessions.ts's `toIsoString`.
  proposal.createdAt = toIsoString(proposal.createdAt);
  proposal.reviewedAt = toIsoStringOrNull(proposal.reviewedAt);
  proposal.crawlStartedAt = toIsoStringOrNull(proposal.crawlStartedAt);
  proposal.crawlCompletedAt = toIsoStringOrNull(proposal.crawlCompletedAt);
  return proposal;
}

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : value;
}

function toIsoStringOrNull(value: string | Date | null | undefined): string | null {
  return value == null ? null : toIsoString(value);
}

export async function getPendingProposalQueue(opts: {
  currentId: string;
  campId?: string;
  providerId?: string;
  runId?: string;
  focus?: string;
  minConfidence?: number;
  communitySlugs?: string[];
}) {
  const { whereClause, filterValues, communityScopeClause } = buildPendingProposalsBaseQuery(opts);
  // Locate neighbors without loading every extraction or truncating at 500.
  const result = await getPool().query<{ previousId: string | null; nextId: string | null; position: number; total: number }>(`
    SELECT "previousId", "nextId", position, total FROM (
      SELECT p.id, lag(p.id) OVER queue AS "previousId", lead(p.id) OVER queue AS "nextId",
        (row_number() OVER queue)::int AS position, (count(*) OVER ())::int AS total
      FROM "CampChangeProposal" p JOIN "Camp" c ON c.id = p."campId"
      WHERE ${whereClause} AND ${ACTIVE_CAMP_SQL}${communityScopeClause}
      WINDOW queue AS (ORDER BY p.priority DESC, p."createdAt" DESC, p.id)
    ) neighbors WHERE id = $${filterValues.length + 1}`, [...filterValues, opts.currentId]);
  return result.rows[0] ?? { previousId: null, nextId: null, position: 0, total: 0 };
}

/** Reject only the version that was on the reviewer’s screen. Serialize
 * with both Survey saves and partial applies using the same proposal lock. */
export async function rejectCurrentProposal(opts: {
  id: string; reviewer: string; notes?: string; feedbackTags?: string[];
  reviewSessionId: string; expectedEventCount: number; appliedFields: string[];
}): Promise<boolean> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    if (!await lockReviewVersion(client, opts)) {
      await client.query('ROLLBACK');
      return false;
    }
    const updated = await updateProposalStatus(opts.id, 'REJECTED', opts.reviewer, opts.notes, opts.feedbackTags, client);
    if (updated) {
      // Rejecting the rest keeps the listing's value for every field not already applied.
      const { rows: [proposal] } = await client.query<{ campId: string; rawExtraction: Record<string, unknown>; fields: string[] }>(
        `SELECT "campId", "rawExtraction", ARRAY(SELECT key FROM jsonb_object_keys("proposedChanges") AS key
           WHERE NOT key = ANY(COALESCE("appliedFields", '{}'))) AS fields
         FROM "CampChangeProposal" WHERE id = $1`, [opts.id]);
      if (proposal) await rememberKeptFields(client, proposal, proposal.fields, new Date().toISOString());
    }
    await client.query('COMMIT');
    return updated;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function updateProposalStatus(
  id: string,
  status: ProposalStatus,
  reviewedBy: string,
  notes?: string,
  feedbackTags?: string[],
  client?: PoolClient,
): Promise<boolean> {
  // Optional trailing `client` lets a caller (e.g. lib/admin/review-apply.ts's
  // Review Apply transaction) run this status transition on the same
  // transaction client as the field writes, so the Proposal's status flip is
  // atomic with the writes it authorizes — mirrors the optional-client
  // pattern in survey-review-sessions.ts's findSurveyReviewSession.
  const queryable = client ?? getPool();
  const result = await queryable.query(
    `UPDATE "CampChangeProposal"
     SET status = $1, "reviewedAt" = now(), "reviewedBy" = $2, "reviewerNotes" = $3, "feedbackTags" = $4
     WHERE id = $5 AND status = 'PENDING'`,
    [status, reviewedBy, notes ?? null, feedbackTags ?? null, id]
  );
  return result.rowCount === 1;
}

/** Apply some fields and keep proposal PENDING at lower priority. */
export async function partialApprove(
  id: string,
  newAppliedFields: string[],
  reviewedBy: string,
  notes?: string,
  client?: PoolClient,
): Promise<void> {
  // See updateProposalStatus's comment: optional trailing `client` allows
  // this status transition to happen inside the same Review Apply
  // transaction as the field writes it authorizes.
  const queryable = client ?? getPool();
  // Merge new applied fields with any previously applied ones (deduplicate).
  // COALESCE the array_agg itself (F14): when both the row's existing
  // "appliedFields" and newAppliedFields are empty, unnest() over an empty
  // array produces zero rows and array_agg over zero rows is NULL, not
  // '{}' — which would violate the column's NOT NULL constraint (see
  // migration 011) on the very first keepPending call that approves
  // nothing. Falling back to '{}' keeps that a normal, empty-but-valid
  // write instead of a crash.
  await queryable.query(
    `UPDATE "CampChangeProposal"
     SET "appliedFields" = (
           SELECT COALESCE(array_agg(DISTINCT f ORDER BY f), '{}')
           FROM unnest(COALESCE("appliedFields", '{}') || $1::text[]) f
         ),
         "priority"     = -1,
         "reviewedBy"   = $2,
         "reviewerNotes"= COALESCE($3, "reviewerNotes")
     WHERE id = $4`,
    [newAppliedFields, reviewedBy, notes ?? null, id],
  );
}

export interface UnverifiedCamp {
  id: string;
  name: string;
  slug: string;
  communitySlug: string;
  dataConfidence: string;
  websiteUrl: string | null;
  lastVerifiedAt: string | null;
  updatedAt: string;
}

/** Camps that are not VERIFIED and have no pending proposal — need attention. */
export async function getUnverifiedCamps(opts: {
  limit?: number;
  offset?: number;
  communitySlugs?: string[];
}): Promise<{ camps: UnverifiedCamp[]; total: number }> {
  const pool = getPool();
  const { limit = 50, offset = 0, communitySlugs } = opts;
  const communityScope = communityScopeSql(communitySlugs, `c."communitySlug"`, 1);
  const countCommunityScope = communityScopeSql(communitySlugs, `c."communitySlug"`, 1);

  const base = `FROM "Camp" c
    WHERE c."dataConfidence" != 'VERIFIED'
      AND ${ACTIVE_CAMP_SQL}
      ${communityScope.clause.trim()}
      AND NOT EXISTS (
        SELECT 1 FROM "CampChangeProposal" p
        WHERE p."campId" = c.id AND p.status = 'PENDING'
      )`;

  const [rows, countRow] = await Promise.all([
    pool.query(
      `SELECT c.id, c.name, c.slug, c."communitySlug", c."dataConfidence",
              c."websiteUrl", c."lastVerifiedAt", c."updatedAt"
       ${base}
       ORDER BY c."dataConfidence" ASC, c."updatedAt" ASC
       LIMIT $${communityScope.values.length + 1} OFFSET $${communityScope.values.length + 2}`,
      [...communityScope.values, limit, offset]
    ),
    pool.query(`SELECT COUNT(*) ${base.replace(communityScope.clause, countCommunityScope.clause)}`, countCommunityScope.values),
  ]);

  return { camps: rows.rows, total: parseInt(countRow.rows[0].count) };
}

export async function getPendingCount(communitySlugs?: string[]): Promise<number> {
  const pool = getPool();
  const communityScope = communityScopeSql(communitySlugs, `c."communitySlug"`, 1);
  const result = await pool.query(
    `SELECT COUNT(*)
     FROM "CampChangeProposal" p
     JOIN "Camp" c ON c.id = p."campId"
     WHERE p.status = 'PENDING'${communityScope.clause} AND ${ACTIVE_CAMP_SQL}`,
    communityScope.values,
  );
  return parseInt(result.rows[0].count);
}

export async function providerFeedback(proposal: string, camp: string) {
  return (await getPool().query<{description:string}>(`
    SELECT description FROM "CampReport" WHERE "providerProposal"=$1 AND "campId"=$2
    AND status<>'DISMISSED' ORDER BY "createdAt" DESC`,[proposal,camp])).rows;
}

export interface CampReport {
  pickup?:boolean;
  providerProposal?:string|null;
  recrawlRequest?:boolean;
  listingAccess?:string|null;
  id: string;
  campId: string;
  campName: string;
  campSlug: string;
  communitySlug: string;
  userId: string | null;
  userEmail: string | null;
  type: ReportType;
  description: string;
  status: 'PENDING' | 'REVIEWED' | 'DISMISSED';
  adminNotes: string | null;
  createdAt: string;
}

export async function getPendingReports(opts: {
  origin?: 'provider'|'missing';
  report?: string;
  limit?: number;
  offset?: number;
  communitySlugs?: string[];
}): Promise<{ reports: CampReport[]; total: number }> {
  const pool = getPool();
  const { limit = 25, offset = 0, communitySlugs } = opts;
  const communityScope = communityScopeSql(communitySlugs, `c."communitySlug"`, 1);

  const origin = opts.origin==='missing' ? missingReport : opts.origin==='provider' ? providerReport : 'true';
  const where = `r.status='PENDING'${communityScope.clause} AND ${origin}` +
    (opts.report ? ` AND r.id=$${communityScope.values.length+1}` : '');
  const values = [...communityScope.values, ...(opts.report ? [opts.report] : [])];
  const [rows, countRow] = await Promise.all([
    pool.query(
      `SELECT r.*, ${pickupReport} AS pickup, c.name AS "campName", c.slug AS "campSlug", c."communitySlug"
       FROM "CampReport" r
       JOIN "Camp" c ON c.id = r."campId"
       WHERE ${where}
       ORDER BY ${missingReport} DESC, (${providerReport}) DESC,
         CASE WHEN ${providerReport} THEN r."createdAt" END ASC, r."createdAt" DESC, r.id
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, offset]
    ),
    pool.query(
      `SELECT COUNT(*)
       FROM "CampReport" r
       JOIN "Camp" c ON c.id = r."campId"
       WHERE ${where}`,
      values,
    ),
  ]);

  return { reports: rows.rows, total: parseInt(countRow.rows[0].count) };
}
