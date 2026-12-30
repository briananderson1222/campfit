import { isDeepStrictEqual } from 'node:util';
import type { ReviewSessionEvent } from '@kontourai/survey';

import { currentDescriptionSource } from './description-source';
import { descriptionIssue } from './description-draft';
import { lockCampClaims } from './unreviewed-change';
import { getPool } from '@/lib/db';
import {
  deriveServerReviewSessionApplyResult,
  ServerReviewSessionEventValidationError,
  StaleServerReviewSessionError,
} from '@kontourai/survey/review-workbench/server-review-session';
import { UnattestedReviewQueueError } from '@kontourai/survey/review-workbench';
import {
  assertSurveyReviewSessionFreshForProposal,
  getSurveyReviewSessionForProposal,
  SurveyReviewSessionStaleError,
  type SurveyReviewSessionRecord,
} from './survey-review-sessions';
import type { CampChangeProposal } from './types';

export async function getSurveyReviewEvents(opts: string | {
  readonly proposalId: string;
  readonly reviewSessionId?: string;
}): Promise<ReviewSessionEvent[]> {
  if (typeof opts === 'string') {
    return getLegacyProposalSurveyReviewEvents(opts);
  }

  if (!opts.reviewSessionId) {
    return getLegacyProposalSurveyReviewEvents(opts.proposalId);
  }

  const result = await getPool().query<{ event: ReviewSessionEvent }>(
    `SELECT event
     FROM "SurveyReviewEvent"
     WHERE "proposalId" = $1 AND "reviewSessionId" = $2
     ORDER BY "sessionName" ASC, sequence ASC`,
    [opts.proposalId, opts.reviewSessionId],
  );

  return result.rows.map((row) => row.event).filter(isReviewSessionEvent);
}

export async function replaceSurveyReviewEvents(opts: {
  proposalId: string;
  proposal?: CampChangeProposal;
  reviewSessionId: string;
  events: readonly ReviewSessionEvent[];
  actorEmail: string;
  expectedEventCount?: number;
}): Promise<void> {
  const reviewSession = await getSurveyReviewSessionForProposal({
    proposalId: opts.proposalId,
    reviewSessionId: opts.reviewSessionId,
  });
  if (!reviewSession) {
    throw new SurveyReviewEventValidationError('Survey review session was not found for this proposal.');
  }
  if (opts.proposal) {
    assertSurveyReviewSessionFreshForProposal(reviewSession, opts.proposal);
  }
  validateSurveyReviewEventsForSession(reviewSession, opts.events);

  const revisions = opts.events.slice(opts.expectedEventCount ?? 0)
    .filter(({ spec }) => spec.data && Object.hasOwn(spec.data, 'descriptionRevision'));
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    if (revisions.length && opts.proposal) await lockCampClaims(client, opts.proposal.campId);
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [opts.reviewSessionId]);

    const proposal = await client.query(
      `SELECT status, "appliedFields" FROM "CampChangeProposal" WHERE id = $1 FOR UPDATE`,
      [opts.proposalId],
    );
    const existing = await client.query<{ event: ReviewSessionEvent }>(
      `SELECT event FROM "SurveyReviewEvent" WHERE "proposalId" = $1 AND "reviewSessionId" = $2 ORDER BY sequence`,
      [opts.proposalId, opts.reviewSessionId],
    );
    const existingCount = existing.rows.length;
    if (proposal.rows[0]?.status !== 'PENDING' ||
        (opts.expectedEventCount !== undefined && existingCount !== opts.expectedEventCount)) {
      throw new SurveyReviewEventConflictError(existingCount);
    }

    // A browser save carries the entire journal. Preserve each original
    // actor, and refuse a divergent history even when the lengths match.
    const append = opts.expectedEventCount !== undefined;
    if (append && existing.rows.some(({ event }, i) => !isDeepStrictEqual(event, opts.events[i]))) {
      throw new SurveyReviewEventConflictError(existingCount);
    }
    if (revisions.length > 1) {
      throw new SurveyReviewEventValidationError('Choose one description at a time.');
    }
    for (const { spec } of revisions) {
      const item = reviewSession.snapshot.items.find(i => i.spec.target === 'description');
      const note = opts.events[spec.sequence - 2]?.spec;
      if (!item || spec.reviewItemName !== item.metadata.name || spec.eventType !== 'decision-changed' ||
          spec.data?.workbenchDecision !== 'accept-proposed' || note?.eventType !== 'note-changed' ||
          note.reviewItemName !== spec.reviewItemName || note.sequence <= existingCount || !opts.proposal) {
        throw new SurveyReviewEventValidationError('Choose a revised description and include a reason.');
      }
      const source = await currentDescriptionSource(client, opts.proposalId, spec.data.descriptionRevision);
      if (!source || source.campId !== opts.proposal.campId || source.communitySlug !== opts.proposal.communitySlug) {
        throw new SurveyReviewSessionStaleError('The listing or evidence changed. Reload this review.');
      }
      const issue = descriptionIssue(source.proposedChanges.description, source.campData?.description,
        spec.data.workbenchEditedValue, note.rationale);
      if (issue) throw new SurveyReviewEventValidationError(issue);
    }
    if (!append) {
      await client.query(
        `DELETE FROM "SurveyReviewEvent" WHERE "proposalId" = $1 AND "reviewSessionId" = $2`,
        [opts.proposalId, opts.reviewSessionId],
      );
    }
    const applied = new Set<string>(proposal.rows[0].appliedFields ?? []);
    const locked = new Set(reviewSession.snapshot.items.filter(item => applied.has(item.spec.target)).map(item => item.metadata.name));
    for (const event of opts.events.slice(append ? existingCount : 0)) {
      if (append && event.spec.reviewItemName && locked.has(event.spec.reviewItemName)) {
        throw new SurveyReviewEventConflictError(existingCount);
      }
      const spec = event.spec;

      await client.query(
        `INSERT INTO "SurveyReviewEvent" (
           "proposalId",
           "reviewSessionId",
           "sessionName",
           sequence,
           "eventName",
           "eventType",
           "reviewItemName",
           "activeItemName",
           "reviewDecisionName",
           "candidateId",
           status,
           rationale,
           actor,
           "occurredAt",
           event
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::timestamptz, $15::jsonb)`,
        [
          opts.proposalId,
          opts.reviewSessionId,
          spec.sessionName,
          spec.sequence,
          event.metadata.name,
          spec.eventType,
          spec.reviewItemName ?? null,
          spec.activeItemName ?? null,
          spec.reviewDecisionName ?? null,
          spec.candidateId ?? null,
          spec.status ?? null,
          spec.rationale ?? null,
          opts.actorEmail,
          spec.occurredAt,
          JSON.stringify(event),
        ],
      );
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export class SurveyReviewEventValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SurveyReviewEventValidationError';
  }
}

