import Link from 'next/link';
import type { ReactNode } from 'react';
import { Meter } from './operation-summary';
import { kindTitles, type ageSummary } from '@/lib/admin/work-queue';
import { share, tokensPerSuccess, type OutcomeMetrics } from '@/lib/admin/outcome-metrics';
import type { getDashboardMetrics } from '@/lib/admin/metrics-repository';

const date = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const number = (n: number) => n.toLocaleString('en-US');
const pct = (n: number | null) => (n === null ? '—' : n + '%');
const days = (n: number | null) => (n === null ? '—' : n < 1 ? 'Under 1 day' : Math.round(n) + (Math.round(n) === 1 ? ' day' : ' days'));

// Records that begin after the window start cover only part of the period.
function partial(since: Date | null, period: number, label: string) {
  if (!since || since.getTime() <= Date.now() - (period - 1) * 86400000) return null;
  return label + ' ' + date.format(since) + '.';
}

function Metric({
  title,
  value,
  unit,
  children,
  testId,
}: {
  title: string;
  value: string;
  unit: string;
  children: ReactNode;
  testId: string;
}) {
  return (
    <section aria-label={title} data-testid={testId} className="min-w-0 space-y-2 py-3 text-sm">
      <h3 className="font-semibold">{title}</h3>
      <p>
        <strong className="font-display text-2xl tabular-nums">{value}</strong> <span>{unit}</span>
      </p>
      {children}
    </section>
  );
}

