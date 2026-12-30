import { descriptionRevision, rewriteEvidence } from '@/lib/admin/description-source';
import { providerFeedback } from '@/lib/admin/review-repository';
import { reviewComparison } from '@/lib/admin/review-comparison';
import { createCampfitSnapshotStore } from '@/lib/ingestion/traverse-snapshot-store';
import { ReviewNavigation } from '@/components/admin/workspace';
import { resolveReviewExcerpt } from '@/lib/admin/review-excerpt-resolution';
import { exactProposalSnapshot } from '@/lib/admin/review-apply';
import { notFound } from 'next/navigation';
import { getPendingProposalQueue, getProposal } from '@/lib/admin/review-repository';
import { getAppliedChanges } from '@/lib/admin/changelog-repository';
import type { CampChangeProposal } from '@/lib/admin/types';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import { CampFieldValue } from '@/components/admin/camp-field-controls';
import { ReviewPanel } from './review-panel';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { requireAdminAccess } from '@/lib/admin/access';
import { CampInvestigation } from '@/components/admin/camp-investigation';
import { ChatReviewProvider } from '@/components/admin/chat-review';
import { isFreshDiscoveryProposal } from '@/lib/admin/proposal-classification';
import { getSurveyReviewEvents } from '@/lib/admin/survey-review-events';
import {
  getOrCreateSurveyReviewSessionForProposal,
  SurveyReviewProposalStatusChangedError,
  type SurveyReviewSessionRecord,
} from '@/lib/admin/survey-review-sessions';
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

const PROPOSAL_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

type StaffSource = 'website' | 'screenshot' | 'history';
type StaffSuggestion = { source: StaffSource; model?: string; fromProposalId?: string };

/** A review created in Ask CampFit (`rawExtraction.via`), not by a crawl. */
function staffSuggestion(raw: Record<string, unknown> | null | undefined): StaffSuggestion | null {
  if (!raw || raw.via !== 'staff-investigation') return null;
  const source: StaffSource = raw.source === 'website' || raw.source === 'screenshot' ? raw.source : 'history';
  return {
    source,
    model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim().slice(0, 120) : undefined,
    fromProposalId: typeof raw.fromProposalId === 'string' && PROPOSAL_ID.test(raw.fromProposalId) ? raw.fromProposalId : undefined,
  };
}

const STAFF_FROM: Record<StaffSource, string> = {
  website: 'from a staff re-read of the listing website',
  screenshot: 'from a staff screenshot or pasted text',
  history: 'from saved crawl history',
};

const STAFF_CHECK: Record<StaffSource, string> = {
  website: 'No page snapshot was kept. Check each quote on the provider’s website before approving.',
  screenshot: 'Only text read from the screenshot or paste was used. The screenshot itself was never uploaded or kept. Check each quote on the provider’s own page before approving.',
  history: 'Check each quote on the provider’s page before approving.',
};

function buildQueueHref(searchParams: { community?: string; campId?: string; providerId?: string; page?: string; runId?: string; focus?: string }) {
  const qs = new URLSearchParams();
  if (searchParams.community) qs.set('community', searchParams.community);
  if (searchParams.campId) qs.set('campId', searchParams.campId);
  if (searchParams.providerId) qs.set('providerId', searchParams.providerId);
  if (searchParams.focus) qs.set('focus', searchParams.focus);
  if (searchParams.runId) qs.set('runId', searchParams.runId);
  if (searchParams.page) qs.set('page', searchParams.page);
  return `/admin/changes${qs.toString() ? `?${qs.toString()}` : ''}`;
}

function buildDetailHref(id: string, searchParams: { community?: string; campId?: string; providerId?: string; page?: string; runId?: string; focus?: string }) {
  const qs = new URLSearchParams();
  if (searchParams.community) qs.set('community', searchParams.community);
  if (searchParams.campId) qs.set('campId', searchParams.campId);
  if (searchParams.providerId) qs.set('providerId', searchParams.providerId);
  if (searchParams.focus) qs.set('focus', searchParams.focus);
  if (searchParams.runId) qs.set('runId', searchParams.runId);
  if (searchParams.page) qs.set('page', searchParams.page);
  return `/admin/changes/${id}${qs.toString() ? `?${qs.toString()}` : ''}`;
}

