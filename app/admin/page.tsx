import { getOpenFlagCount } from '@/lib/admin/flag-repository';
import { AdminHeading } from '@/components/admin/workspace';
import { sourceReviewIds } from '@/lib/admin/source-decisions';
import { RunStatus } from '@/components/admin/queue-status';
import { areaName } from '@/lib/communities';
import { runOutcome } from './crawls/camp-log-view';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight, Flag, Building2, Inbox, ListChecks, MessageSquare, PencilLine, ShieldQuestion } from 'lucide-react';
import { requireAdminAccess } from '@/lib/admin/access';
import { getRecentCrawlRuns } from '@/lib/admin/crawl-repository';
import { getPendingCount, getPendingReports, getUnverifiedCamps } from '@/lib/admin/review-repository';
import { getPendingProviderProposalCount } from '@/lib/admin/provider-repository';
import { activityLabels } from '@/lib/public-metrics';
import { publicActivity, getParentActivity, getDashboardMetrics, getVerifiedCoverageMetric } from '@/lib/admin/metrics-repository';
import { mailSetup } from '@/lib/contact';
import { registrationAlertSummary } from '@/lib/notification-repository';
import { digestReady } from '@/lib/weekly-digest';
import { CrawlModal } from './crawl-modal';

export const dynamic = 'force-dynamic';

