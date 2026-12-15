import { BackLink } from '@/components/admin/workspace';
import { sourceReviewIds } from '@/lib/admin/source-decisions';
import Link from 'next/link';
import { requireAdminAccess } from '@/lib/admin/access';
import { getSchedule } from '@/lib/admin/schedule-repository';
import { coverageSummary, dailyBatch, refreshPlan, type RefreshRow } from '@/lib/admin/refresh-plan';
import { formatRegistrationDate } from '@/lib/date-format';
import { summerYear } from '@/lib/types';

const stamp = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export default async function CoveragePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const admin = auth.access.isAdmin;
  const [plan, settings, { view }, reviews] = await Promise.all([
    refreshPlan(admin ? undefined : auth.access.communities),
    admin ? getSchedule() : null,
    searchParams,
    sourceReviewIds(admin ? undefined : auth.access.communities),
  ]);
  const checks = new Set(reviews);
  const summary = coverageSummary(plan);
  const batch = settings ? dailyBatch(plan, settings) : [];
  const year = summerYear(new Date());
  const filters: [string, string, RefreshRow[]][] = [
    ['due', 'Due', plan.filter((r) => r.due)],
    [
      'openings',
      'Registration this week',
      plan
        .filter((r) => r.visible && r.urgent)
        .sort((a, b) => (a.openingDate ?? '').localeCompare(b.openingDate ?? '')),
    ],
    ['review', 'In review', plan.filter((r) => r.pending)],
    ['manual', 'Source or name', plan.filter((r) => r.hold && !r.pending)],
    ['failed', 'Failed', plan.filter((r) => r.problem)],
    ['missing', 'Public without dates', plan.filter((r) => r.visible && !r.dates)],
    ['limited', 'Limited checks', plan.filter((r) => r.visible && r.recent && r.limited)],
    ['overdue', 'Public without recent success', plan.filter((r) => r.visible && !r.recent)],
    ['all', 'All active', plan],
  ];
  if (settings) filters.unshift(['batch', 'Daily preview', batch]);
  const [selected, label, rows] = filters.find(([key]) => key === view) ?? filters[0];
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <BackLink href="/admin/crawls">Back to crawl monitor</BackLink>
      <h1 className="font-display text-2xl font-extrabold">Refresh queue</h1>
      <section aria-label="Public listings" className="glass-panel space-y-2 p-4">
        <h2 className="text-lg font-semibold">
          {summary.recent} of {summary.public} public listings crawled successfully in 30 days
        </h2>
        <p>
          {summary.dated} have {year} dates · {summary.never} never completed a crawl · {summary.failed} have
          unresolved failures
        </p>
        <p className="text-sm">
          {summary.limited > 0 && (
            <Link className="underline" href="/admin/crawls/coverage?view=limited">
              {summary.limited} of those checked selected fields or read only part of the page.
            </Link>
          )}{' '}
          A completed crawl does not verify a listing. Review changes before publishing. If a listing is
          misleading, use Visibility to hold it while you check.
        </p>
      </section>
      {settings && (
        <p className="text-sm">
          Daily refresh is {settings.enabled ? 'on' : 'off'}. The preview shows up to {settings.batchSize} eligible
          listings as of now. Selection runs at 21:00 UTC and can change before then.{' '}
          <Link className="underline" href="/admin/crawls#schedule">
            Manage schedule
          </Link>
        </p>
      )}
      <nav aria-label="Refresh filters" className="flex flex-wrap gap-2">
        {filters.map(([key, title, list]) => (
          <Link
            key={key}
            prefetch={false}
            href={'/admin/crawls/coverage?view=' + key}
            aria-current={selected === key ? 'page' : undefined}
            className={selected === key ? 'btn-primary text-sm' : 'btn-secondary text-sm'}
          >
            {title} ({list.length})
          </Link>
        ))}
      </nav>
      <h2 className="font-bold">{label}</h2>
      <p className="text-sm">
        Times are Mountain time. Eligibility is the earliest check, subject to the daily limit. Filters can
        overlap.
      </p>
      {selected === 'openings' && (
        <p className="text-sm">
          Includes the past 36 hours and next seven days. Check the provider’s public opening, session dates and
          availability. A listed date alone does not confirm a place is available.
        </p>
      )}
      {!rows.length && <p>No listings in this group.</p>}
      <ul className="divide-y divide-cream-300">
        {rows.map((r) => (
          <li key={r.id} className="py-4 space-y-1 text-sm wrap-anywhere">
            <h3 className="text-base font-semibold">
              {r.name || 'Unnamed listing'} · {r.area}
            </h3>
            <p>
              {r.visible ? 'Public' : 'Hidden'} · {year} dates {r.dates ? 'listed' : 'pending'} · {r.reason}
              {r.problem && ' · ' + r.problem}
            </p>
            {r.urgent && r.openingDate && (
              <p className="font-semibold">
                Listed opening · {formatRegistrationDate(r.openingDate, r.openingTime ?? null)}
                {!r.openingTime && ' · Time unconfirmed'}
              </p>
            )}
            {r.problem && r.streak >= 2 && (
              <p>{r.streak === 4 ? '4+' : r.streak} consecutive checks with this issue on the same page</p>
            )}
            <p>
              Last attempt {r.tried ? stamp.format(r.tried) : 'never'} · Last success{' '}
              {r.completed ? stamp.format(r.completed) : 'never'}
              {r.limited && ' · ' + r.limited}
            </p>
            <p className="font-semibold">
              {r.hold
                ? 'Automatic checks paused'
                : r.due
                  ? 'Eligible now'
                  : r.next && 'Eligible ' + stamp.format(r.next)}
              {!r.hold && ' · Check every ' + r.interval + (r.interval === 1 ? ' day' : ' days')}
            </p>
            <div className="flex gap-x-5 flex-wrap">
              {r.pending && (
                <Link
                  prefetch={false}
                  className="underline py-3"
                  href={'/admin/review?campId=' + encodeURIComponent(r.id)}
                >
                  Review evidence
                </Link>
              )}
              <Link prefetch={false} className="underline py-3" href={'/admin/camps/' + encodeURIComponent(r.id)}>
                Edit listing
              </Link>
              {(r.draft || r.visible) && (
                <Link
                  prefetch={false}
                  className="underline py-3"
                  href={
                    '/admin/directory?' +
                    new URLSearchParams({ tab: r.draft ? 'drafts' : 'season', community: r.area, q: r.name })
                  }
                >
                  Visibility
                </Link>
              )}
              {checks.has(r.id) ? (
                <Link prefetch={false} className="underline py-3" href={'/admin/crawl-failures?campId=' + encodeURIComponent(r.id)}>
                  Check this listing
                </Link>
              ) : r.problem && (
                <Link prefetch={false} className="underline py-3" href={'/admin/crawl-failures?show=diagnostics&campId=' + encodeURIComponent(r.id)}>
                  View diagnostics
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
