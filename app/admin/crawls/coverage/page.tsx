import { monitoredPage } from '@/lib/ingestion/program-moves';
import { BackLink } from '@/components/admin/workspace';
import { sourceReviewIds } from '@/lib/admin/source-decisions';
import Link from 'next/link';
import { requireAdminAccess } from '@/lib/admin/access';
import { getSchedule } from '@/lib/admin/schedule-repository';
import {
  coverageSummary,
  dailyBatch,
  dateBatch,
  refreshPlan,
  type RefreshRow,
} from '@/lib/admin/refresh-plan';
import { formatRegistrationDate } from '@/lib/date-format';
import { replacementUrl } from '@/lib/ingestion/date-recovery';
import { DateControls } from './date-controls';
import { bookingPage, dateLeads, dateReadGuidance, sessionHints } from '@/lib/ingestion/date-links';
import { denverDate, summerYear } from '@/lib/types';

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
  const missing = plan.filter((r) => r.visible && !r.dates);
  const unreadable = missing.filter((r) => r.watch.proof[0]?.error);
  const moves = missing.filter((r) => r.watch.proof[0]?.movedHost);
  const unresolved = unreadable.filter((r) => !r.watch.reviewed && !monitoredPage(r.watch.proof));
  const replacements = unreadable.filter((r) =>
    r.watch.proof.some((p) => p.replacement && p.ref && !p.error),
  );
  const partial = missing.filter(
    (r) => !r.watch.proof[0]?.error && r.watch.proof.slice(1).some((p) => p.error),
  );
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
    ['missing', 'Public without dates', missing],
    ['observing', 'Watching during review', missing.filter(r=>r.watch.observeOnly)],
    [
      'leads',
      'Date leads',
      plan.filter((r) => !r.dates && r.visible && dateLeads(r.watch.proof, year).length),
    ],
    [
      'reminders',
      'Rechecks',
      plan
        .filter((r) => r.watch.revisit)
        .sort((a, b) => a.watch.revisit!.getTime() - b.watch.revisit!.getTime()),
    ],
    ['added', 'Auto-added dates', plan.filter((r) => r.watch.outcome === 'publish')],
    ['limited', 'Limited checks', plan.filter((r) => r.visible && r.recent && r.limited)],
    ['overdue', 'Public without recent success', plan.filter((r) => r.visible && !r.recent)],
    ['all', 'All active', plan],
  ];
  if (settings)
    filters.unshift(
      ['batch', 'Listing checks', batch],
      ['discovery', 'Date checks', dateBatch(plan, settings.batchSize)],
    );
  if (moves.length || view === 'moves') filters.push(['moves','Moved sites',moves]);
  if (view === 'automatic') filters.push(['automatic','Due without AI',plan.filter(r=>r.due&&r.dateOnly)]);
  if (view === 'replacements') filters.push(['replacements', 'Possible replacements', replacements]);
  if (view === 'links') filters.push(['links', 'Unreadable linked pages', partial]);
  if (view === 'unreadable') filters.push(['unreadable', 'Unreadable date sources', unreadable]);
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
          Only matching dates from a provider and an approved booking page can be added automatically. Staff
          verification is separate.
        </p>
      </section>
      {settings && (
        <p className="text-sm">
          Daily refresh is {settings.enabled ? 'on' : 'off'}. At 21:00 UTC the runner selects up to{' '}
          {settings.batchSize} listing checks and {settings.batchSize} searches for missing dates. Temporary errors get a second
          pass at 02:17 UTC.{' '}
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
      {selected === 'missing' && unreadable.length > 0 && (
        <Link className="inline-block underline py-2" href="/admin/crawls/coverage?view=unreadable">
          Review {unreadable.length} unreadable date {unreadable.length === 1 ? 'source' : 'sources'}
        </Link>
      )}
      {replacements.length > 0 && selected !== 'replacements' && (
        <Link className="block w-fit underline py-2" href="/admin/crawls/coverage?view=replacements">
          Review possible replacements ({replacements.length})
        </Link>
      )}
      {['missing', 'unreadable'].includes(selected) && partial.length > 0 && (
        <Link className="block w-fit underline py-2" href="/admin/crawls/coverage?view=links">
          {partial.length} {partial.length === 1 ? 'listing has' : 'listings have'} unreadable linked pages
        </Link>
      )}
      {selected === 'links' && (
        <p>The provider page opened. Check the failed links below for session dates.</p>
      )}
      {selected === 'reminders' && (
        <p>
          These are one-time schedule checks. The time shown is the earliest check. Registration may open
          separately.
        </p>
      )}
      {selected === 'unreadable' && (
        <p>
          {unresolved.length} awaiting a page check · {unreadable.filter(r=>r.watch.reviewed && !monitoredPage(r.watch.proof)).length} checked
          separately · {unreadable.filter(r=>monitoredPage(r.watch.proof)).length} monitored at a new address
        </p>
      )}
      {selected === 'openings' && (
        <p className="text-sm">
          Includes the past 36 hours and next seven days. Check the provider’s public opening, session dates
          and availability. A listed date alone does not confirm a place is available.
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
                ? 'Full crawl paused'
                : r.due
                  ? 'Full crawl due'
                  : r.next && 'Full crawl eligible ' + stamp.format(r.next)}
              {r.cutoffRetry
                ? ` · Next limit ${r.cutoffRetry.from.toLocaleString('en-US')} → ${r.cutoffRetry.to.toLocaleString('en-US')} tokens`
                : !r.hold && ' · Check every ' + r.interval + (r.interval === 1 ? ' day' : ' days')}
            </p>
            {r.visible && (!r.dates || r.watch.outcome === 'publish') && (
              <DateDetails row={r} admin={admin} year={year} expanded={selected==='moves'} />
            )}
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
              <Link
                prefetch={false}
                className="underline py-3"
                href={'/admin/camps/' + encodeURIComponent(r.id)}
              >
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
                <Link
                  prefetch={false}
                  className="underline py-3"
                  href={'/admin/crawl-failures?campId=' + encodeURIComponent(r.id)}
                >
                  Check this listing
                </Link>
              ) : (
                r.problem && (
                  <Link
                    prefetch={false}
                    className="underline py-3"
                    href={'/admin/crawl-failures?show=diagnostics&campId=' + encodeURIComponent(r.id)}
                  >
                    View diagnostics
                  </Link>
                )
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DateDetails({ row, admin, year, expanded }: { row: RefreshRow; admin: boolean; year: number; expanded: boolean }) {
  const w = row.watch;
  const published = w.outcome === 'publish';
  const monitor = monitoredPage(w.proof);
  const ageDifference = monitor?.providerAges && w.listedAges && monitor.providerAges !== w.listedAges;
  const leads = dateLeads(w.proof, year);
  const failedLinks = w.proof.slice(1).filter((p) => p.error).length;
  const state = published
    ? 'Automatically added'
    : w.observeOnly
      ? (w.observeDue ? 'Page check due · Review only' : 'Watching during review' + (w.next ? ' · ' + stamp.format(w.next) : ''))
    : w.hold
      ? 'Paused · ' + w.hold
      : w.due
        ? w.retry
          ? 'Retry due'
          : 'Due now'
        : w.next
          ? (w.revisit ? 'Schedule recheck · ' : w.retry ? 'Retry eligible · ' : 'Next eligible · ') +
            stamp.format(w.next)
          : 'Pending';
  return (
    <details open={expanded || undefined} className="rounded-xl border border-current/20 px-3 my-2">
      <summary className="cursor-pointer py-3 font-semibold">
        {monitor ? 'Source moved · ' : w.proof[0]?.error ? 'Source unreadable · ' : 'Dates · '}
        {ageDifference && 'Check ages · '}
        {w.reviewed && 'Checked separately · '}
        {state}
        {failedLinks > 0 && ' · ' + failedLinks + (failedLinks === 1 ? ' link failed' : ' links failed')}
        {w.revisit && w.hold && ' · Recheck requested ' + stamp.format(w.revisit)}
        {!published && leads.length > 0 && ' · ' + leads.length + (leads.length === 1 ? ' lead' : ' leads')}
      </summary>
      <div className="pb-3 space-y-3">
        {monitor ? (
          <div className="rounded-lg border border-current/20 p-3 space-y-2">
            <a
              href={monitor.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold wrap-anywhere"
            >
              Check {new URL(monitor.url).hostname} ↗
            </a>
            {ageDifference && (
              <p className="font-semibold">
                Ages on CampFit {w.listedAges} · Provider {monitor.providerAges}
              </p>
            )}
            {monitor.scheduleYear && monitor.scheduleYear < year && (
              <p>
                The provider still lists a {monitor.scheduleYear} schedule. Confirm {year} details separately.
              </p>
            )}
            <p>
              {row.pending
                ? 'Review the pending changes before editing the listing.'
                : 'Confirm the venue before editing the listing.'}{' '}
              The public link is unchanged.
            </p>
          </div>
        ) : (
          (w.observeOnly || w.proof[0]?.reviewOnly) && (
            <p>
              {w.observeOnly
                ? 'Checking the saved provider page for leads. Resolve the proposal before publishing dates.'
                : 'This check ran during a review. A fresh check is needed before publishing dates.'}
            </p>
          )
        )}
        {w.reviewed && (
          <p>
            {w.reviewedByAI ? 'AI' : 'Staff'} page check · {stamp.format(w.reviewed)} · No session dates
            found. Automatic checks continue.
          </p>
        )}
        {w.checked && (
          <p>
            {w.proof[0]?.error ? 'Last attempt' : 'Last date check'} · {stamp.format(w.checked)}
            {w.outcome === 'undo' && ' · Additions undone'}
          </p>
        )}
        {w.proof.length > 0 && (
          <ul className="space-y-2">
            {w.proof.map((p, i) => (
              <li key={p.url}>
                <a href={p.final ?? p.url} className="underline" target="_blank" rel="noopener noreferrer">
                  {p.monitor
                    ? 'Monitored program'
                    : i === 0
                      ? 'Provider'
                      : p.replacement
                        ? 'Possible replacement'
                        : bookingPage(p.url)
                          ? 'Booking page'
                          : 'Linked page'}{' '}
                  ↗ · {new URL(p.final ?? p.url).hostname}
                  {new URL(p.final ?? p.url).pathname}
                </a>
                <p>
                  {p.rendered && 'Browser check · Review only · '}
                  {i === 0 && monitor
                    ? 'Saved address redirects to the monitored site.'
                    : p.error
                      ? dateReadGuidance(p.error)
                      : p.dates?.length
                        ? p.dates.join(' · ')
                        : sessionHints(p, year).length
                          ? 'Possible session · ' + sessionHints(p, year).join(' · ')
                          : p.hints?.length
                            ? 'Other dates on page · ' + p.hints.join(' · ')
                            : p.season
                              ? year + ' mentioned · Check program dates'
                              : 'No ' + year + ' dates found'}
                </p>
                {p.announcementYear === year && (
                  <p className="font-semibold">
                    The provider says some {year} details are still coming. Check which program the notice
                    covers.
                  </p>
                )}
                {p.movedHost && !monitor && (
                  <p>Redirect to {p.movedHost}. Confirm the provider owns this domain.</p>
                )}
                {p.replacement && !p.error && <p>Check the program and venue before updating the listing.</p>}
                {p.warnings?.length ? (
                  <p className="font-semibold">{p.warnings.join(' · ')}. Check the booking calendar.</p>
                ) : (
                  p.conflict && <p>Check the program, location and dates manually.</p>
                )}
              </li>
            ))}
          </ul>
        )}
        {!published && leads.length > 0 && (
          <p>Check the exact program and venue before adding sessions in Edit listing.</p>
        )}
        <DateControls
          choices={
            admin && !row.pending && !w.hold && !w.proof[0]?.reviewOnly && !w.booking && !w.revisit && w.proof[0]?.error
              ? w.proof.slice(1).flatMap((p) => {
                  const url = replacementUrl(w.proof[0].url, w.providerSite, p);
                  return url &&
                    p.at &&
                    Date.parse(p.at) <= Date.now() &&
                    Date.now() - Date.parse(p.at) < 7 * 86400000
                    ? [url]
                    : [];
                })
              : []
          }
          key={w.token}
          id={row.id}
          token={w.token}
          admin={admin}
          published={published}
          review={
            w.outcome === 'check' && w.proof[0]?.error && !w.proof[0].reviewOnly && !w.hold ? (w.reviewed ? 'checked' : 'open') : null
          }
          revisit={w.revisit ? denverDate(w.revisit) : null}
          booking={w.booking}
          options={w.observeOnly || w.proof[0]?.reviewOnly ? [] : w.proof
            .slice(1)
            .filter((p) => !p.replacement && p.ref && bookingPage(p.url))
            .map((p) => p.url)}
        />
      </div>
    </details>
  );
}
