/**
 * lib/admin/registration-confirm.ts — keep a camp's registration status as
 * current as its own website.
 *
 * A crawl that reads a new registration status leaves it in a review, and an
 * open review normally stops scheduled reads. REGISTRATION_TO_CONFIRM_SQL
 * (crawl-queue.ts) allows one more read a day later. When that read shows the
 * same status, it is applied through the reviewer's own checked path (quote,
 * season and recent-approval checks, evidence and change history) and
 * credited to SITE_READER. Anything else waits for a person.
 */
import type { Pool } from 'pg';
import type { RegistrationStatus } from '@/lib/types';
import { recordBatchAcceptAudit } from './batch-accept-audit-repository';
import { NO_REVIEW_WORK_SQL } from './crawl-queue';
import { applySiteConfirmedRegistration } from './review-apply';

/** Who the change history credits. */
export const SITE_READER = 'campfit-camp-website';
/** Keep in step with CONFIRMABLE_REGISTRATION_SQL in crawl-queue.ts. */
export const CONFIRMABLE_REGISTRATION: readonly RegistrationStatus[] = ['OPEN', 'FULL', 'WAITLIST', 'CLOSED', 'COMING_SOON'];
export const CONFIRM_CRITERIA = 'registration-seen-twice-v1';

/**
 * Called once per crawled camp, before the crawl records what it saw. `seen`
 * is the status this read found; `pageUnchanged` means the page still says
 * what the last full read found, `Camp.registrationSeen`. The two reads must
 * be at least twelve hours apart. Returns the status it applied, or null.
 */
export async function confirmSeenRegistration(pool: Pool, input: {
  campId: string;
  runId: string;
  seen?: RegistrationStatus;
  pageUnchanged?: boolean;
}): Promise<RegistrationStatus | null> {
  if (!input.seen && !input.pageUnchanged) return null;
  const recent = `c."registrationSeenAt" > now() - interval '45 days'`;
  const { rows } = await pool.query<{ id: string; status: RegistrationStatus }>(
    `SELECT proposal.id, proposal."proposedChanges"->'registrationStatus'->>'new' AS status
       FROM "Camp" c
       JOIN "CampChangeProposal" proposal ON proposal."campId" = c.id
       JOIN "CrawlRun" run ON run.id = $2
      WHERE c.id = $1 AND ${NO_REVIEW_WORK_SQL}
        AND proposal."crawlRunId" IS NOT NULL AND proposal."sourceUrl" = c."websiteUrl"
        AND proposal."proposedChanges"->'registrationStatus'->>'new' = ANY($4::text[])
        AND proposal."proposedChanges"->'registrationStatus'->>'new' IS DISTINCT FROM c."registrationStatus"::text
        AND proposal."proposedChanges"->'registrationStatus'->>'new' =
          COALESCE($3::text, CASE WHEN ${recent} THEN c."registrationSeen"::text END)
        -- The other read: the one that made the review, or (when this run
        -- replaced it) the last read before this run.
        AND ((proposal."crawlRunId" <> $2 AND proposal."createdAt" < now() - interval '12 hours')
          OR (c."registrationSeen"::text = $3::text AND ${recent}
            AND c."registrationSeenAt" < LEAST(run."startedAt", now() - interval '12 hours')))
      ORDER BY proposal."createdAt" DESC LIMIT 1`,
    [input.campId, input.runId, input.seen ?? null, CONFIRMABLE_REGISTRATION],
  );
  const target = rows[0];
  if (!target) return null;
  const claims = await applySiteConfirmedRegistration(pool, { proposalId: target.id, actor: SITE_READER });
  if (!claims.length) return null;
  await recordBatchAcceptAudit(pool, {
    performedBy: SITE_READER, criteria: CONFIRM_CRITERIA, requestedCount: 1, claims, excluded: [],
  }).catch((err: unknown) => console.warn('[registration-confirm] audit write failed (non-fatal):', err));
  return target.status;
}
