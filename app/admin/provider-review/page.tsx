import { AdminHeading } from '@/components/admin/workspace';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { formatReportedConfidence, reportedOverallConfidence } from '@/lib/admin/proposal-extraction-status';
import { ChevronRight } from 'lucide-react';
import { areaName } from '@/lib/communities';
import { formatCampDate } from '@/lib/date-format';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import { requireAdminAccess } from '@/lib/admin/access';
import { getPendingProviderProposals } from '@/lib/admin/provider-repository';
import { getPendingCount } from '@/lib/admin/review-repository';
import { getPendingReportCount } from '@/lib/admin/report-repository';
import { ChangeTabs, changeTabTitles } from '@/components/admin/change-tabs';

export const dynamic = 'force-dynamic';

type QueueParams = { page?: number | string; providerId?: string; community?: string };

function buildQueueHref(params: QueueParams) {
  const qs = new URLSearchParams();
  if (params.community) qs.set('community', params.community);
  if (params.page) qs.set('page', String(params.page));
  if (params.providerId) qs.set('providerId', params.providerId);
  return `/admin/provider-review${qs.toString() ? `?${qs.toString()}` : ''}`;
}

function buildDetailHref(id: string, params: QueueParams) {
  const qs = new URLSearchParams();
  if (params.community) qs.set('community', params.community);
  if (params.page) qs.set('page', String(params.page));
  if (params.providerId) qs.set('providerId', params.providerId);
  return `/admin/provider-review/${id}${qs.toString() ? `?${qs.toString()}` : ''}`;
}

export default async function ProviderReviewQueuePage(props: {
  searchParams: Promise<{ page?: string; providerId?: string; community?: string }>;
}) {
  const searchParams = await props.searchParams;
  // The same community filter as Camp changes, so the tabs keep their scope.
  const community = typeof searchParams.community === 'string' ? searchParams.community : undefined;
  const auth = await requireAdminAccess({ allowModerator: true, communitySlug: community });
  if ('error' in auth) return null;
  const scope = community ? [community] : auth.access.isAdmin ? undefined : auth.access.communities;

  const requested = Number(searchParams.page);
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 1_000_000 ? requested : 1;
  const providerId = searchParams.providerId || undefined;
  const limit = 25;
  const offset = (page - 1) * limit;
  const [{ proposals, total }, providerTotal, campTotal, correctionTotal] = await Promise.all([
    getPendingProviderProposals({ limit, offset, providerId, communitySlugs: scope }),
    // The tab counts every open provider change, not just one provider's.
    providerId ? getPendingProviderProposals({ limit: 1, communitySlugs: scope }).then((all) => all.total) : null,
    getPendingCount(scope),
    getPendingReportCount(scope),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  if (page > totalPages) redirect(buildQueueHref({ page: totalPages, providerId, community }));

  return (
    <div>
      <AdminHeading
        title={changeTabTitles.providers}
        description={total + ' pending · Check suggested edits to provider records.'}
      />
      {community && <p className="mb-3">{areaName(community)} · <Link className="underline" href={buildQueueHref({ providerId })}>Clear community</Link></p>}
      <ChangeTabs current="providers" community={community}
        counts={{ camps: campTotal, providers: providerTotal ?? total, corrections: correctionTotal }} />

      {providerId && (
        <div className="mb-4 flex items-center gap-2 flex-wrap">
          <span className="text-xs text-bark-300 uppercase tracking-wide">Active filter</span>
          <span className="inline-flex items-center rounded-full bg-pine-100 px-2.5 py-1 text-xs font-semibold text-pine-700">
            {proposals[0]?.providerName ?? 'Selected provider'}
          </span>
          <Link href={buildQueueHref({ community })} className="text-xs text-bark-400 hover:text-pine-600">
            Clear filter
          </Link>
        </div>
      )}

      {proposals.length === 0 ? (
        <div className="glass-panel p-16 text-center">
          <p className="text-bark-300 text-lg">No pending provider proposals</p>
          <p className="text-bark-200 text-sm mt-2">
            Assistant and trust tools can still propose provider edits.
          </p>
        </div>
      ) : (
        <div className="glass-panel divide-y divide-current/10 overflow-hidden">
          {proposals.map((proposal) => {
            const changeCount = Object.keys(proposal.proposedChanges ?? {}).length;
            const reported = reportedOverallConfidence(proposal);
            return (
              <Link
                key={proposal.id}
                href={buildDetailHref(proposal.id, { page, providerId, community })}
                className="flex items-center gap-3 px-4 py-3 sm:px-5 hover:bg-pine-100/50 dark:hover:bg-pine-400/10 focus-visible:outline-offset-[-3px] group"
              >
                <div className="flex-1 min-w-0 [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h2 className="font-semibold text-bark-700">{proposal.providerName}</h2>
                    <span className="text-xs text-bark-400">{areaName(proposal.communitySlug ?? '')}</span>
                  </div>
                  <p className="text-xs text-bark-500 mb-2">
                    {changeCount} suggested {changeCount === 1 ? 'change' : 'changes'} ·{' '}
                    {formatCampDate(proposal.createdAt)}
                    {' · '}Crawler confidence {formatReportedConfidence(reported).toLowerCase()}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.keys(proposal.proposedChanges ?? {})
                      .slice(0, 5)
                      .map((field) => (
                        <span
                          key={field}
                          className="px-2 py-0.5 rounded-full bg-cream-100 text-bark-500 text-xs"
                        >
                          {humanizeFieldName(field)}
                        </span>
                      ))}
                    {changeCount > 5 && (
                      <span className="text-xs text-bark-300">+{changeCount - 5} more</span>
                    )}
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-bark-300 shrink-0 group-hover:text-pine-500 transition-colors" />
              </Link>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-2 mt-6">
          {page > 1 && (
            <Link href={buildQueueHref({ page: page - 1, providerId, community })} className="btn-secondary text-sm">
              Previous
            </Link>
          )}
          <span className="px-4 py-2 text-sm text-bark-400">
            Page {page} of {totalPages}
          </span>
          {page < totalPages && (
            <Link href={buildQueueHref({ page: page + 1, providerId, community })} className="btn-secondary text-sm">
              Next
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