export function OperationOutcomes({
  metrics,
  age,
  quality,
}: {
  metrics: OutcomeMetrics;
  age: ReturnType<typeof ageSummary>;
  quality: Awaited<ReturnType<typeof getDashboardMetrics>> | null;
}) {
  const { recovery: r, providers: p, cost, corrections: c } = metrics;
  const perSuccess = cost ? tokensPerSuccess(cost) : null;
  const unreported = cost ? cost.calls - cost.reported : 0;
  const approved = c.accepted + c.corrected;
  return (
    <section id="outcomes" aria-labelledby="outcomes-heading" className="glass-panel min-w-0 scroll-mt-24 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="outcomes-heading" className="font-display text-lg font-bold">
          Outcomes
        </h2>
        <span className="text-xs admin-text-subtle">Last {metrics.days} days · Open work as of now</span>
      </div>
      <div className="grid gap-x-8 divide-y divide-current/10 md:grid-cols-2 md:divide-y-0">
        <Metric
          testId="metric-recovery"
          title="Crawl failures recovered without staff"
          value={pct(share(r.auto, r.failing))}
          unit={r.failing ? 'of ' + number(r.failing) + ' failing listings' : 'No failures'}
        >
          {r.failing ? (
            <>
              <span aria-hidden className="flex h-2 overflow-hidden rounded-full bg-current/10">
                <span className="ops-pine" style={{ flex: r.auto }} />
                <span className="ops-gold" style={{ flex: r.staff }} />
                <span className="ops-rust" style={{ flex: r.open }} />
              </span>
              <p>
                {number(r.auto)} recovered automatically · {number(r.staff)} staff stepped in ·{' '}
                {number(r.open)} still failing with no action
              </p>
            </>
          ) : (
            <p>No crawl failures recorded in this period.</p>
          )}
          <p className="text-xs admin-text-subtle">
            Each listing counts once, from its first failure. Staff stepped in when a source check decision, a
            manual crawl or a website or name edit came before the next success.{' '}
            {partial(r.since, metrics.days, 'Crawl records begin')}
          </p>
          <Link className="text-sm font-semibold text-pine-700 underline" href="/admin/crawls/diagnostics">
            Crawler diagnostics
          </Link>
        </Metric>

        <Metric
          testId="metric-repeat"
          title="Repeat provider failures"
          value={number(p.repeated)}
          unit={p.providers ? 'of ' + number(p.providers) + ' providers with a failure' : 'providers'}
        >
          {p.providers ? (
            <>
              <Meter value={p.repeated} total={p.providers} tone="rust" />
              <p>
                Failed in two or more crawl runs · {number(p.stillFailing)} still failing on the latest check
              </p>
              {p.top.length > 0 && (
                <ul className="space-y-1">
                  {p.top.map((row) => (
                    <li key={row.key}>
                      <Link
                        className="underline"
                        prefetch={false}
                        href={
                          row.provider
                            ? '/admin/providers/' + encodeURIComponent(row.provider)
                            : '/admin/crawls/diagnostics'
                        }
                      >
                        {row.name}
                      </Link>{' '}
                      · {row.failed} of {row.checks} runs failed · {row.listings}{' '}
                      {row.listings === 1 ? 'listing' : 'listings'} · {row.reason}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p>No provider failures recorded in this period.</p>
          )}
          <p className="text-xs admin-text-subtle">
            Grouped by provider, or by website when a listing has no provider. Retries in one run count once.
          </p>
        </Metric>

        <Metric
          testId="metric-coverage"
          title="Correction reports closed"
          value={pct(share(metrics.coverage.closed, metrics.coverage.reports))}
          unit={metrics.coverage.reports ? 'of ' + number(metrics.coverage.reports) + ' reports opened' : 'No new reports'}
        >
          <p>{metrics.coverage.closed} reviewed or dismissed. Of {metrics.coverage.reviewed} distinct camps
            with reviewed reports, {metrics.coverage.dated} are public with upcoming or current summer dates.</p>
          <p className="text-xs admin-text-subtle">Coverage reflects today’s listings. Other edits may have changed them since review.</p>
          <Link href="/admin/changes?tab=corrections" prefetch={false} className="inline-block py-2 font-semibold underline">Investigate open corrections →</Link>
        </Metric>

        <Metric
          testId="metric-age"
          title="Unresolved work age"
          value={days(age.median)}
          unit={age.dated ? 'median for ' + number(age.dated) + ' open items' : 'median'}
        >
          {age.dated ? (
            <>
              <Meter value={age.over7} total={age.dated} tone="gold" />
              <p>
                {number(age.over7)} older than 7 days · {number(age.over30)} older than 30 days · Oldest{' '}
                {days(age.oldest)}
              </p>
              <ul className="space-y-0.5">
                {age.kinds.map((kind) => (
                  <li key={kind.kind}>
                    {kindTitles[kind.kind]} · {number(kind.count)} · oldest {days(kind.oldest)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{age.open ? 'No open item has a recorded start.' : 'Nothing is waiting for staff.'}</p>
          )}
          {age.undated > 0 && (
            <p className="text-xs admin-text-subtle">
              {number(age.undated)} listing {age.undated === 1 ? 'check has' : 'checks have'} no recorded start
              and {age.undated === 1 ? 'is' : 'are'} left out.
            </p>
          )}
          <p className="text-xs admin-text-subtle">Counts everything under Needs you. A snapshot, not a trend.</p>
        </Metric>

        <Metric
          testId="metric-corrections"
          title="Reviewer corrections to suggestions"
          value={pct(share(c.corrected, c.decided))}
          unit={c.decided ? 'of ' + number(c.decided) + ' field decisions' : 'No decisions'}
        >
          {c.decided ? (
            <>
              <span aria-hidden className="flex h-2 overflow-hidden rounded-full bg-current/10">
                <span className="ops-pine" style={{ flex: c.accepted }} />
                <span className="ops-gold" style={{ flex: c.corrected }} />
                <span className="ops-slate" style={{ flex: c.rejected }} />
              </span>
              <p>
                {number(c.corrected)} corrected · {number(c.accepted)} accepted as suggested ·{' '}
                {number(c.rejected)} kept the current value
              </p>
              {approved > 0 && <p>{pct(share(c.corrected, approved))} of approved fields needed a correction.</p>}
            </>
          ) : (
            <p>No reviewed fields recorded in this period.</p>
          )}
          <p className="text-xs admin-text-subtle">
            Each field counts once per proposal. Includes batch approvals.{' '}
            {partial(c.since, metrics.days, 'Corrections are recorded separately from')}
          </p>
        </Metric>

        {cost && (
          <Metric
            testId="metric-cost"
            title="Cost per successful extraction"
            value={perSuccess === null ? '—' : number(perSuccess)}
            unit="output tokens"
          >
            {cost.attempts ? (
              <p>
                {number(cost.tokens)} measured output tokens across {number(cost.attempts)} metered attempts ·{' '}
                {number(cost.modelSuccesses)} succeeded
                {cost.successes > cost.modelSuccesses &&
                  ' · ' + number(cost.successes - cost.modelSuccesses) + ' other successful reads used no model'}
              </p>
            ) : (
              <p>No metered model calls recorded in this period.</p>
            )}
            {unreported > 0 && (
              <p>
                {number(unreported)} of {number(cost.calls)} calls reported no usage. This figure is a minimum.
              </p>
            )}
            <p className="text-xs admin-text-subtle">
              Pricing is not configured, so cost is shown in tokens. Failed attempts count toward the cost. Input
              tokens are not metered. {partial(cost.since, metrics.days, 'Token records begin')}
            </p>
            <Link className="text-sm font-semibold text-pine-700 underline" href="/admin/crawls#schedule">
              AI response limits
            </Link>
          </Metric>
        )}
      </div>
      {quality && (
        <details className="mt-3 border-t border-current/10 pt-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
            Review and extraction quality · Last 30 days
          </summary>
          <p className="my-3">
            Fields approved {quality.approvalRate === null ? '—' : Math.round(quality.approvalRate * 100) + '%'} ·
            Average extraction confidence{' '}
            {quality.avgConfidence === null ? '—' : Math.round(quality.avgConfidence * 100) + '%'}
          </p>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <h3 className="font-bold">Field rejection rates</h3>
              {quality.fieldRejectionRates.map((row) => (
                <p key={row.field}>
                  {row.field} · {Math.round(row.rejectionRate * 100)}% of {row.total}
                  <Meter value={row.rejectionRate} total={1} tone="gold" />
                </p>
              ))}
              {!quality.fieldRejectionRates.length && <p>No reviews recorded.</p>}
            </div>
            <div>
              <h3 className="font-bold">Crawl failures by website</h3>
              <p className="mb-2 text-xs">Includes pages that loaded but could not be read or matched to one camp.</p>
              {quality.siteFailureRates.map((row) => (
                <p key={row.host}>
                  {row.host} · {Math.round(row.failureRate * 100)}% of {row.total}
                  <Meter value={row.failureRate} total={1} tone="rust" />
                </p>
              ))}
              {!quality.siteFailureRates.length && <p>No website checks recorded.</p>}
            </div>
          </div>
        </details>
      )}
    </section>
  );
}