export default async function AdminDashboard({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const { period } = await searchParams;
  const days = period === '1' ? 1 : period === '7' ? 7 : 30;
  const scope = auth.access.isAdmin ? undefined : auth.access.communities;
  const [proposals, providers, corrections, unverified, runs, coverage, metrics, alerts, activity, traffic, reviews, flags] = await Promise.all([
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
  ]);

  const searches = (traffic?.search_results ?? 0) + (traffic?.search_empty ?? 0);
  const queues = [
    ...(activity ? [{ icon: Inbox, name: 'Private requests', count: activity.requests, href: '/admin/inbox' }] : []),
    { icon: MessageSquare, name: 'Listing corrections', count: corrections.total, href: '/admin/review?tab=reports' },
    { icon: Flag, name: 'Staff flags', count: flags, href: '/admin/trust' },
    { icon: ListChecks, name: 'Listing checks', count: reviews.length, href: '/admin/crawl-failures' },
    { icon: PencilLine, name: 'Camp changes', count: proposals, href: '/admin/review' },
    { icon: Building2, name: 'Provider changes', count: providers, href: '/admin/provider-review' },
    { icon: ShieldQuestion, name: 'Unverified camps', count: unverified.total, href: '/admin/review?tab=unverified' },
  ];

  return (
    <div className="space-y-7">
      <AdminHeading title="Dashboard" description={scope ? scope.map(areaName).join(', ') : 'All communities'}>
        <Link href="/admin/directory" className="btn-secondary">Directory review</Link>
        <CrawlModal communities={scope} />
      </AdminHeading>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="glass-panel p-5">
          <h2 className="font-display text-lg font-bold text-bark-700">Needs review</h2>
          <div className="mt-3 divide-y divide-current/10">
            {queues.map(({ name, href, count, icon: Icon }) => (
              <Link key={href} href={href} className="flex items-center gap-3 py-3 text-sm font-semibold hover:underline">
                <Icon aria-hidden size={18} className={count ? 'text-pine-700' : 'text-bark-400'} />
                <span className="flex-1">{name}</span>
                <span className={count ? 'rounded-full bg-pine-100 px-2.5 py-1 tabular-nums text-pine-800' : 'text-bark-400'}>{count || 'Clear'}</span>
                <ChevronRight className="h-4 w-4 text-pine-600" />
              </Link>
            ))}
          </div>
        </section>

        <section className="glass-panel p-5" data-testid="verified-coverage">
          <h2 className="font-display text-lg font-bold text-bark-700">Verified coverage</h2>
          <p className="mt-4 font-display text-4xl font-extrabold tabular-nums" data-testid="coverage-pct">
            {coverage.total ? `${coverage.pct}%` : '—'}
          </p>
          <p className="mt-1 text-sm">{coverage.verified} of {coverage.total} public camps meet all camp and session requirements.</p>
          <div className="my-5 h-2 overflow-hidden rounded-full bg-cream-300">
            <div className="h-full bg-pine-500" style={{ width: `${coverage.pct}%` }} />
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            <Link className="btn-secondary" href="/admin/directory?filter=verification">Check missing details</Link>
            <Link className="btn-secondary" href="/admin/directory?filter=hours">Check session hours</Link>
            <Link className="btn-secondary" href="/admin/camps/new">Add camp</Link>
            <Link className="btn-secondary" href="/admin/providers/new">Add provider</Link>
          </div>
        </section>
      </div>

      <section className="glass-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-bark-700">Recent crawls</h2>
          <div className="flex flex-wrap gap-4 text-sm font-semibold text-pine-600">
            <Link href="/admin/crawl-failures?show=diagnostics" className="hover:underline">Crawler diagnostics</Link>
            <Link href="/admin/crawls" className="hover:underline">{scope ? 'Crawl monitor' : 'Monitor and schedule'}</Link>
          </div>
        </div>
        {!runs.length && <p className="mt-4 text-sm">No crawls recorded for these communities.</p>}
        <div className="mt-2 divide-y divide-current/10">
          {runs.map(run => {
            const outcome = runOutcome(run);
            return (
              <Link key={run.id} href={`/admin/crawls?runId=${run.id}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm hover:underline">
                <RunStatus {...outcome} />
                <span className="flex-1 min-w-44">{run.processedCamps}/{run.totalCamps} camps{run.newProposals > 0 && ` · ${run.newProposals} proposals`}{outcome.failed > 0 && ` · ${outcome.failed} errors`}{outcome.preserved > 0 && ` · ${outcome.preserved} preserved`}</span>
                <span className="text-xs">{new Date(run.startedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Denver', timeZoneName: 'short' })}</span>
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            );
          })}
        </div>
      </section>
      {traffic && <section id="activity" className="glass-panel p-5 text-sm scroll-mt-24" aria-label="Public activity">
        <div className="flex flex-wrap gap-3 justify-between items-center">
          <h2 className="font-display text-lg font-bold">Public activity</h2>
          <nav className="flex flex-wrap gap-2" aria-label="Activity period">
            {[1, 7, 30].map(period => (
              <Link key={period} href={'/admin?period=' + period + '#activity'} prefetch={false}
                aria-current={days === period ? 'page' : undefined}
                className={days === period ? 'btn-primary text-sm' : 'btn-secondary text-sm'}>
                {period === 1 ? 'Today' : 'Last ' + period + ' days'}
              </Link>
            ))}
          </nav>
        </div>
        <dl className="my-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Object.entries(activityLabels).map(([key,label]) => <div key={key}><dt>{label}</dt>
            <dd className="text-xl font-bold tabular-nums">{traffic[key] ?? 0}</dd></div>)}
        </dl>
        {searches > 0 && <p className="font-semibold mb-2">
          {Math.round(100 * (traffic.search_empty ?? 0) / searches)}% of {searches} searches returned no camps.
        </p>}
        <p className="mb-2">Search counts include filter changes after a short pause. We don’t store search terms.
          Search conversions count the first save, provider click or plan addition within 30 minutes of a search with matches in the same tab. New match clicks come from Following. A family can count more than once.</p>
        <p>Denver time, including today. Counting started late on December 13, 2026. Repeat views count again.
          Empty searches count the first suggestion that would work, checking cities before weeks.
          Recovery counts a later filtered search with results on the same page.
          Provider clicks don’t confirm bookings. Browsers with tracking disabled may be missing.</p>
      </section>}
      {activity && <section className="glass-panel p-5 text-sm" aria-label="Parent activity">
        <h2 className="font-display text-lg font-bold">Parent activity</h2>
        <dl className="my-4 grid gap-4 sm:grid-cols-3">
          {[
            ['Accounts with saved camps', activity.savers], ['Saves in the last 30 days', activity.recent],
            ['Accounts following updates', activity.followers], ['Area and search follows', activity.follows], ['Camp date watches', activity.watches],
            ['Accounts with invite links', activity.links], ['Referred signups', activity.referrals], ['Qualified referrals', activity.qualified], ['Plans with at least two families', activity.plans],
            ['Accounts planning sessions', activity.planners], ['Weekly email subscribers', activity.subscribers],
            ['Weekly emails accepted in 7 days', activity.delivered], ['Unconfirmed digest attempts in 7 days', activity.unconfirmed],
          ].map(([label, value]) => <div key={label}>
            <dt>{label}</dt><dd className="text-xl font-bold tabular-nums">{value}</dd>
          </div>)}
        </dl>
        <p>These counts reflect current records. Saves include only public camps still on a list. An invite link can be created without being sent.</p>
        <p>These counts include signed-in accounts only. Date watches are separate from saves. A referral qualifies after email verification and a first save.</p>
      </section>}
      {alerts && <MailStatus alerts={alerts} />}
      {metrics && (
        <details className="glass-panel p-5 text-sm">
          <summary className="cursor-pointer font-semibold">Review and extraction quality · Last 30 days</summary>
          <p className="my-3">Fields approved {Math.round(metrics.approvalRate * 100)}% · Average extraction confidence {Math.round(metrics.avgConfidence * 100)}%</p>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <h3 className="font-bold">Field rejection rates</h3>
              {metrics.fieldRejectionRates.map(row => <p key={row.field}>{row.field} · {Math.round(row.rejectionRate * 100)}% of {row.total}</p>)}
              {!metrics.fieldRejectionRates.length && <p>No reviews recorded.</p>}
            </div>
            <div>
              <h3 className="font-bold">Crawl failures by website</h3>
              <p className="mb-2 text-xs">Includes pages that loaded but could not be read or matched to one camp.</p>
              {metrics.siteFailureRates.map(row => <p key={row.host}>{row.host} · {Math.round(row.failureRate * 100)}% of {row.total}</p>)}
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
      <h2 id="mail-heading" className="font-display text-lg font-bold text-bark-700">Email delivery</h2>
      <p>Registration alerts in the past 7 days · {alerts.accepted} accepted by Resend ·{' '}
        <strong>{alerts.failed} failed</strong> · {alerts.pending} pending</p>
      {alerts.failed > 0 && <p>Check the sender domain and API key. The daily job retries failed alerts while the opening date is still eligible.</p>}
      <ul className="list-disc pl-5 space-y-1">
        <li>{sending ? 'Sender settings are present. Verify the domain in the Resend team that issued the key.'
          : 'Set the sender address and sending key for alerts and private messages.'}</li>
        <li>{digestReady() ? 'Weekly matches are available by opt-in.' : 'Weekly matches are paused until the sending domain is verified.'}</li>
        {!destination && <li>Set the private destination for the contact form and forwarded email.</li>}
        <li>{!forwarding ? 'Public inbox hidden. Complete the forwarding settings and signed webhook.'
          : showInbox ? 'The contact page displays the public inbox.'
            : 'Public inbox hidden. Confirm a forwarded message reaches the owner before publishing.'}</li>
      </ul>
      <p>Acceptance does not confirm inbox delivery. Check the message in{' '}
        <a className="underline" href="https://resend.com/emails" rel="noreferrer" target="_blank">Resend emails</a>.</p>
      <div className="flex flex-wrap gap-4 font-semibold text-pine-600">
        <a href="https://resend.com/domains" rel="noreferrer" target="_blank">Sender domains</a>
        <a href="https://resend.com/webhooks" rel="noreferrer" target="_blank">Receiving webhooks</a>
        <Link href="/contact">Contact page</Link>
      </div>
    </section>
  );
}
