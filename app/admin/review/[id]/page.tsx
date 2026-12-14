import { resolveReviewExcerpt } from '@/lib/admin/review-excerpt-resolution';
import { exactProposalSnapshot } from '@/lib/admin/review-apply';
import { notFound } from 'next/navigation';
import { getPendingProposalQueue, getProposal } from '@/lib/admin/review-repository';
import { getAppliedChanges } from '@/lib/admin/changelog-repository';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import { CampFieldValue } from '@/components/admin/camp-field-controls';
import { ReviewPanel } from './review-panel';
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { requireAdminAccess } from '@/lib/admin/access';
import { AdminCopilot } from '@/components/admin/admin-copilot';
import { getSurveyReviewEvents } from '@/lib/admin/survey-review-events';
import { getOrCreateSurveyReviewSessionForProposal } from '@/lib/admin/survey-review-sessions';
import { displayExternalUrl, safeExternalHref } from '@/lib/admin/safe-url';
import { loadCampTrustDisplays } from '@/lib/admin/trust-display-read';
import { ReviewDetailHeading } from './review-detail-heading';
import { reportedOverallConfidence } from '@/lib/admin/proposal-extraction-status';
import { ExtractionNotices } from './extraction-notices';
import { getAdminCampDetail } from '@/lib/admin/camp-repository';
import { formatCampDate } from '@/lib/date-format';
import { loadMissingRequirements } from '@/lib/admin/missing-requirements';
import { MissingRequirementsPanel } from '@/components/admin/missing-requirements-panel';

export const dynamic = 'force-dynamic';

function buildQueueHref(searchParams: { community?: string; campId?: string; providerId?: string; page?: string; runId?: string; focus?: string }) {
  const qs = new URLSearchParams();
  if (searchParams.community) qs.set('community', searchParams.community);
  if (searchParams.campId) qs.set('campId', searchParams.campId);
  if (searchParams.providerId) qs.set('providerId', searchParams.providerId);
  if (searchParams.focus) qs.set('focus', searchParams.focus);
  if (searchParams.runId) qs.set('runId', searchParams.runId);
  if (searchParams.page) qs.set('page', searchParams.page);
  return `/admin/review${qs.toString() ? `?${qs.toString()}` : ''}`;
}

function buildDetailHref(id: string, searchParams: { community?: string; campId?: string; providerId?: string; page?: string; runId?: string; focus?: string }) {
  const qs = new URLSearchParams();
  if (searchParams.community) qs.set('community', searchParams.community);
  if (searchParams.campId) qs.set('campId', searchParams.campId);
  if (searchParams.providerId) qs.set('providerId', searchParams.providerId);
  if (searchParams.focus) qs.set('focus', searchParams.focus);
  if (searchParams.runId) qs.set('runId', searchParams.runId);
  if (searchParams.page) qs.set('page', searchParams.page);
  return `/admin/review/${id}${qs.toString() ? `?${qs.toString()}` : ''}`;
}