export class SurveyReviewEventConflictError extends Error {
  constructor(readonly currentEventCount: number) {
    super('Survey review events changed before this snapshot could be saved.');
    this.name = 'SurveyReviewEventConflictError';
  }
}

export function isReviewSessionEventArray(value: unknown): value is ReviewSessionEvent[] {
  return Array.isArray(value) && value.every(isReviewSessionEvent);
}

function isReviewSessionEvent(value: unknown): value is ReviewSessionEvent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.kind !== 'ReviewSessionEvent') return false;
  if (!record.metadata || typeof record.metadata !== 'object') return false;
  if (!record.spec || typeof record.spec !== 'object') return false;

  const spec = record.spec as Record<string, unknown>;
  return (
    typeof spec.sessionName === 'string' &&
    typeof spec.sequence === 'number' &&
    typeof spec.eventType === 'string' &&
    typeof spec.occurredAt === 'string'
  );
}

async function getLegacyProposalSurveyReviewEvents(proposalId: string): Promise<ReviewSessionEvent[]> {
  const result = await getPool().query<{ event: ReviewSessionEvent }>(
    `SELECT event
     FROM "SurveyReviewEvent"
     WHERE "proposalId" = $1
     ORDER BY "sessionName" ASC, sequence ASC`,
    [proposalId],
  );

  return result.rows.map((row) => row.event).filter(isReviewSessionEvent);
}

export function validateSurveyReviewEventsForSession(
  reviewSession: SurveyReviewSessionRecord,
  events: readonly ReviewSessionEvent[],
): void {
  try {
    deriveServerReviewSessionApplyResult({
      record: {
        sessionName: reviewSession.sessionName,
        snapshot: reviewSession.snapshot,
        snapshotHash: reviewSession.snapshotHash,
        eventCount: events.length,
        updatedAt: reviewSession.updatedAt,
      },
      events,
      // Queue-binding attestation (survey 2.4.0): the STORED binding, taken
      // when the round opened — never recomputed here — so the derivation
      // refuses a queue whose bytes or item set moved after the open.
      // (Legacy pre-021 rows have none; the session getter already refuses
      // to serve those, so `undefined` here means a caller-built record.)
      binding: reviewSession.binding ?? undefined,
    });
  } catch (error) {
    if (
      error instanceof ServerReviewSessionEventValidationError
      || error instanceof StaleServerReviewSessionError
      || error instanceof UnattestedReviewQueueError
    ) {
      throw new SurveyReviewEventValidationError(error.message);
    }
    throw error;
  }
}
