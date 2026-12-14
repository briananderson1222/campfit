import { areaName } from '@/lib/communities';
import { REPORT_TYPES } from '@/lib/camp-report';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getPendingCount, getRankedReviewQueue, getUnverifiedCamps, getPendingReports } from '@/lib/admin/review-repository';
import { reportedOverallConfidence, storedExtractionIncompleteness } from '@/lib/admin/proposal-extraction-status';
import { cn } from '@/lib/utils';
import { ChevronRight, AlertTriangle, Clock, Flag } from 'lucide-react';
import { ReportActions } from './report-actions';
import { requireAdminAccess } from '@/lib/admin/access';
import { BatchAcceptPanel } from './batch-accept-panel';
import { ShadowAutoAcceptBadge } from '@/components/admin/shadow-auto-accept-badge';
import { NewCampMarker } from './new-camp-marker';

export const dynamic = 'force-dynamic';

const REPORT_TYPE_COLORS: Record<string, string> = {
  WRONG_INFO: 'bg-red-100 text-red-600',
  MISSING_INFO: 'bg-amber-100 text-amber-700',
  CAMP_CLOSED: 'bg-bark-100 text-bark-600',
  OTHER: 'bg-cream-200 text-bark-500',
};

const FIELD_PRIORITY: Record<string, number> = {
  name: 0,
  registrationStatus: 1,
  description: 2,
  websiteUrl: 3,
  city: 4,
  neighborhood: 5,
  address: 6,
  ageGroups: 7,
  schedules: 8,
  pricing: 9,
};

function prioritizedFields(fields: string[]) {
  return [...fields].sort((fieldA, fieldB) => {
    const priorityA = FIELD_PRIORITY[fieldA] ?? 100;
    const priorityB = FIELD_PRIORITY[fieldB] ?? 100;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return fieldA.localeCompare(fieldB);
  });
}

function buildReviewHref(params: {
  tab?: string;
  community?: string;
  page?: number | string;
  campId?: string;
  providerId?: string;
  runId?: string;
  focus?: string;
}) {
  const qs = new URLSearchParams();
  if (params.community) qs.set('community', params.community);
  if (params.tab) qs.set('tab', params.tab);
  if (params.page) qs.set('page', String(params.page));
  if (params.campId) qs.set('campId', params.campId);
  if (params.runId) qs.set('runId', params.runId);
  if (params.focus) qs.set('focus', params.focus);
  if (params.providerId) qs.set('providerId', params.providerId);
  return `/admin/review?${qs.toString()}`;
}

function buildDetailHref(proposalId: string, params: {
  community?: string;
  page?: number | string;
  campId?: string;
  providerId?: string;
  runId?: string;
  focus?: string;
}) {
  const qs = new URLSearchParams();
  if (params.community) qs.set('community', params.community);
  if (params.page) qs.set('page', String(params.page));
  if (params.campId) qs.set('campId', params.campId);
  if (params.runId) qs.set('runId', params.runId);
  if (params.focus) qs.set('focus', params.focus);
  if (params.providerId) qs.set('providerId', params.providerId);
  return `/admin/review/${proposalId}${qs.toString() ? `?${qs.toString()}` : ''}`;
}