export default async function ChangePage(
  props: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ community?: string; campId?: string; providerId?: string; page?: string; runId?: string; focus?: string; from?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const proposal = await getProposal(params.id);
  if (!proposal || (searchParams.community && searchParams.community !== proposal.communitySlug)) notFound();
  const auth = await requireAdminAccess({ communitySlug: proposal.communitySlug, allowModerator: !!proposal.communitySlug });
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
  const closedView = async (closed: CampChangeProposal, notice?: string) => {
    const changes = await getAppliedChanges(closed.id);
    return <div className="space-y-4">
      <Link className="underline" href={backHref}>Back to queue</Link>
      <ReviewDetailHeading proposal={closed} />
      {notice && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{notice}</p>}
      <p role="status">This proposal is closed. {closed.status.toLowerCase()} {closed.reviewedBy && `by ${closed.reviewedBy}`}</p>
      {changes.length > 0 && <section className="glass-panel p-4">
        <h2 className="font-semibold">Applied changes</h2>
        <dl className="divide-y divide-cream-200">
          {changes.map(change => <div key={change.fieldName} className="py-2">
            <dt>{humanizeFieldName(change.fieldName)} · {change.changedBy}</dt>
            <dd><CampFieldValue field={change.fieldName} value={change.newValue} expanded /></dd>
          </div>)}
        </dl>
      </section>}
      {closed.reviewerNotes && <p>{closed.reviewerNotes}</p>}
      <Link className="btn-secondary" href={campHref}>View camp data</Link>
    </div>;
  };
  if (proposal.status !== 'PENDING') return closedView(proposal);
  let surveyReviewSessionRecord: SurveyReviewSessionRecord;
  try {
    surveyReviewSessionRecord = await getOrCreateSurveyReviewSessionForProposal(proposal, {
      actorId: auth.access.email ?? auth.access.userId,
    });
  } catch (error) {
    if (!(error instanceof SurveyReviewProposalStatusChangedError)) throw error;
    // Closed (e.g. by an automatic check) while this page was opening.
    // Nothing was opened or saved; show the read-only history instead.
    const latest = error.currentStatus === null ? null : await getProposal(proposal.id);
    if (!latest || latest.communitySlug !== proposal.communitySlug) notFound();
    if (latest.status !== 'PENDING') {
      return closedView(latest, 'This proposal was closed while the review was opening. No review was started and nothing was saved.');
    }
    return <div className="space-y-4">
      <Link className="underline" href={backHref}>Back to queue</Link>
      <ReviewDetailHeading proposal={latest} />
      <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        This proposal changed while the review was opening. Nothing was saved.{' '}
        <Link className="font-semibold underline" href={buildDetailHref(latest.id, searchParams)}>Reload the review</Link>
      </p>
    </div>;
  }
  const surveyReviewEvents = await getSurveyReviewEvents({
    proposalId: proposal.id,
    reviewSessionId: surveyReviewSessionRecord.id,
  });
  const [feedback, live, trustDisplays, snapshot] = await Promise.all([
    providerFeedback(proposal.id,proposal.campId),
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
  const currentUrl = typeof proposal.campData?.websiteUrl === 'string' ? safeExternalHref(proposal.campData.websiteUrl) : null;
  const staff = staffSuggestion(proposal.rawExtraction);
  const assistant = proposal.extractionModel === 'admin-assistant' || proposal.rawExtraction?.source === 'admin-assistant';
  const fromCrawl = proposal.crawlRunId && !assistant && !proposal.extractionModel?.startsWith('staff-investigation:');
  // Only a website re-read has a real source address; the others store a placeholder.
  const sourceLink = staff && staff.source !== 'website' ? null : proposal.sourceUrl;
  const differentSource = sourceLink && currentUrl && currentUrl !== safeExternalHref(sourceLink);
  const older = Date.now() - Date.parse(proposal.createdAt) > 30 * 86400000;
  const comparison = older && !snapshot && currentUrl
    ? await reviewComparison(proposal, proposal.campData?.websiteUrl, createCampfitSnapshotStore()).catch(() => undefined)
    : undefined;
  const overallConfidence = reportedOverallConfidence(proposal);
  // Created from another review in Ask CampFit: trust the stored record.
  // A review with no such record only says which review linked here, and only
  // when that one exists for the same camp.
  const storedOrigin = staff?.fromProposalId && staff.fromProposalId !== proposal.id ? staff.fromProposalId : undefined;
  const linkedFrom = !staff && searchParams.from && searchParams.from !== proposal.id && PROPOSAL_ID.test(searchParams.from)
    ? await getProposal(searchParams.from).then((from) => (from?.campId === proposal.campId ? from.id : undefined)).catch(() => undefined)
    : undefined;
  const originProposalId = storedOrigin ?? linkedFrom;
  if (proposal.proposedChanges.description) proposal.descriptionRevision = descriptionRevision(proposal);
  proposal.canSuggestDescription = auth.access.isAdmin && !!rewriteEvidence(proposal, snapshot?.citation.text);
  // The side panel shows the source and model as text; never the placeholder.
  const panelProposal = staff
    ? {
        ...proposal,
        sourceUrl: sourceLink ?? `No link: ${staff.source === 'screenshot' ? 'staff screenshot or pasted text' : 'saved crawl history'}`,
        extractionModel: `Ask CampFit${staff.model ? ` · ${staff.model}` : ''}`,
      }
    : proposal;
  const missingRequirements = await loadMissingRequirements(proposal.campId).catch((err) => {
    console.error('[admin/changes] loadMissingRequirements failed:', err);
    return 'unavailable' as const;
  });

  return (
    <div>
      {feedback.length > 0 && <section className="glass-panel p-4 mb-4 space-y-2 wrap-anywhere">
        <h2 className="font-bold">Provider feedback</h2>
        {feedback.map((report,index)=><p key={index} className="whitespace-pre-wrap">{report.description}</p>)}
        <p>Check the official evidence before applying changes. <Link className="underline" href="/admin/changes?tab=corrections">Open reports</Link></p>
      </section>}
      <ReviewNavigation
        backHref={backHref}
        backLabel="Back to queue"
        order="By priority"
        position={queue.position}
        total={queue.total}
        previousHref={queue.previousId ? buildDetailHref(queue.previousId, searchParams) : null}
        nextHref={queue.nextId ? buildDetailHref(queue.nextId, searchParams) : null}
      />
      <div className="flex flex-wrap items-start justify-between mb-3 gap-2">
        <div>
          <ReviewDetailHeading proposal={proposal} />
          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
            {differentSource ? <>
              <ExternalSourceLink label="Original" url={proposal.sourceUrl} />
              <ExternalSourceLink label="Current" url={currentUrl} />
            </> : sourceLink ? <ExternalSourceLink url={sourceLink} />
              : currentUrl ? <ExternalSourceLink label="Listing website" url={currentUrl} /> : null}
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
        {staff ? (
          <p className="flex flex-wrap gap-1 text-sm admin-text-muted" data-testid="staff-suggestion-origin">
            Suggested in Ask CampFit {STAFF_FROM[staff.source]} on {formatCampDate(proposal.createdAt)}
            {older && <strong> · Over 30 days old. Check the current season.</strong>}
          </p>
        ) : (
          <p className="flex flex-wrap gap-1 text-sm admin-text-muted">
            {fromCrawl
              ? `Crawl from ${formatCampDate(proposal.crawlStartedAt ?? proposal.crawlCompletedAt ?? proposal.createdAt)}`
              : `${assistant ? 'Admin assistant suggestion' : 'Review created'} on ${formatCampDate(proposal.createdAt)}`}
            {older && <strong> · Over 30 days old. Check the current season.</strong>}
            {fromCrawl && overallConfidence!==null && <> · {Math.round(overallConfidence*100)}% crawler confidence</>}
          </p>
        )}
      </div>
      {staff ? (
        <p role="status" data-testid="staff-suggestion-notice" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <strong>Staff suggestion, not a crawl.</strong>{' '}
          These quotes were found {STAFF_FROM[staff.source]} and kept for review. They can’t verify the listing.
          {' '}{STAFF_CHECK[staff.source]}
          {' '}<a className="font-semibold underline" href="#review-actions">Go to recrawl</a>
        </p>
      ) : snapshotState !== 'available' && (
        <p role="status" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {snapshotState === 'missing'
            ? 'No snapshot was saved. Check the provider page before accepting changes. These excerpts cannot verify the camp.'
            : 'The saved snapshot could not be verified. Reload or recrawl before accepting cited changes.'}
          {' '}<a className="font-semibold underline" href="#review-actions">Go to recrawl</a>
        </p>
      )}
      {comparison && (
        <section className="admin-surface mb-3 space-y-2 rounded-xl p-3 text-sm" aria-label="Current provider page">
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            <a className="underline" href={comparison.url} target="_blank" rel="noopener noreferrer">Compare provider page ↗</a>
            <span className="admin-text-muted">{formatCampDate(comparison.at)}</span>
          </div>
          <p>Separate page check only. The original evidence is still missing.</p>
          {comparison.missing.length > 0 && <p><strong>Quote missing or repeated</strong> · {comparison.missing.map(humanizeFieldName).join(', ')}</p>}
          {comparison.unquoted.length > 0 && <p><strong>Check manually</strong> · {comparison.unquoted.map(humanizeFieldName).join(', ')}</p>}
          {comparison.found.length > 0 && <p><strong>Quote still present</strong> · {comparison.found.map(humanizeFieldName).join(', ')}</p>}
        </section>
      )}
      <ExtractionNotices rawExtraction={proposal.rawExtraction} />

      {missingRequirements && (missingRequirements === 'unavailable' || missingRequirements.dataConfidence !== 'VERIFIED') && (
        <details className="mb-3">
          <summary className="cursor-pointer text-sm font-medium">What’s missing for verification</summary>
          <MissingRequirementsPanel guidance={missingRequirements} />
        </details>
      )}
      {/* Keep one authenticated Survey session across the page and the chat. */}
      <ChatReviewProvider>
        <CampInvestigation
          campId={proposal.campId}
          campName={proposal.campName}
          proposalId={proposal.id}
          proposalFields={Object.keys(proposal.proposedChanges)}
          freshDiscovery={!staff && isFreshDiscoveryProposal(proposal.proposedChanges)}
          canInvestigate={auth.access.isAdmin}
          originProposalId={originProposalId}
          originCreated={Boolean(storedOrigin)}
          viewer={auth.access.userId}
          key={proposal.id}
        >
          <ReviewPanel
            key={proposal.id}
            canManageHints={auth.access.isAdmin}
            proposal={panelProposal}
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
        </CampInvestigation>
      </ChatReviewProvider>
    </div>
  );
}

function ExternalSourceLink({ url, label }: { url: string; label?: string }) {
  const safeHref = safeExternalHref(url);
  const content = (
    <>
      <span>{label && <strong>{label} </strong>}{displayExternalUrl(url)}</span>
      <ExternalLink className="w-3.5 h-3.5" />
    </>
  );

  if (!safeHref) {
    return <span className="inline-flex items-center gap-1 text-bark-400">{content}</span>;
  }

  return (
    <a href={safeHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 max-w-full items-center gap-1 [overflow-wrap:anywhere] text-pine-600 hover:underline">
      {content}
    </a>
  );
}
