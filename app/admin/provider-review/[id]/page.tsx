import { ReviewNavigation } from '@/components/admin/workspace';
import Link from 'next/link';
import { formatReportedConfidence, reportedOverallConfidence } from '@/lib/admin/proposal-extraction-status';
import { notFound } from 'next/navigation';
import { ExternalLink } from 'lucide-react';
import { requireAdminAccess } from '@/lib/admin/access';
import { getPendingProviderProposalQueue, getProviderProposal } from '@/lib/admin/provider-repository';
import { ProviderReviewPanel } from './provider-review-panel';
import { AdminCopilot } from '@/components/admin/admin-copilot';
import { displayExternalUrl, safeExternalHref } from '@/lib/admin/safe-url';

export const dynamic = 'force-dynamic';

type QueueParams = { providerId?: string; page?: string; community?: string };

function buildQueueHref(searchParams: QueueParams) {
  const qs = new URLSearchParams();
  if (searchParams.community) qs.set('community', searchParams.community);
  if (searchParams.providerId) qs.set('providerId', searchParams.providerId);
  if (searchParams.page) qs.set('page', searchParams.page);
  return `/admin/provider-review${qs.toString() ? `?${qs.toString()}` : ''}`;
}

function buildDetailHref(id: string, searchParams: QueueParams) {
  const qs = new URLSearchParams();
  if (searchParams.community) qs.set('community', searchParams.community);
  if (searchParams.providerId) qs.set('providerId', searchParams.providerId);
  if (searchParams.page) qs.set('page', searchParams.page);
  return `/admin/provider-review/${id}${qs.toString() ? `?${qs.toString()}` : ''}`;
}

export default async function ProviderReviewDetailPage(
  props: {
    params: Promise<{ id: string }>;
    searchParams: Promise<QueueParams>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const proposal = await getProviderProposal(params.id);
  if (!proposal) notFound();

  const auth = await requireAdminAccess({ communitySlug: proposal.communitySlug, allowModerator: true });
  if ('error' in auth) notFound();

  const queue = await getPendingProviderProposalQueue({
    currentId: params.id,
    providerId: searchParams.providerId,
    // Previous and Next stay inside the community the queue was filtered to.
    communitySlugs: searchParams.community && (auth.access.isAdmin || auth.access.communities.includes(searchParams.community))
      ? [searchParams.community]
      : auth.access.isAdmin ? undefined : auth.access.communities,
  });
  const backHref = buildQueueHref(searchParams);
  const providerHref = `/admin/providers/${proposal.providerId}`;

  return (
    <div>
      <ReviewNavigation
        backHref={backHref}
        backLabel="Back to provider changes"
        order="Newest first"
        position={queue.position}
        total={queue.total}
        previousHref={queue.previousId ? buildDetailHref(queue.previousId, searchParams) : null}
        nextHref={queue.nextId ? buildDetailHref(queue.nextId, searchParams) : null}
      />
      <header className="mb-5 [overflow-wrap:anywhere]">
        <h1 className="font-display text-2xl font-extrabold text-bark-700">{proposal.providerName}</h1>
        <p className="mt-1 text-sm text-bark-400">
          Proposed {new Date(proposal.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Denver' })}
          {' · '}<span>Confidence {formatReportedConfidence(reportedOverallConfidence(proposal)).toLowerCase()}</span>
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 text-sm [&_a]:min-h-11 [&_a]:underline">
          <ExternalSourceLink url={proposal.sourceUrl} />
          <Link href={providerHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-pine-700">
            View provider data <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      </header>
      <ProviderReviewPanel
        proposal={proposal}
        queueContext={{
          backHref,
          nextHref: queue.nextId ? buildDetailHref(queue.nextId, searchParams) : null,
        }}
      />
      <AdminCopilot inline entityType="PROVIDER" entityId={proposal.providerId} />
    </div>
  );
}

function ExternalSourceLink({ url }: { url: string }) {
  const safeHref = safeExternalHref(url);
  const content = (
    <>
      <span>{displayExternalUrl(url)}</span>
      <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden />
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
