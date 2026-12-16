import { OperationChart } from './operation-chart';
import { OperationLinks, OperationSummary, Meter } from './operation-summary';
import { operations } from '@/lib/admin/operations';
import { getOpenFlagCount } from '@/lib/admin/flag-repository';
import { AdminHeading } from '@/components/admin/workspace';
import { sourceReviewIds } from '@/lib/admin/source-decisions';
import { RunStatus } from '@/components/admin/queue-status';
import { areaName } from '@/lib/communities';
import { runOutcome } from './crawls/camp-log-view';
import Link from 'next/link';
import {
  ArrowUpRight,
  ChevronRight,
  Flag,
  Building2,
  Inbox,
  ListChecks,
  MessageSquare,
  PencilLine,
  ShieldQuestion,
} from 'lucide-react';
import { requireAdminAccess } from '@/lib/admin/access';
import { getRecentCrawlRuns } from '@/lib/admin/crawl-repository';
import { getPendingCount, getPendingReports, getUnverifiedCamps } from '@/lib/admin/review-repository';
import { getPendingProviderProposalCount } from '@/lib/admin/provider-repository';
import { activityLabels } from '@/lib/public-metrics';
import {
  publicActivity,
  getParentActivity,
  getDashboardMetrics,
  getVerifiedCoverageMetric,
} from '@/lib/admin/metrics-repository';
import { mailSetup } from '@/lib/contact';
import { registrationAlertSummary } from '@/lib/notification-repository';
import { digestReady } from '@/lib/weekly-digest';
import { CrawlModal } from './crawl-modal';

export const dynamic = 'force-dynamic';