export default async function ReviewDetailPage(
  props: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ community?: string; campId?: string; providerId?: string; page?: string; runId?: string; focus?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const proposal = await getProposal(params.id);
  if (!proposal || (searchParams.community && searchParams.community !== proposal.communitySlug)) notFound();
  const auth = await requireAdminAccess({ communitySlug: proposal.communitySlug, allowModerator: true });
  if ('error' in auth) notFound();

  const queue = await getPendingProposalQueue({
    currentId: params.id,
    campId: searchParams.campId,
    providerId: searchParams.providerId,
    runId: searchParams.runId,
    focus: searchParams.focus,
    communitySlugs: searchParams.community ? [searchParams.community] : auth.access.isAdmin ? undefined : auth.access.communities,
  });
  const backHref = buildQueueHref(searchParams);
  const campHref = `/admin/camps/${proposal.campId}`;
  const providerHref = proposal.providerId ? `/admin/providers/${proposal.providerId}` : null;
  if (proposal.status !== 'PENDING') {
    const changes = await getAppliedChanges(proposal.id);
    return <div className="space-y-4">
      <Link className="underline" href={backHref}>Back to queue</Link>
      <ReviewDetailHeading proposal={proposal} />
      <p role="status">This proposal is closed. {proposal.status.toLowerCase()} {proposal.reviewedBy && `by ${proposal.reviewedBy}`}</p>
      {changes.length > 0 && <section className="glass-panel p-4">
        <h2 className="font-semibold">Applied changes</h2>
        <dl className="divide-y divide-cream-200">
          {changes.map(change => <div key={change.fieldName} className="py-2">
            <dt>{humanizeFieldName(change.fieldName)} · {change.changedBy}</dt>
            <dd><CampFieldValue field={change.fieldName} value={change.newValue} expanded /></dd>
          </div>)}
        </dl>
      </section>}
      {proposal.reviewerNotes && <p>{proposal.reviewerNotes}</p>}
      <Link className="btn-secondary" href={campHref}>View camp data</Link>
    </div>;
  }
  const surveyReviewSessionRecord = await getOrCreateSurveyReviewSessionForProposal(proposal, {
    actorId: auth.access.email ?? auth.access.userId,
  });
  const surveyReviewEvents = await getSurveyReviewEvents({
    proposalId: proposal.id,
    reviewSessionId: surveyReviewSessionRecord.id,
  });
  const [live, trustDisplays, snapshot] = await Promise.all([
    ['pricing','schedules','ageGroups'].some(field=>field in proposal.proposedChanges)
      ? getAdminCampDetail(proposal.campId) : null,
    loadCampTrustDisplays(proposal.campId),
    proposal.snapshotRef
      ? exactProposalSnapshot(proposal).catch(() => null)
      : null,
  ]);
  const snapshotState = !proposal.snapshotRef ? 'missing' : snapshot ? 'available' : 'unavailable';
  // Predict the same exact excerpt check the server performs under lock.
  if (proposal.snapshotRef) {
    proposal.unavailableFields = Object.entries(proposal.proposedChanges)
      .filter(([, diff]) => diff.excerpt?.trim() &&
        resolveReviewExcerpt(diff.excerpt, snapshot?.citation.text, diff.locator).state !== 'verified')
      .map(([field]) => field);
  }
  if (live) {
    proposal.campData = {...proposal.campData, schedules:live.schedules, pricing:live.pricing, ageGroups:live.ageGroups};
  }
  const older = Date.now() - Date.parse(proposal.createdAt) > 30 * 86400000;
  const overallConfidence = reportedOverallConfidence(proposal);
  const missingRequirements = await loadMissingRequirements(proposal.campId).catch((err) => {
    console.error('[admin/review] loadMissingRequirements failed:', err);
    return 'unavailable' as const;
  });

  return (
    <div>
      <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm text-bark-300 hover:text-pine-500 mb-6">
        <ArrowLeft className="w-4 h-4" />
        Back to queue
      </Link>
      <div className="flex flex-wrap items-start justify-between mb-3 gap-2">
        <div>
          <ReviewDetailHeading proposal={proposal} />
          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
            <ExternalSourceLink url={proposal.sourceUrl} />
            <a href={campHref} className="inline-flex items-center gap-1 text-bark-400 hover:text-pine-600">
              View camp data
            </a>
            {providerHref && (
              <a href={providerHref} className="inline-flex items-center gap-1 text-bark-400 hover:text-pine-600">
                View provider
              </a>
            )}
          </div>
        </div>
        <p className="flex flex-wrap gap-1 text-sm admin-text-muted">
          Crawl from {formatCampDate(proposal.crawlCompletedAt ?? proposal.createdAt)}
          {older && <strong> · Over 30 days old. Check the current season.</strong>}
          {overallConfidence!==null && <> · {Math.round(overallConfidence*100)}% crawler confidence</>}
        </p>
      </div>
      {snapshotState !== 'available' && (
        <p role="status" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {snapshotState === 'missing'
            ? 'No snapshot was saved. Check the provider page before accepting changes. These excerpts cannot verify the camp.'
            : 'The saved snapshot could not be verified. Reload or recrawl before accepting cited changes.'}
        </p>
      )}
      <ExtractionNotices rawExtraction={proposal.rawExtraction} />

      {missingRequirements && (missingRequirements === 'unavailable' || missingRequirements.dataConfidence !== 'VERIFIED') && (
        <details className="mb-3">
          <summary className="cursor-pointer text-sm font-medium">What’s missing for verification</summary>
          <MissingRequirementsPanel guidance={missingRequirements} />
        </details>
      )}
      <div className="mb-4 flex items-center justify-end gap-2">
        {queue.previousId && (
          <Link prefetch={false} href={buildDetailHref(queue.previousId, searchParams)} className="btn-secondary gap-1.5 text-sm">
            <ChevronLeft className="w-4 h-4" />
            Previous
          </Link>
        )}
        {queue.nextId && (
          <Link prefetch={false} href={buildDetailHref(queue.nextId, searchParams)} className="btn-secondary gap-1.5 text-sm">
            Next
            <ChevronRight className="w-4 h-4" />
          </Link>
        )}
      </div>
      <ReviewPanel
        key={proposal.id}
        canManageHints={auth.access.isAdmin}
        proposal={proposal}
        trustDisplays={trustDisplays.fields}
        surveyReviewSession={surveyReviewSessionRecord.snapshot}
        surveyReviewSessionId={surveyReviewSessionRecord.id}
        surveyReviewEvents={surveyReviewEvents}
        queueContext={{
          backHref,
          campHref,
          providerHref,
          nextHref: queue.nextId ? buildDetailHref(queue.nextId, searchParams) : null,
          previousHref: queue.previousId ? buildDetailHref(queue.previousId, searchParams) : null,
        }}
      />
      <AdminCopilot inline entityType="CAMP" entityId={proposal.campId} />
    </div>
  );
}

function ExternalSourceLink({ url }: { url: string }) {
  const safeHref = safeExternalHref(url);
  const content = (
    <>
      {displayExternalUrl(url)}
      <ExternalLink className="w-3.5 h-3.5" />
    </>
  );

  if (!safeHref) {
    return <span className="inline-flex items-center gap-1 text-bark-400">{content}</span>;
  }

  return (
    <a href={safeHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-pine-500 hover:text-pine-600">
      {content}
    </a>
  );
}
