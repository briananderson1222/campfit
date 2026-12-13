import Link from 'next/link';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { requireAdminAccess } from '@/lib/admin/access';
import { getRecentCrawlRuns } from '@/lib/admin/crawl-repository';
import { getPendingCount, getPendingReports, getUnverifiedCamps } from '@/lib/admin/review-repository';
import { getPendingProviderProposalCount } from '@/lib/admin/provider-repository';
import { getDashboardMetrics, getVerifiedCoverageMetric } from '@/lib/admin/metrics-repository';
import { CrawlModal } from './crawl-modal';

export const dynamic = 'force-dynamic';

export default async function AdminDashboard() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const scope = auth.access.isAdmin ? undefined : auth.access.communities;
  const [proposals, providers, corrections, unverified, runs, coverage, metrics] = await Promise.all([
    getPendingCount(scope),
    getPendingProviderProposalCount(scope),
    getPendingReports({ communitySlugs: scope, limit: 0 }),
    getUnverifiedCamps({ communitySlugs: scope, limit: 0 }),
    getRecentCrawlRuns(5, scope),
    getVerifiedCoverageMetric(scope),
    auth.access.isAdmin ? getDashboardMetrics() : null,
  ]);

  const queues = [
    { name: 'Listing corrections', count: corrections.total, href: '/admin/review?tab=reports' },
    { name: 'Camp proposals', count: proposals, href: '/admin/review' },
    { name: 'Provider proposals', count: providers, href: '/admin/provider-review' },
    { name: 'Camps without verification or a proposal', count: unverified.total, href: '/admin/review?tab=unverified' },
  ];

  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-bark-700">Dashboard</h1>
          <p className="mt-1 text-sm text-bark-500">{scope ? scope.join(', ') : 'All communities'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/admin/directory" className="btn-secondary">Directory review</Link>
          <CrawlModal communities={scope} />
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="glass-panel p-5">
          <h2 className="font-display text-lg font-bold text-bark-700">Needs review</h2>
          <div className="mt-3 divide-y divide-cream-300">
            {queues.map(({ name, href, count }) => (
              <Link key={href} href={href} className="flex items-center gap-3 py-3 text-sm font-semibold hover:underline">
                <span className="flex-1">{name}</span>
                <span className="font-display text-xl tabular-nums">{count}</span>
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
            <Link className="btn-secondary" href="/admin/camps/new">Add camp</Link>
            <Link className="btn-secondary" href="/admin/providers/new">Add provider</Link>
          </div>
        </section>
      </div>

      <section className="glass-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-bark-700">Recent crawls</h2>
          <div className="flex flex-wrap gap-4 text-sm font-semibold text-pine-600">
            <Link href="/admin/crawl-failures" className="hover:underline">Investigate failures</Link>
            <Link href="/admin/crawls" className="hover:underline">{scope ? 'Crawl monitor' : 'Monitor and schedule'}</Link>
          </div>
        </div>
        {!runs.length && <p className="mt-4 text-sm">No crawls recorded for these communities.</p>}
        <div className="mt-2 divide-y divide-cream-300">
          {runs.map(run => (
            <Link key={run.id} href={`/admin/crawls?runId=${run.id}`}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm hover:underline">
              <strong className="w-24 capitalize">{run.status.toLowerCase()}</strong>
              <span className="flex-1 min-w-44">{run.processedCamps}/{run.totalCamps} camps · {run.newProposals} proposals · {run.errorCount} errors</span>
              <span className="text-xs">{new Date(run.startedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Denver', timeZoneName: 'short' })}</span>
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          ))}
        </div>
      </section>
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