export default async function ReviewQueuePage(
  props: {
    searchParams: Promise<{ community?: string; page?: string; tab?: string; campId?: string; providerId?: string; runId?: string; focus?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const community = typeof searchParams.community === 'string' ? searchParams.community : undefined;
  const auth = await requireAdminAccess({ allowModerator: true, communitySlug: community });
  if ('error' in auth) return null;
  const tab = searchParams.tab === 'unverified' ? 'unverified'
    : searchParams.tab === 'reports' ? 'reports'
    : 'proposals';
  const page = Math.max(1, parseInt(searchParams.page ?? '1', 10) || 1);
  const campId = tab === 'proposals' ? searchParams.campId : undefined;
  const providerId = tab === 'proposals' ? searchParams.providerId : undefined;
  const runId = tab === 'proposals' ? searchParams.runId : undefined;
  const focus = tab === 'proposals' ? searchParams.focus : undefined;
  const scope = community ? [community] : auth.access.isAdmin ? undefined : auth.access.communities;
  const filters = { campId, providerId, runId, focus, community };
  const limit = 25;
  const offset = (page - 1) * limit;

  const [{ batchReady, needsReview, total: proposalTotal, rankedCount, batchTotal, individualTotal }, { camps: unverifiedCamps, total: unverifiedTotal }, { reports, total: reportTotal }] =
    await Promise.all([
      tab === 'proposals' ? getRankedReviewQueue({
        ...filters, limit, offset,
        communitySlugs: scope,
      }) : getPendingCount(scope).then(total => ({
        total, rankedCount: total, batchReady: [], needsReview: [], batchTotal: 0, individualTotal: 0,
      })),
      getUnverifiedCamps({
        limit,
        offset,
        communitySlugs: scope,
      }),
      getPendingReports({
        limit,
        offset,
        communitySlugs: scope,
      }),
    ]);

  const activeTotal = tab === 'unverified' ? unverifiedTotal
    : tab === 'reports' ? reportTotal : Math.max(batchTotal, individualTotal);
  const totalPages = Math.max(1, Math.ceil(activeTotal / limit));
  if (page > totalPages) redirect(buildReviewHref({ tab, page: totalPages, ...filters }));
  const queueHref = buildReviewHref({ ...filters, page: page > 1 ? page : undefined });

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-bark-700">Review Queue</h1>
          <Link href={community ? "/admin/directory?tab=history&community=" + encodeURIComponent(community) : "/admin/directory?tab=history"} className="text-sm font-semibold underline">Decision history</Link>
          <p className="text-bark-400 text-sm mt-1">
            {proposalTotal} pending proposal{proposalTotal !== 1 ? 's' : ''}
            {rankedCount < proposalTotal && (
              <span className="text-amber-600"> (showing {rankedCount} of {proposalTotal} — ranked queue is capped)</span>
            )} ·{' '}
            {unverifiedTotal} unverified camp{unverifiedTotal !== 1 ? 's' : ''} ·{' '}
            {reportTotal} listing correction{reportTotal !== 1 ? 's' : ''}
          </p>
        </div>
      </div>

      {community && <p className="mb-3">{areaName(community)} · <Link className="underline" href={buildReviewHref({tab})}>Clear community</Link></p>}
      {(campId || providerId || runId || focus) && (
        <div className="mb-4 flex items-center gap-2 flex-wrap">
          <span className="text-xs text-bark-300 uppercase tracking-wide">Active filters</span>
          {runId && <Link className="text-sm underline" href={`/admin/crawls?runId=${encodeURIComponent(runId)}`}>Return to crawl</Link>}
          {campId && (
            <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700">
              Camp: {campId}
            </span>
          )}
          {providerId && (
            <span className="inline-flex items-center rounded-full bg-pine-100 px-2.5 py-1 text-xs font-semibold text-pine-700">
              Provider: {providerId}
            </span>
          )}
          <Link href="/admin/review" className="text-xs text-bark-400 hover:text-pine-600">
            Clear filters
          </Link>
        </div>
      )}

      <div className="flex flex-wrap gap-1 mb-5 border-b border-cream-300/60">
        <TabLink href={buildReviewHref({ tab: 'proposals', page: 1, ...filters })} active={tab === 'proposals'}>
          Pending Proposals
          {proposalTotal > 0 && (
            <span className="ml-1.5 inline-flex items-center justify-center px-1.5 py-0.5 rounded-full bg-amber-400 text-white text-[10px] font-bold leading-none">
              {proposalTotal}
            </span>
          )}
        </TabLink>
        <TabLink href={buildReviewHref({ tab: 'unverified', community })} active={tab === 'unverified'}>
          Unverified Camps
          {unverifiedTotal > 0 && (
            <span className="ml-1.5 inline-flex items-center justify-center px-1.5 py-0.5 rounded-full bg-red-400 text-white text-[10px] font-bold leading-none">
              {unverifiedTotal}
            </span>
          )}
        </TabLink>
        <TabLink href={buildReviewHref({ tab: 'reports', community })} active={tab === 'reports'}>
          Listing corrections
          {reportTotal > 0 && (
            <span className="ml-1.5 inline-flex items-center justify-center px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-none">
              {reportTotal}
            </span>
          )}
        </TabLink>
      </div>

      {tab === 'proposals' && (
        <nav aria-label="Filter proposals" className="mb-5 flex flex-wrap gap-2 text-sm">
          {Object.entries({ '': 'All changes', recent: 'Past 24 hours', upcoming: 'Upcoming sessions', details: 'Dates, fees or registration',
            incomplete: 'Partial reads', missing: 'Missing snapshot reference', older: 'Over 30 days old' }).map(([value, label]) => (
            <Link key={value} prefetch={false} href={buildReviewHref({ ...filters, focus: value })}
              aria-current={(focus ?? '') === value ? 'page' : undefined}
              className={cn('rounded-lg px-3 py-2', (focus ?? '') === value ? 'bg-pine-700 text-white' : 'bg-cream-100 text-bark-600 hover:bg-cream-200')}>
              {label}
            </Link>
          ))}
        </nav>
      )}

      {tab === 'proposals' && (
        batchReady.length === 0 && needsReview.length === 0 ? (
          <div className="glass-panel p-16 text-center">
            <p className="text-bark-300 text-lg">No pending proposals</p>
            <p className="text-bark-200 text-sm mt-2">{community && <p className="mb-3">{areaName(community)} · <Link className="underline" href={buildReviewHref({tab})}>Clear community</Link></p>}
      {(campId || providerId || runId || focus) ? 'No pending changes match these filters.' : 'Run a crawl to generate proposals for review.'}</p>
          </div>
        ) : (
          <div className="space-y-8">
            <section>
              <h2 className="font-display font-bold text-bark-700 mb-3 flex items-center gap-2">
                Batch-ready
                <span className="text-sm font-normal text-bark-400">
                  ({batchTotal}) · Matching evidence, highest confidence first
                </span>
              </h2>
              {batchTotal > 0 && !batchReady.length
                ? <p>Batch changes are on earlier pages.</p>
                : <BatchAcceptPanel key={queueHref} proposals={batchReady} queueSearch={queueHref.split('?')[1]} />}
            </section>

            <section>
              <h2 className="font-display font-bold text-bark-700 mb-3 flex items-center gap-2">
                Needs individual review
                <span className="text-sm font-normal text-bark-400">
                  ({individualTotal}) · Lowest confidence first
                </span>
              </h2>
              {needsReview.length === 0 ? (
                <div className="glass-panel p-10 text-center text-bark-300 text-sm">{individualTotal ? 'Individual changes are on earlier pages.' : 'Nothing needs individual review right now.'}</div>
              ) : (
                <div className="space-y-3">
                  {needsReview.map(proposal => {
                    const changeCount = Object.keys(proposal.proposedChanges).length;
                    const conf = reportedOverallConfidence(proposal);
                    return (
                      <Link
                        key={proposal.id} prefetch={false}
                        href={buildDetailHref(proposal.id, { page, ...filters })}
                        className="glass-panel p-5 flex items-center gap-4 hover:border-pine-300/60 transition-colors group"
                      >
                        <ConfidenceBadge value={conf} />
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <h3 className="font-semibold text-bark-700 group-hover:text-pine-600 transition-colors truncate">
                              {proposal.campName}
                            </h3>
                            <span className="text-xs text-bark-300 shrink-0">{proposal.communitySlug}</span>
                            <span className="text-xs">{proposal.familySaves??0} saves · {proposal.currentSessions??0} upcoming sessions</span>
                            <NewCampMarker proposedChanges={proposal.proposedChanges} />
                            <ShadowAutoAcceptBadge show={proposal.shadowAutoAccept} />
                          </div>
                          <p className="text-xs text-bark-400 mb-2">
                            {changeCount} field{changeCount !== 1 ? 's' : ''} changed
                            {storedExtractionIncompleteness(proposal.rawExtraction) && <strong className="text-amber-800"> · Partial read</strong>}
                            {(!proposal.snapshotRef || !proposal.snapshotBodyHash) && <strong className="text-amber-800"> · Missing snapshot reference</strong>}
                            {proposal.crawlCompletedAt && (
                              <span> · Crawled {new Date(proposal.crawlCompletedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })}</span>
                            )}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {prioritizedFields(Object.keys(proposal.proposedChanges)).slice(0, 5).map(field => (
                              <span key={field} className="px-2 py-0.5 rounded-full bg-cream-100 text-bark-500 text-xs">
                                {field}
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
            </section>
          </div>
        )
      )}

      {tab === 'unverified' && (
        unverifiedCamps.length === 0 ? (
          <div className="glass-panel p-16 text-center">
            <p className="text-bark-300 text-lg">No unverified camps outside the proposal queue.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {unverifiedCamps.map(camp => (
              <Link
                key={camp.id}
                href={`/admin/camps/${camp.id}`}
                className="glass-panel px-5 py-3.5 flex items-center gap-4 hover:border-pine-300/60 transition-colors group"
              >
                <ConfidencePill confidence={camp.dataConfidence} />
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-bark-700 group-hover:text-pine-600 transition-colors truncate">
                    {camp.name}
                  </p>
                  <p className="text-xs text-bark-400 mt-0.5 flex items-center gap-2">
                    <span>{camp.communitySlug}</span>
                    {camp.lastVerifiedAt ? (
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Last verified {new Date(camp.lastVerifiedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })}
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-amber-500">
                        <AlertTriangle className="w-3 h-3" />
                        Never verified
                      </span>
                    )}
                    {!camp.websiteUrl && (
                      <span className="text-red-400">No website URL</span>
                    )}
                  </p>
                </div>
                <ChevronRight className="w-5 h-5 text-bark-300 shrink-0 group-hover:text-pine-500 transition-colors" />
              </Link>
            ))}
          </div>
        )
      )}

      {tab === 'reports' && (
        reports.length === 0 ? (
          <div className="glass-panel p-16 text-center">
            <Flag className="w-8 h-8 text-bark-200 mx-auto mb-3" />
            <p className="text-bark-300 text-lg">No pending listing corrections</p>
          </div>
        ) : (
          <div className="space-y-3">
            {reports.map(report => (
              <article key={report.id} className="glass-panel p-5 flex flex-col sm:flex-row sm:flex-wrap items-start gap-4">
                <div className={cn(
                  'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                  REPORT_TYPE_COLORS[report.type] ?? 'bg-cream-200 text-bark-400'
                )}>
                  <Flag className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0 max-w-full [overflow-wrap:anywhere]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Link href={`/admin/camps/${report.campId}`} className="font-semibold text-bark-700 hover:text-pine-600 transition-colors">
                      {report.campName}
                    </Link>
                    <span className={cn('text-xs font-semibold px-2 py-0.5 rounded-full', REPORT_TYPE_COLORS[report.type])}>
                      {REPORT_TYPES[report.type] ?? report.type}
                    </span>
                  </div>
                  <p className="text-sm text-bark-500 mt-1.5 leading-relaxed whitespace-pre-wrap">{report.description}</p>
                  <p className="text-xs text-bark-300 mt-2">
                    {report.listingAccess?'Approved provider submission':report.userEmail ?? 'Anonymous'} ·{' '}
                    {new Date(report.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })}
                  </p>
                </div>
                <ReportActions reportId={report.id} campName={report.campName} campSlug={report.campSlug}
                  communitySlug={report.communitySlug} description={report.description} />
              </article>
            ))}
          </div>
        )
      )}

      {totalPages > 1 && (
        <div className="flex justify-center gap-2 mt-8">
          {page > 1 && (
            <Link href={buildReviewHref({ tab, page: page - 1, ...filters })} className="btn-secondary text-sm">Previous</Link>
          )}
          <span className="px-4 py-2 text-sm text-bark-400">Page {page} of {totalPages}</span>
          {page < totalPages && (
            <Link href={buildReviewHref({ tab, page: page + 1, ...filters })} className="btn-secondary text-sm">Next</Link>
          )}
        </div>
      )}
    </div>
  );
}

function TabLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        'px-4 py-2.5 text-sm font-medium flex items-center border-b-2 -mb-px transition-colors',
        active
          ? 'border-pine-500 text-pine-600'
          : 'border-transparent text-bark-400 hover:text-bark-600 hover:border-bark-300'
      )}
    >
      {children}
    </Link>
  );
}

function ConfidenceBadge({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <div className="w-14 h-14 rounded-2xl flex flex-col items-center justify-center shrink-0 bg-cream-200 text-bark-500 font-semibold" title="No confidence was reported for these changes">
        <span className="text-[11px] leading-tight text-center">Not<br />reported</span>
      </div>
    );
  }
  const pct = Math.round(value * 100);
  return (
    <div className={cn(
      'w-14 h-14 rounded-2xl flex flex-col items-center justify-center shrink-0 text-white font-bold',
      pct >= 80 ? 'bg-pine-500' : pct >= 50 ? 'bg-amber-400' : 'bg-red-400'
    )}>
      <span className="text-lg leading-none">{pct}</span>
      <span className="text-[10px] leading-none opacity-80">%</span>
    </div>
  );
}

function ConfidencePill({ confidence }: { confidence: string }) {
  const color = confidence === 'VERIFIED'
    ? 'bg-pine-100 text-pine-700'
    : confidence === 'STALE'
      ? 'bg-amber-100 text-amber-700'
      : 'bg-red-100 text-red-600';

  return (
    <span className={cn('px-2 py-1 rounded-full text-xs font-semibold shrink-0', color)}>
      {confidence}
    </span>
  );
}
