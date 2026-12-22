import { AdSettingsPanel } from '../ad-settings';
import { AudienceSettings } from '../audience-settings';
import { OperationChart } from '../operation-chart';
import { Meter, OperationLinks, OperationSummary } from '../operation-summary';
import { OperationOutcomes } from '../operation-outcomes';
import { operationDays, operationSummary } from '@/lib/admin/operations';
import { ageSummary, buildWork } from '@/lib/admin/work-queue';
import { workInput } from '@/lib/admin/work-repository';
import { outcomeMetrics } from '@/lib/admin/outcome-metrics';
import { AdminHeading } from '@/components/admin/workspace';
import { RunStatus } from '@/components/admin/queue-status';
import { areaName } from '@/lib/communities';
import { runOutcome } from '../crawls/camp-log-view';
import Link from 'next/link';
import { ArrowUpRight, MessagesSquare } from 'lucide-react';
import { requireAdminAccess } from '@/lib/admin/access';
import { getRecentCrawlRuns } from '@/lib/admin/crawl-repository';
import { activityLabels } from '@/lib/public-metrics';
import {
  listingGeography,
  publicActivity,
  getParentActivity,
  getDashboardMetrics,
  getVerifiedCoverageMetric,
} from '@/lib/admin/metrics-repository';
import { mailSetup } from '@/lib/contact';
import { growthMetrics } from '@/lib/admin/growth-metrics';
import { GrowthFunnels } from '../growth-funnels';
import { campaignSignups } from '@/lib/admin/user-directory';
import { previewMetrics } from '@/lib/admin/preview-metrics';
import { ListingGeography } from '../listing-geography';
import { RegistrationPreview } from '../registration-preview';
import { registrationAlertSummary } from '@/lib/notification-repository';
import { digestReady } from '@/lib/weekly-digest';

export const dynamic = 'force-dynamic';