export default async function AdminDashboard({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const { period } = await searchParams;
  const days = period === '1' ? 1 : period === '7' ? 7 : 30;
  const scope = auth.access.isAdmin ? undefined : auth.access.communities;
  const [
    proposals,
    providers,
    corrections,
    unverified,
    runs,
    coverage,
    metrics,
    alerts,
    activity,
    traffic,
    reviews,
    flags,
    system,
  ] = await Promise.all([
    getPendingCount(scope),
    getPendingProviderProposalCount(scope),
    getPendingReports({ communitySlugs: scope, limit: 0 }),
    getUnverifiedCamps({ communitySlugs: scope, limit: 0 }),
    getRecentCrawlRuns(5, scope),
    getVerifiedCoverageMetric(scope),
    auth.access.isAdmin ? getDashboardMetrics() : null,
    auth.access.isAdmin ? registrationAlertSummary() : null,
    auth.access.isAdmin ? getParentActivity() : null,
    auth.access.isAdmin ? publicActivity(days) : null,
    sourceReviewIds(scope),
    getOpenFlagCount(scope),
    operations(scope),
  ]);

  const searches = (traffic?.search_results ?? 0) + (traffic?.search_empty ?? 0);
  const queues = [
    ...(activity
      ? [{ icon: Inbox, name: 'Private requests', count: activity.requests, href: '/admin/inbox' }]
      : []),
    {
      icon: MessageSquare,
      name: 'Listing corrections',
      count: corrections.total,
      href: '/admin/review?tab=reports',
    },
    { icon: Flag, name: 'Staff flags', count: flags, href: '/admin/trust' },
    { icon: ListChecks, name: 'Listing checks', count: reviews.length, href: '/admin/crawl-failures' },
    { icon: PencilLine, name: 'Camp changes', count: proposals, href: '/admin/review' },
    { icon: Building2, name: 'Provider changes', count: providers, href: '/admin/provider-review' },
    {
      icon: ShieldQuestion,
      name: 'Unverified camps',
      count: unverified.total,
      href: '/admin/review?tab=unverified',
    },
  ];

  return (
    <div className="space-y-7">
      <AdminHeading
        title="Dashboard"
        description={scope ? scope.map(areaName).join(', ') : 'All communities'}
      >
        <Link href="/admin/directory" className="btn-secondary">
          Directory review
        </Link>
        <CrawlModal communities={scope} />
      </AdminHeading>

      <div className="space-y-4">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <OperationChart days={system.days} admin={auth.access.isAdmin} />
          <OperationSummary data={system} verified={coverage} />
        </div>
        <OperationLinks data={system} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="glass-panel p-5">
          <h2 className="font-display text-lg font-bold text-bark-700">Needs review</h2>
          <div className="mt-3 divide-y divide-current/10">
            {queues.map(({ name, href, count, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className="flex items-center gap-3 py-3 text-sm font-semibold hover:underline"
              >
                <Icon aria-hidden size={18} className={count ? 'text-pine-700' : 'text-bark-400'} />
                <span className="flex-1">{name}</span>
                <span className="hidden sm:block w-1/4">
                  <Meter value={count} total={Math.max(...queues.map((q) => q.count))} tone="sky" />
                </span>
                <span
                  className={
                    count
                      ? 'rounded-full bg-pine-100 px-2.5 py-1 tabular-nums text-pine-800'
                      : 'text-bark-400'
                  }
                >
                  {count || 'Clear'}
                </span>
                <ChevronRight className="h-4 w-4 text-pine-600" />
              </Link>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-4 text-sm font-semibold text-pine-700">
            <Link href="/admin/directory?filter=hours" className="hover:underline">
              Check session hours
            </Link>
            <Link href="/admin/camps/new" className="hover:underline">
              Add camp
            </Link>
            <Link href="/admin/providers/new" className="hover:underline">
              Add provider
            </Link>
          </div>
        </section>

        <section className="glass-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-bold text-bark-700">Recent crawls</h2>
            <div className="flex flex-wrap gap-4 text-sm font-semibold text-pine-600">
              <Link href="/admin/crawl-failures?show=diagnostics" className="hover:underline">
                Crawler diagnostics
              </Link>
              <Link href="/admin/crawls" className="hover:underline">
                {scope ? 'Crawl monitor' : 'Monitor and schedule'}
              </Link>
            </div>
          </div>
          {!runs.length && <p className="mt-4 text-sm">No crawls recorded for these communities.</p>}
          <div className="mt-2 divide-y divide-current/10">
            {runs.map((run) => {
              const outcome = runOutcome(run);
              return (
                <Link
                  key={run.id}
                  href={`/admin/crawls?runId=${run.id}`}
                  className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 py-3 text-sm hover:underline"
                >
                  <RunStatus {...outcome} />
                  <span className="col-span-2 row-start-2">
                    {run.processedCamps}/{run.totalCamps} camps
                    {run.newProposals > 0 && ` · ${run.newProposals} proposals`}
                    {outcome.failed > 0 && ` · ${outcome.failed} errors`}
                    {outcome.preserved > 0 && ` · ${outcome.preserved} preserved`}
                  </span>
                  <span className="text-xs col-start-1 row-start-3">
                    {new Date(run.startedAt).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZone: 'America/Denver',
                      timeZoneName: 'short',
                    })}
                  </span>
                  <ArrowUpRight className="h-4 w-4 col-start-2 row-start-1" />
                </Link>
              );
            })}
          </div>
        </section>
      </div>
      {traffic && (
        <section id="activity" className="glass-panel p-5 text-sm scroll-mt-24" aria-label="Public activity">
          <div className="flex flex-wrap gap-3 justify-between items-center">
            <h2 className="font-display text-lg font-bold">Public activity</h2>
            <nav className="flex flex-wrap gap-2" aria-label="Activity period">
              {[1, 7, 30].map((period) => (
                <Link
                  key={period}
                  href={'/admin?period=' + period + '#activity'}
                  prefetch={false}
                  aria-current={days === period ? 'page' : undefined}
                  className={days === period ? 'btn-primary text-sm' : 'btn-secondary text-sm'}
                >
                  {period === 1 ? 'Today' : 'Last ' + period + ' days'}
                </Link>
              ))}
            </nav>
          </div>
          <div className="my-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">
            {(
              [
                'directory',
                'detail',
                'open_session',
                'provider_visit',
                'camp_saved',
                'calendar_export',
              ] as const
            ).map((key) => (
              <div key={key}>
                <div className="mb-1 flex justify-between gap-2">
                  <span>{activityLabels[key]}</span>
                  <strong>{traffic[key] ?? 0}</strong>
                </div>
                <Meter
                  value={traffic[key] ?? 0}
                  total={Math.max(
                    ...[
                      'directory',
                      'detail',
                      'open_session',
                      'provider_visit',
                      'camp_saved',
                      'calendar_export',
                    ].map((k) => traffic[k] ?? 0),
                  )}
                  tone="sky"
                />
              </div>
            ))}
          </div>
          {searches > 0 && (
            <div className="mb-3">
              <Meter value={traffic.search_results ?? 0} total={searches} />
              <p className="mt-1">
                {traffic.search_results ?? 0} searches with matches ·{' '}
                {Math.round((100 * (traffic.search_empty ?? 0)) / searches)}% of {searches} searches returned
                no camps.
              </p>
            </div>
          )}
          <details>
            <summary className="cursor-pointer font-semibold">All events and counting rules</summary>
            <dl className="my-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
              {Object.entries(activityLabels).map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd className="text-xl font-bold tabular-nums">{traffic[key] ?? 0}</dd>
                </div>
              ))}
            </dl>
            <p className="mb-2">
              Search counts include filter changes after a short pause. We don’t store search terms. Search
              conversions count the first save, provider click or plan addition within 30 minutes of a search
              with matches in the same tab. New match clicks come from Following. A family can count more than
              once.
            </p>
            <p>
              Denver time, including today. Counting started late on December 13, 2026. Repeat views count
              again. Empty searches count the first suggestion that would work, checking cities before weeks.
              Recovery counts a later filtered search with results on the same page. Provider clicks don’t
              confirm bookings. Browsers with tracking disabled may be missing.
            </p>
          </details>
        </section>
      )}
      {activity && (
        <section className="glass-panel p-5 text-sm" aria-label="Parent activity">
          <h2 className="font-display text-lg font-bold">Parent activity</h2>
          <div className="my-4 grid gap-4 sm:grid-cols-3">
            {(
              [
                ['Saving camps', activity.savers],
                ['Following updates', activity.followers],
                ['Planning sessions', activity.planners],
              ] as const
            ).map(([label, n]) => (
              <div key={label}>
                <p className="mb-1">
                  <strong>{n}</strong> accounts · {label}
                </p>
                <Meter value={n} total={Math.max(activity.savers, activity.planners, activity.followers)} />
              </div>
            ))}
          </div>
          <details>
            <summary className="cursor-pointer font-semibold">All account metrics and referrals</summary>
            <dl className="my-4 grid gap-4 sm:grid-cols-3">
              {[
                ['Accounts with saved camps', activity.savers],
                ['Saves in the last 30 days', activity.recent],
                ['Accounts following updates', activity.followers],
                ['Area and search follows', activity.follows],
                ['Camp date watches', activity.watches],
                ['Accounts with invite links', activity.links],
                ['Referred signups', activity.referrals],
                ['Qualified referrals', activity.qualified],
                ['Plans with at least two families', activity.plans],
                ['Accounts planning sessions', activity.planners],
                ['Weekly email subscribers', activity.subscribers],
                ['Weekly emails accepted in 7 days', activity.delivered],
                ['Unconfirmed digest attempts in 7 days', activity.unconfirmed],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd className="text-xl font-bold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <p>
              These counts reflect current records. Saves include only public camps still on a list. An invite
              link can be created without being sent.
            </p>
            <p>
              These counts include signed-in accounts only. Date watches are separate from saves. A referral
              qualifies after email verification and a first save.
            </p>
          </details>
        </section>
      )}
      {alerts && <MailStatus alerts={alerts} />}
      {metrics && (
        <details className="glass-panel p-5 text-sm">
          <summary className="cursor-pointer font-semibold">
            Review and extraction quality · Last 30 days
          </summary>
          <p className="my-3">
            Fields approved{' '}
            {metrics.approvalRate === null ? '—' : Math.round(metrics.approvalRate * 100) + '%'} · Average
            extraction confidence{' '}
            {metrics.avgConfidence === null ? '—' : Math.round(metrics.avgConfidence * 100) + '%'}
          </p>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <h3 className="font-bold">Field rejection rates</h3>
              {metrics.fieldRejectionRates.map((row) => (
                <p key={row.field}>
                  {row.field} · {Math.round(row.rejectionRate * 100)}% of {row.total}
                  <Meter value={row.rejectionRate} total={1} tone="gold" />
                </p>
              ))}
              {!metrics.fieldRejectionRates.length && <p>No reviews recorded.</p>}
            </div>
            <div>
              <h3 className="font-bold">Crawl failures by website</h3>
              <p className="mb-2 text-xs">
                Includes pages that loaded but could not be read or matched to one camp.
              </p>
              {metrics.siteFailureRates.map((row) => (
                <p key={row.host}>
                  {row.host} · {Math.round(row.failureRate * 100)}% of {row.total}
                  <Meter value={row.failureRate} total={1} tone="rust" />
                </p>
              ))}
              {!metrics.siteFailureRates.length && <p>No website checks recorded.</p>}
            </div>
          </div>
        </details>
      )}
    </div>
  );
}

function MailStatus({ alerts }: { alerts: Awaited<ReturnType<typeof registrationAlertSummary>> }) {
  const { sending, destination, forwarding, showInbox } = mailSetup();
  return (
    <section className="glass-panel p-5 text-sm space-y-3" aria-labelledby="mail-heading">
      <h2 id="mail-heading" className="font-display text-lg font-bold text-bark-700">
        Email delivery
      </h2>
      <p>
        Registration alerts in the past 7 days · {alerts.accepted} accepted by Resend ·{' '}
        <strong>{alerts.failed} failed</strong> · {alerts.pending} pending
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        {(['accepted', 'failed', 'pending'] as const).map((key, i) => (
          <div key={key}>
            <span className="mb-1 block capitalize">
              {key} · {alerts[key]}
            </span>
            <Meter
              tone={i === 0 ? 'pine' : i === 1 ? 'rust' : 'gold'}
              value={alerts[key]}
              total={alerts.accepted + alerts.failed + alerts.pending}
            />
          </div>
        ))}
      </div>
      {alerts.failed > 0 && (
        <p>
          Check the sender domain and API key. The daily job retries failed alerts while the opening date is
          still eligible.
        </p>
      )}
      <ul className="list-disc pl-5 space-y-1">
        <li>
          {sending
            ? 'Sender settings are present. Verify the domain in the Resend team that issued the key.'
            : 'Set the sender address and sending key for alerts and private messages.'}
        </li>
        <li>
          {digestReady()
            ? 'Weekly matches are available by opt-in.'
            : 'Weekly matches are paused until the sending domain is verified.'}
        </li>
        {!destination && <li>Set the private destination for the contact form and forwarded email.</li>}
        <li>
          {!forwarding
            ? 'Public inbox hidden. Complete the forwarding settings and signed webhook.'
            : showInbox
              ? 'The contact page displays the public inbox.'
              : 'Public inbox hidden. Confirm a forwarded message reaches the owner before publishing.'}
        </li>
      </ul>
      <p>
        Acceptance does not confirm inbox delivery. Check the message in{' '}
        <a className="underline" href="https://resend.com/emails" rel="noreferrer" target="_blank">
          Resend emails
        </a>
        .
      </p>
      <div className="flex flex-wrap gap-4 font-semibold text-pine-600">
        <a href="https://resend.com/domains" rel="noreferrer" target="_blank">
          Sender domains
        </a>
        <a href="https://resend.com/webhooks" rel="noreferrer" target="_blank">
          Receiving webhooks
        </a>
        <Link href="/contact">Contact page</Link>
      </div>
    </section>
  );
}
