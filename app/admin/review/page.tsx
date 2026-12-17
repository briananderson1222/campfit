import { olderInstructions } from '@/lib/admin/review-resolution';
import { AdminHeading } from '@/components/admin/workspace';
import { QueueStatus } from '@/components/admin/queue-status';
import { SlidersHorizontal, ChevronDown } from 'lucide-react';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import { formatCampDate } from '@/lib/date-format';
import { reviewCaution } from '@/lib/admin/proposal-classification';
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

const proposalViews: Record<string,string> = { '': 'All changes', changed: 'Edited since crawl', 'past-registration': 'Past registration dates', recent: 'Past 24 hours', upcoming: 'Upcoming sessions', details: 'Dates, fees or registration',
            incomplete: 'Partial reads', missing: 'No saved page', older: 'Over 30 days old' };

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
  origin?:string;
  report?:string;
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
  if (params.tab==='reports' && params.origin) qs.set('origin',params.origin);
  if (params.tab==='reports' && params.report) qs.set('report',params.report);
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
    searchParams: Promise<{ origin?:string; report?:string; community?: string; page?: string; tab?: string; campId?: string; providerId?: string; runId?: string; focus?: string }>;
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
  const focus = tab === 'proposals' && typeof searchParams.focus === 'string' && Object.hasOwn(proposalViews,searchParams.focus)
    ? searchParams.focus : undefined;
  const scope = community ? [community] : auth.access.isAdmin ? undefined : auth.access.communities;
  const origin = tab==='reports' && (searchParams.origin==='provider'||searchParams.origin==='missing') ? searchParams.origin : undefined;
  const report = origin && typeof searchParams.report==='string' ? searchParams.report : undefined;
  const filters = { campId, providerId, runId, focus, community, origin, report };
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
        origin,report,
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
      <AdminHeading title="Camp changes" description={tab === 'reports' ? 'Check reported issues, update the camp and mark the report reviewed.'
        : tab === 'unverified' ? 'These camps have no pending changes. Open a record to check missing details.'
        : 'Check suggestions against the source before publishing.'}>
        {tab === 'proposals' && <Link className="btn-secondary" href="/admin/crawl-failures">Check unmatched listings</Link>}
        <Link href={community ? "/admin/directory?tab=history&community=" + encodeURIComponent(community) : "/admin/directory?tab=history"} className="btn-secondary">Decision history</Link>
      </AdminHeading>
      {rankedCount < proposalTotal && <p>Showing {rankedCount} of {proposalTotal} proposals. Use a filter to narrow the queue.</p>}

      {community && <p className="mb-3">{areaName(community)} · <Link className="underline" href={buildReviewHref({tab})}>Clear community</Link></p>}
      {(campId || providerId || runId || focus) && (
        <div className="mb-4 flex items-center gap-2 flex-wrap">
          <span className="text-xs text-bark-300 uppercase tracking-wide">Active filters</span>
          {runId && <Link className="text-sm underline" href={`/admin/crawls?runId=${encodeURIComponent(runId)}`}>Return to crawl</Link>}
          {campId && (
            <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700">
              {(batchReady[0] ?? needsReview[0])?.campName || 'Selected camp'}
            </span>
          )}
          {providerId && (
            <span className="inline-flex items-center rounded-full bg-pine-100 px-2.5 py-1 text-xs font-semibold text-pine-700">
              Provider: {providerId}
            </span>
          )}
          <Link href={buildReviewHref({community})} className="text-sm underline">
            Clear filters
          </Link>
        </div>
      )}

      <div className="grid grid-cols-3 sm:flex gap-1 mb-5 border-b border-cream-300/60">
        <TabLink href={buildReviewHref({ tab: 'proposals', page: 1, ...filters })} active={tab === 'proposals'}>
          Proposals
          {proposalTotal > 0 && (
            <span className="inline-flex items-center justify-center min-w-5 h-5 rounded-full bg-pine-100 text-pine-700 px-1.5 text-xs font-bold">
              {proposalTotal}
            </span>
          )}
        </TabLink>
        <TabLink href={buildReviewHref({ tab: 'unverified', community })} active={tab === 'unverified'}>
          Unverified
          {unverifiedTotal > 0 && (
            <span className="inline-flex items-center justify-center min-w-5 h-5 rounded-full bg-pine-100 text-pine-700 px-1.5 text-xs font-bold">
              {unverifiedTotal}
            </span>
          )}
        </TabLink>
        <TabLink href={buildReviewHref({ tab: 'reports', community })} active={tab === 'reports'}>
          Corrections
          {reportTotal > 0 && (
            <span className="inline-flex items-center justify-center min-w-5 h-5 rounded-full bg-pine-100 text-pine-700 px-1.5 text-xs font-bold">
              {reportTotal}
            </span>
          )}
        </TabLink>
      </div>

      {tab === 'proposals' && (
        <details key={focus ?? ''} className="group mb-5 text-sm">
          <summary className="btn-secondary inline-flex min-h-11 max-w-full cursor-pointer list-none px-3 [&::-webkit-details-marker]:hidden">
            <SlidersHorizontal size={16} aria-hidden /> Filter proposals
            <span className="text-pine-700">{proposalViews[focus ?? '']}</span>
            <ChevronDown size={16} aria-hidden className="shrink-0 group-open:rotate-180"/>
          </summary>
          <nav aria-label="Filter proposals" className="mt-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {Object.entries(proposalViews).map(([value, label]) => (
            <Link key={value} prefetch={false} href={buildReviewHref({ ...filters, focus: value })}
              aria-current={(focus ?? '') === value ? 'page' : undefined}
              className={cn('filter-chip justify-center text-center max-sm:px-2', (focus ?? '') === value ? 'filter-chip-active font-bold underline underline-offset-4' : 'filter-chip-inactive')}>
              {label}
            </Link>
          ))}
          </nav>
        </details>
      )}

      {tab === 'proposals' && (
        batchReady.length === 0 && needsReview.length === 0 ? (
          <div className="glass-panel p-16 text-center">
            <p className="text-bark-300 text-lg">No pending proposals</p>
            <p className="text-bark-500 text-sm mt-2">{(campId || providerId || runId || focus) ? 'No pending changes match these filters.' : 'Run a crawl to generate proposals for review.'}</p>
          </div>
        ) : (
          <div className="space-y-8">
            <section className={batchTotal===0?'hidden':''}>
              <h2 className="font-display font-bold text-bark-700 mb-2">
                Matching suggestions
                <span className="text-sm font-normal text-bark-400">
                  ({batchTotal} {batchTotal===1?"listing":"listings"})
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
                  ({individualTotal})
                </span>
              </h2>
              {needsReview.length === 0 ? (
                <div className="glass-panel p-10 text-center text-bark-300 text-sm">{individualTotal ? 'Individual changes are on earlier pages.' : 'Nothing needs individual review right now.'}</div>
              ) : (
                <div className="glass-panel divide-y divide-current/10 overflow-hidden">
                  {needsReview.map(proposal => {
                    const changeCount = Object.keys(proposal.proposedChanges).length;
                    const cautions = Object.entries(proposal.proposedChanges)
                      .filter(([field, diff]) => reviewCaution(field, diff)).map(([field]) => humanizeFieldName(field));
                    const conf = reportedOverallConfidence(proposal);
                    return (
                      <Link
                        key={proposal.id} prefetch={false}
                        href={buildDetailHref(proposal.id, { page, ...filters })}
                        className="flex items-center gap-3 px-4 py-3 sm:px-5 hover:bg-pine-100/50 dark:hover:bg-pine-400/10 focus-visible:outline-offset-[-3px] group"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <h3 className="font-semibold text-bark-700 group-hover:text-pine-600 transition-colors [overflow-wrap:anywhere]">
                              {proposal.campName}
                            </h3>
                            <span className="text-xs text-bark-300 shrink-0">{areaName(proposal.communitySlug??"")}</span>
                            {!!proposal.familySaves && <span className="text-xs">{proposal.familySaves} {proposal.familySaves === 1 ? "save" : "saves"}</span>}
                            {!!proposal.currentSessions && <span className="text-xs">{proposal.currentSessions} upcoming {proposal.currentSessions === 1 ? "session" : "sessions"}</span>}
                            <NewCampMarker proposedChanges={proposal.proposedChanges} />
                            <ShadowAutoAcceptBadge show={proposal.shadowAutoAccept} />
                          </div>
                          <p className="text-xs text-bark-400 mb-2">
                            {changeCount} suggested {changeCount===1?'change':'changes'} · {formatCampDate(proposal.crawlCompletedAt??proposal.createdAt)}
                            {conf!==null && <> · {Math.round(conf*100)}% crawler confidence</>}
                            {proposal.appliedFields?.length>0 && <> · {proposal.appliedFields.length} applied</>}

                          </p>
                          <div className="mb-2 flex flex-wrap gap-2 empty:hidden">
                            {storedExtractionIncompleteness(proposal.rawExtraction) && <QueueStatus state="attention"><strong>Partial read</strong></QueueStatus>}
                            {(!proposal.snapshotRef || !proposal.snapshotBodyHash)
                              ? <QueueStatus state="attention">No saved page</QueueStatus>
                              : proposal.evidenceState === 'intact'
                                ? <QueueStatus state="done">Saved page readable</QueueStatus>
                                : proposal.evidenceState && <QueueStatus state="blocked">Saved page unavailable</QueueStatus>}
                            {proposal.aged && proposal.differentSource && <QueueStatus state="attention">Different source</QueueStatus>}
                          </div>
                          {proposal.olderAction && (
                            <p className="mb-2 text-sm font-semibold admin-text-strong">
                              {proposal.olderAction === 'sameSource' && proposal.evidenceState === 'intact'
                                ? 'Compare the saved page with current details'
                                : olderInstructions[proposal.olderAction]}
                            </p>
                          )}
                          {!!proposal.contextFields?.length && <p className="text-sm font-semibold text-amber-800 mb-2">
                            Edited since crawl · {proposal.newerFields?.length===changeCount?'All suggestions need rechecking':
                              proposal.newerFields?.length ? proposal.newerFields.length+' protected' : 'Check related changes'}
                          </p>}
                          {cautions.length > 0 && <p className="mb-2 text-sm font-semibold">Check with provider · {cautions.join(', ')}</p>}
                          <div className="flex flex-wrap gap-1.5">
                            {prioritizedFields(Object.keys(proposal.proposedChanges)).slice(0, 5).map(field => (
                              <span key={field} className="px-2 py-0.5 rounded-full bg-cream-100 text-bark-500 text-xs">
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
            </section>
          </div>
        )
      )}

      {tab === 'unverified' && <p className="mb-3 text-sm">Camps awaiting verification with no pending crawl suggestions. Open a camp to see what still needs evidence.</p>}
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
                  <p className="font-semibold text-bark-700 group-hover:text-pine-600 transition-colors [overflow-wrap:anywhere]">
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

      {tab === 'reports' && <nav aria-label="Correction filters" className="mb-4 flex flex-wrap gap-2">
        {([['','All corrections'],['provider','Provider reports'],['missing','Missing provider details']] as const).map(([key,label])=><Link key={key} href={buildReviewHref({tab,community,origin:key})}
          className={(origin??'')===key && !report?'btn-primary':'btn-secondary'}>{label}</Link>)}
      </nav>}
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
                  {report.listingAccess && report.type==='MISSING_INFO' && <p className="font-bold mt-2">{report.pickup?'Provider supplied aftercare details':'Provider supplied missing details'}</p>}
                  <p className="text-sm text-bark-500 mt-1.5 leading-relaxed whitespace-pre-wrap">{report.description}</p>
                  <p className="text-xs text-bark-300 mt-2">
                    {report.listingAccess?'Approved provider submission':report.userEmail ?? 'Anonymous'} ·{' '}
                    {new Date(report.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })}
                  </p>
                </div>
                {report.providerProposal && <Link className="underline" href={'/admin/review/'+encodeURIComponent(report.providerProposal)}>Check proposed changes</Link>}
                {report.recrawlRequest && <Link className="underline" href={'/admin/camps/'+encodeURIComponent(report.campId)+'#investigate'}>Review website recheck request</Link>}
                <ReportActions reportId={report.id} campName={report.campName} campSlug={report.campSlug}
                  communitySlug={report.communitySlug} description={report.description} />
              </article>
            ))}
          </div>
        )
      )}

      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-2 mt-6">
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
        'min-w-0 px-1 sm:px-4 py-2.5 text-xs sm:text-sm font-medium flex flex-col sm:flex-row gap-1 items-center justify-center border-b-2 -mb-px transition-colors',
        active
          ? 'border-pine-500 text-pine-600'
          : 'border-transparent text-bark-400 hover:text-bark-600 hover:border-bark-300'
      )}
    >
      {children}
    </Link>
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