// How the directory and the crawler are doing. Nothing here needs a decision:
// open work is on the Work page, and every figure links to the list behind it.
export default async function AdminInsights({
  searchParams,
}: {
  searchParams: Promise<{ ads?: string; analytics?: string; period?: string }>;
}) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const { ads, analytics, period } = await searchParams;
  const days = period === '1' ? 1 : period === '7' ? 7 : 30;
  // Moderators see only their assigned communities in every list and metric.
  const scope = auth.access.isAdmin ? undefined : auth.access.communities;
  const [work, history, outcomes, runs, coverage, quality, alerts, activity, traffic, growth, preview, signups, places] = await Promise.all([
    workInput(scope),
    operationDays(scope),
    outcomeMetrics(scope),
    getRecentCrawlRuns(5, scope),
    getVerifiedCoverageMetric(scope),
    auth.access.isAdmin ? getDashboardMetrics() : null,
    auth.access.isAdmin ? registrationAlertSummary() : null,
    auth.access.isAdmin ? getParentActivity() : null,
    auth.access.isAdmin ? publicActivity(days) : null,
    // Admin only: account-wide referral and billing outcomes.
    auth.access.isAdmin ? growthMetrics() : null,
    // Admin only: free Premium preview, bounded to its own window.
    auth.access.isAdmin ? previewMetrics() : null,
    auth.access.isAdmin ? campaignSignups().catch(() => null) : null,
    auth.access.isAdmin ? listingGeography() : null,
  ]);
  const system = { days: history, ...operationSummary(work.plan) };
  // The age of open work uses the same list as the Work page.
  const { needs } = buildWork(work);
  const searches = (traffic?.search_results ?? 0) + (traffic?.search_empty ?? 0);

  return (
    <div className="space-y-7">
      <AdminHeading
        title="Insights"
        description={(scope ? scope.map(areaName).join(', ') : 'All communities') + ' · How the directory and the crawler are doing.'}
      >
        <Link href="/admin?work=needs#work" prefetch={false} className="btn-secondary">
          Open work ({needs.length})
        </Link>
      </AdminHeading>

      {/* The page is long. Each section is one jump away. */}
      <nav aria-label="On this page" className="-mt-3">
        <ul className="flex flex-wrap gap-x-5 text-sm font-semibold text-pine-700">
          {[
            ['Operations', 'operations'],
            ['Outcomes', 'outcomes'],
            ['Recent crawls', 'crawls'],
            ...(traffic ? [['Public activity', 'activity']] : []),
            ...(activity ? [['Parent activity', 'parents']] : []),
            ...(places ? [['Locations', 'places']] : []),
            ...(growth ? [['Growth', 'growth']] : []),
            ...(preview ? [['Registration preview', 'preview']] : []),
            ...(auth.access.isAdmin ? [['Ads', 'ads']] : []),
            ...(alerts ? [['Email delivery', 'mail']] : []),
          ].map(([label, id]) => (
            <li key={id}>
              <a href={'#' + id} className="inline-flex min-h-11 items-center hover:underline">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div id="operations" className="space-y-4 scroll-mt-24">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <OperationChart days={system.days} admin={auth.access.isAdmin} />
          <OperationSummary data={system} verified={coverage} />
        </div>
        <OperationLinks data={system} />
        <OperationOutcomes metrics={outcomes} age={ageSummary(needs)} quality={quality} />
      </div>

      <section id="crawls" className="glass-panel p-5 scroll-mt-24" aria-labelledby="crawls-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="crawls-heading" className="font-display text-lg font-bold text-bark-700">
            Recent crawls
          </h2>
          <div className="flex flex-wrap gap-4 text-sm font-semibold text-pine-600">
            <Link href="/admin/crawls/diagnostics" className="hover:underline">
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
      {traffic && (
        <section id="activity" className="glass-panel p-5 text-sm scroll-mt-24" aria-label="Public activity">
          <div className="flex flex-wrap gap-3 justify-between items-center">
            <h2 className="font-display text-lg font-bold">Public activity</h2>
            <nav className="flex flex-wrap gap-2" aria-label="Activity period">
              {[1, 7, 30].map((period) => (
                <Link
                  key={period}
                  href={'/admin/insights?period=' + period + '#activity'}
                  prefetch={false}
                  aria-current={days === period ? 'page' : undefined}
                  className={days === period ? 'btn-primary text-sm' : 'btn-secondary text-sm'}
                >
                  {period === 1 ? 'Today' : 'Last ' + period + ' days'}
                </Link>
              ))}
            </nav>
          </div>
          <div className="my-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-cream-100 p-3 dark:bg-white/5">
            <div>
              <h3 className="font-semibold">Visitors, browsers and countries</h3>
              <p>See estimated visitors, devices and referral sources with your Vercel sign-in.</p>
            </div>
            <a className="btn-secondary text-sm" target="_blank" rel="noopener noreferrer"
              href="https://vercel.com/briananderson1222-2849s-projects/camp.fit/analytics">
              Open Vercel Web Analytics ↗
            </a>
          </div>
          <AudienceSettings result={analytics} />
          <h3 className="font-semibold">CampFit events</h3>
          <p>Repeat views count again. Totals use Denver time. Counting began late on December 13, 2026.</p>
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
          <section className="my-4 space-y-2 border-y border-current/10 py-4" aria-label="After a search">
            <h3 className="font-semibold">After a search with matches</h3>
            <p>{traffic.search_results ?? 0} searches with matches · {traffic.search_provider ?? 0} provider clicks
              · {traffic.search_save ?? 0} saves · {traffic.search_plan ?? 0} session picks</p>
            <p className="text-xs admin-text-subtle">We count the first of each action in the same tab within
              30 minutes. Actions can overlap or cross reporting periods. A click does not confirm a booking.</p>
            <Link href="/admin/crawls/refresh?view=overdue" className="inline-block py-2 font-semibold underline">
              Check public listings missing recent evidence →
            </Link>
          </section>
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
              Periods include today. Empty searches count the first suggestion that would work, checking cities before weeks.
              Recovery counts a later filtered search with results on the same page. Provider clicks don’t
              confirm bookings. Browsers with tracking disabled may be missing.
            </p>
          </details>
        </section>
      )}
      {activity && (
        <section id="parents" className="glass-panel p-5 text-sm scroll-mt-24" aria-label="Parent activity">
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
          <p className="mb-4 flex items-center gap-2">
            <MessagesSquare size={18} aria-hidden className="shrink-0 text-pine-600" />
            <span>Camp feedback · Last 30 days · <strong>{activity.feedbackParents}</strong> accounts · <strong>{activity.feedbackCamps}</strong> camps</span>
          </p>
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
      {places && <ListingGeography rows={places} />}
      {growth && <GrowthFunnels data={growth} />}
      {preview && <RegistrationPreview data={preview} signups={signups} />}
      {auth.access.isAdmin && <AdSettingsPanel result={ads} />}
      {alerts && <MailStatus alerts={alerts} />}
    </div>
  );
}

function MailStatus({ alerts }: { alerts: Awaited<ReturnType<typeof registrationAlertSummary>> }) {
  const { sending, destination, forwarding, showInbox } = mailSetup();
  return (
    <section id="mail" className="glass-panel p-5 text-sm space-y-3 scroll-mt-24" aria-labelledby="mail-heading">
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
