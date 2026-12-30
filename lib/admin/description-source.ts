import { parseSnapshotSourceRef } from '@kontourai/traverse/fetch';
import { resolveReviewExcerpt } from './review-excerpt-resolution';
import { safeExternalHref } from './safe-url';
import { supportedWording } from './rewrite-brief';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';
import { NEWER_FIELDS_SQL } from './review-conflicts';
import type { CampChangeProposal } from './types';

type DescriptionSource = Pick<CampChangeProposal, 'id' | 'campId' | 'campName' | 'communitySlug' | 'providerId'
  | 'campData' | 'sourceUrl' | 'snapshotRef' | 'snapshotBodyHash' | 'proposedChanges'>;

// Survey binds the suggested value and quote. Also bind the live listing,
// provider and capture the editor saw, without copying them into the journal.
export function descriptionRevision(p: DescriptionSource) {
  return createHash('sha256').update(JSON.stringify([
    p.id, p.campId, p.campName, p.communitySlug, p.providerId, p.campData?.websiteUrl,
    p.campData?.description, p.sourceUrl, p.snapshotRef, p.snapshotBodyHash, p.proposedChanges.description,
  ])).digest('hex');
}

// Called after taking the camp and proposal locks, both when recording a
// correction and when applying it. An unrelated partial apply can proceed.
export async function currentDescriptionSource(client: PoolClient, proposalId: string, revision: unknown) {
  const { rows: [row] } = await client.query<DescriptionSource>(
    `SELECT p.id, p."campId", p."sourceUrl", p."snapshotRef", p."snapshotBodyHash",
            jsonb_build_object('description', p."proposedChanges"->'description') AS "proposedChanges",
            c.name AS "campName", c."communitySlug", c."providerId",
            json_build_object('websiteUrl', c."websiteUrl", 'description', c.description) AS "campData"
     FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
     WHERE p.id=$1 AND p.status='PENDING' AND ${ACTIVE_CAMP_SQL}
       AND jsonb_typeof(p."proposedChanges"->'description'->'new') = 'string'
       AND NOT ('description' = ANY(${NEWER_FIELDS_SQL}))
     FOR SHARE OF c`, [proposalId],
  );
  return row && descriptionRevision(row) === revision ? row : null;
}

// Share eligibility between the review page and the optional model call.
// The caller obtains citation text through exactProposalSnapshot.
export function rewriteEvidence(p: CampChangeProposal, citation?: string) {
  const diff = p.proposedChanges.description;
  if (!p.publicListing || p.status !== 'PENDING' || !p.snapshotRef || !citation ||
      p.rawExtraction?.via === 'staff-investigation' || p.rawExtraction?.source === 'admin-assistant' ||
      p.extractionModel === 'admin-assistant' || p.extractionModel?.startsWith('staff-investigation:') ||
      p.appliedFields?.includes('description') || p.newerFields?.includes('description') ||
      !diff?.excerpt || typeof diff.new !== 'string' || typeof p.campData?.websiteUrl !== 'string') return null;
  const url = safeExternalHref(p.campData.websiteUrl);
  if (!url || url !== safeExternalHref(p.sourceUrl) || url !== safeExternalHref(diff.sourceUrl ?? p.sourceUrl) ||
      url !== safeExternalHref(parseSnapshotSourceRef(p.snapshotRef)?.url) ||
      resolveReviewExcerpt(diff.excerpt, citation, diff.locator).state !== 'verified' ||
      !supportedWording(diff.excerpt, diff.new)) return null;
  return diff.excerpt;
}
