import {
  adaptiveNotes,
  refreshAction,
  refreshKind,
  refreshEvidenceAnchor,
  refreshTarget,
} from '@/lib/admin/refresh-action';
import { areaName } from '@/lib/communities';
import { QueueStatus } from '@/components/admin/queue-status';
import {
  ChevronDown,
  SlidersHorizontal,
  ArrowRight,
  ClipboardList,
  CalendarClock,
  ListChecks,
  Hourglass,
  CircleCheck,
  Coins,
} from 'lucide-react';
import { monitoredPage } from '@/lib/ingestion/program-moves';
import { BackLink } from '@/components/admin/workspace';
import { sourceReviewIds } from '@/lib/admin/source-decisions';
import Link from 'next/link';
import { requireAdminAccess } from '@/lib/admin/access';
import { getSchedule } from '@/lib/admin/schedule-repository';
import {
  coverageSummary,
  dailySelection,
  dateBatch,
  refreshPlan,
  type RefreshRow,
} from '@/lib/admin/refresh-plan';
import { formatRegistrationDate } from '@/lib/date-format';
import { formatCost } from '@/lib/admin/model-prices';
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

export default async function RefreshQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; campId?: string | string[] }>;
}) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const admin = auth.access.isAdmin;
  const [plan, schedule, { view, campId }, reviews] = await Promise.all([
    refreshPlan(admin ? undefined : auth.access.communities),
    getSchedule(),
    searchParams,
    sourceReviewIds(admin ? undefined : auth.access.communities),
  ]);
  // Moderators learn only whether the daily refresh is on, never its settings.
  const settings = admin ? schedule : null;
  const scheduled = schedule.enabled;
  const checks = new Set(reviews);
  const summary = coverageSummary(plan);
  const selection = settings ? dailySelection(plan, settings) : null;
  const batch = selection?.selected ?? [];
  const incomplete = plan.filter(r => r.visible && r.health.evidence.state !== 'current');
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
  const actions = new Map(plan.map((r) => [r.id, refreshAction(r, checks.has(r.id), year)]));
  const groups = [
    ['check', 'Check now', ListChecks],
    ['review', 'In review', ClipboardList],
    ['routine', 'Routine', CalendarClock],
  ] as const;
  const primary = groups.map(([key, title, Icon]) => ({
    key,
    title,
    Icon,
    items: plan.filter((row) => actions.get(row.id)?.group === key),
  }));
  // Check now, less the listings whose next step is a source check. Source
  // checks have their own queue, so Work counts the two kinds separately.
  const checkNow = primary[0].items;
  const sourceChecks = checkNow.filter((row) => actions.get(row.id)?.action === 'source');
  const filters: [string, string, RefreshRow[]][] = [
    ['evidence', 'Needs a current full read', incomplete],
    ['investigate', 'Inspect or recover', plan.filter(r => ['inspect', 'recover'].includes(r.health.action))],
    ['problems', 'Refresh problems', checkNow.filter((row) => actions.get(row.id)?.action !== 'source')],
    ['due', 'Due', plan.filter((r) => r.due)],
    ['public-due', 'Public camps due', plan.filter((r) => r.visible && r.due)],
    [
      'openings',
      'Registration this week',
      plan
        .filter((r) => r.visible && r.urgent)
        .sort((a, b) => (a.openingDate ?? '').localeCompare(b.openingDate ?? '')),
    ],
    ['manual', 'Source or name', plan.filter((r) => r.hold && !r.pending)],
    ['failed', 'Failed', plan.filter((r) => r.problem)],
    ['missing', 'Public without dates', missing],
    ['observing', 'Watching during review', missing.filter((r) => r.watch.observeOnly)],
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
    ['limited', 'Limited checks', plan.filter((r) => r.visible && r.health.evidence.state === 'limited')],
    ['overdue', 'Public without recent success', plan.filter((r) => r.visible && !r.recent)],
    ['all', 'All active', plan],
  ];
  if (settings)
    filters.unshift(
      ['batch', 'Daily crawl batch', batch],
      ['discovery', 'Daily date checks', dateBatch(plan, settings.batchSize)],
    );
  if (view === 'public-failures')
    filters.push([
      'public-failures',
      'Public listings with failures',
      plan.filter((r) => r.visible && r.problem),
    ]);
  if (moves.length || view === 'moves') filters.push(['moves', 'Moved sites', moves]);
  filters.push(['automatic', 'Due without AI', plan.filter((r) => r.due && r.dateOnly)]);
  if (replacements.length || view === 'replacements')
    filters.push(['replacements', 'Possible replacements', replacements]);
  if (partial.length || view === 'links') filters.push(['links', 'Unreadable linked pages', partial]);
  if (unreadable.length || view === 'unreadable')
    filters.push(['unreadable', 'Unreadable date sources', unreadable]);
  const finding = filters.find(([key]) => key === view);
  const group =
    primary.find((item) => item.key === view) ?? primary.find((item) => item.items.length) ?? primary[0];
  // A direct link opens one listing's evidence. An unknown, stale or
  // out-of-scope id shows nothing rather than an unrelated listing.
  const scoped = campId !== undefined;
  const only = typeof campId === 'string' ? plan.find((r) => r.id === campId) : undefined;
  const [selected, label, rows] = scoped
    ? (['listing', 'Selected listing', only ? [only] : []] as const)
    : (finding ?? [group.key, group.title, group.items]);
  const href = (key: string) => '/admin/crawls/refresh?view=' + key;
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <BackLink href="/admin/crawls">Back to crawl monitor</BackLink>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-extrabold">Refresh queue</h1>
        {settings && (
          <Link
            className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-pine-700 underline"
            href="/admin/crawls#schedule"
          >
            Daily refresh {settings.enabled ? 'on' : 'off'} · Manage schedule
          </Link>
        )}
      </div>
      <section aria-label="Source health" className="rounded-xl border border-current/15 p-4 text-sm space-y-2">
        <h2 className="font-bold">Source health</h2>
        <p>{summary.full} of {summary.public} public listings have a full read of the current source in the last 30 days.{' '}
          <Link className="underline" href={href('evidence')}>Review missing or incomplete reads ({incomplete.length})</Link>
        </p>
        <p>Reading a page does not confirm availability. A changed link or program resets the evidence.{' '}
          <Link className="underline" href={href('investigate')}>Inspect held or failed reads</Link>
        </p>
        {settings?.plannedCents != null && selection && <p>
          <Link className="underline" href={href('batch')}>Planned batch</Link> · {formatCost(selection.reserved / 1e6)} estimated
          {' '}of ${(settings.plannedCents / 100).toFixed(2)} · {selection.overBudget} skipped for cost or missing prices
        </p>}
        <div className="flex flex-wrap gap-x-4 font-semibold">
          <Link className="inline-flex min-h-11 items-center underline" href={href('limited')}>Review limited checks ({summary.limited})</Link>
          <Link className="inline-flex min-h-11 items-center underline" href={href('missing')}>Find missing {year} dates ({summary.public - summary.dated})</Link>
          <Link className="inline-flex min-h-11 items-center underline" href={href('public-failures')}>Inspect public failures ({summary.failed})</Link>
        </div>
      </section>
      <nav aria-label="Refresh filters" className="space-y-2">
        <p className="text-xs font-semibold admin-text-subtle">All active listings · {plan.length}</p>
        <div className="grid grid-cols-3 gap-1.5 sm:gap-3">
          {primary.map(({ key, title, items, Icon }) => (
            <Link
              key={key}
              prefetch={false}
              href={href(key)}
              aria-current={selected === key ? 'page' : undefined}
              className={
                'flex min-w-0 flex-col gap-1 px-2 py-3 sm:px-4 rounded-2xl hover:underline ' +
                (selected === key
                  ? 'filter-chip-active'
                  : 'admin-surface-raised bg-cream-100 border border-current/15')
              }
            >
              <span className="flex items-center gap-1.5 sm:gap-2">
                <Icon aria-hidden size={17} className="shrink-0" />
                <strong className="font-display text-lg tabular-nums sm:text-xl">{items.length}</strong>
              </span>
              <span className="font-semibold text-xs sm:text-sm">{title}</span>
            </Link>
          ))}
        </div>
        <details key={selected} className="group">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
            <SlidersHorizontal size={16} aria-hidden />
            Filter by finding
            <ChevronDown size={16} aria-hidden className="group-open:rotate-180" />
          </summary>
          <div className="glass-panel grid gap-1 p-2 sm:grid-cols-2 lg:grid-cols-3">
            {filters.map(([key, title, list]) => (
              <Link
                key={key}
                prefetch={false}
                href={href(key)}
                aria-current={selected === key ? 'page' : undefined}
                className={
                  'flex items-center justify-between gap-2 rounded-lg px-3 min-h-11 text-sm hover:underline ' +
                  (selected === key ? 'filter-chip-active font-bold' : '')
                }
              >
                {title} <span className="tabular-nums">({list.length})</span>
              </Link>
            ))}
            {settings && (
              <p className="col-span-full px-2 text-xs admin-text-subtle">
                Daily limit at 21:00 UTC · {settings.batchSize} crawls and {settings.batchSize} date
                searches. Temporary date failures can retry at 02:17 UTC.
              </p>
            )}
            <p className="col-span-full p-2 text-xs admin-text-subtle">
              Findings can overlap. Each active listing appears in one group above.
            </p>
          </div>
        </details>
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="font-display text-lg font-bold">{label}</h2>
          <span className="text-sm tabular-nums admin-text-subtle">{rows.length}</span>
        </div>
        {selected === 'review' && (
          <Link href="/admin/changes?focus=older" className="underline text-sm py-3">
            Proposals over 30 days old
          </Link>
        )}
        {(finding || scoped) && (
          <Link href="/admin/crawls/refresh" className="underline text-sm py-3">
            {scoped ? 'Show all listings' : 'Clear filter'}
          </Link>
        )}
      </div>
      {selected === 'problems' && (
        <p className="text-sm admin-text-subtle">
          The crawler needs a person before it can keep these camps current.{' '}
          <Link className="underline" href="/admin/source-checks">
            Source checks
          </Link>{' '}
          have their own queue · {sourceChecks.length} open
        </p>
      )}
      {selected === 'routine' && (
        <p className="text-sm admin-text-subtle">
          No decision needed now. Check times are the earliest eligible Mountain time, subject to daily
          limits.
        </p>
      )}
      {selected === 'limited' && (
        <p className="text-sm admin-text-subtle">
          These reads covered selected fields, a partial page or lack a complete source log. Check the evidence before verifying a listing.
        </p>
      )}
      {selected === 'missing' && unreadable.length > 0 && (
        <Link className="inline-block underline py-2" href="/admin/crawls/refresh?view=unreadable">
          Review {unreadable.length} unreadable date {unreadable.length === 1 ? 'source' : 'sources'}
        </Link>
      )}
      {replacements.length > 0 && ['unreadable', 'missing'].includes(selected) && (
        <Link className="block w-fit underline py-2" href="/admin/crawls/refresh?view=replacements">
          Review possible replacements ({replacements.length})
        </Link>
      )}
      {['missing', 'unreadable'].includes(selected) && partial.length > 0 && (
        <Link className="block w-fit underline py-2" href="/admin/crawls/refresh?view=links">
          {partial.length} {partial.length === 1 ? 'listing has' : 'listings have'} unreadable linked pages
        </Link>
      )}
      {selected === 'batch' && (
        <p className="text-sm">
          Read in this order. A registration opening goes first. After that, a listing ranks higher the
          longer it has waited for its own interval, the more often a read of its page works, and the less
          a read costs. Nothing is skipped: a listing that waits keeps moving up.
        </p>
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
          {unresolved.length} awaiting a page check ·{' '}
          {unreadable.filter((r) => r.watch.reviewed && !monitoredPage(r.watch.proof)).length} checked
          separately · {unreadable.filter((r) => monitoredPage(r.watch.proof)).length} monitored at a new
          address
        </p>
      )}
      {selected === 'openings' && (
        <p className="text-sm">
          Includes the past 36 hours and next seven days. Check the provider’s public opening, session dates
          and availability. A listed date alone does not confirm a place is available.
        </p>
      )}
      {!rows.length && (
        <p>
          {scoped
            ? 'This listing is not in your refresh queue. It may have been resolved or removed.'
            : 'No listings in this group.'}
        </p>
      )}
      <ul className="glass-panel divide-y divide-current/10 empty:hidden">
        {rows.map((r) => {
          const decision = actions.get(r.id)!;
          const id = encodeURIComponent(r.id);
          const edit = '/admin/camps/' + id;
          const diagnostic = '/admin/crawls/diagnostics?campId=' + id;
          const source = '/admin/source-checks?campId=' + id;
          // Opening a proposal starts a review session. Keep this link out of prefetch.
          const direct = refreshTarget(r, decision);
          const target = direct && ([direct.label, direct.href] as const);
          const hasWatch = r.visible && (!r.dates || r.watch.outcome === 'publish');
          const notes = adaptiveNotes(r);
          return (
            <li
              key={r.id}
              id={refreshEvidenceAnchor(r.id)}
              className="scroll-mt-4 space-y-1 px-4 py-3 sm:p-4 text-sm wrap-anywhere"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <div className="flex-1 min-w-[min(100%,14rem)] space-y-1">
                  <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
                    <h3 className="text-base font-semibold">{r.name || 'Unnamed listing'}</h3>
                    <span className="text-xs admin-text-subtle">
                      {areaName(r.area)} · {r.visible ? 'Public' : 'Hidden'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <QueueStatus
                      state={
                        decision.group === 'review'
                          ? 'review'
                          : decision.group === 'check'
                            ? 'attention'
                            : 'dates'
                      }
                    >
                      {decision.reason}
                    </QueueStatus>
                    <span className="text-xs admin-text-subtle">
                      {year} dates {r.dates ? 'listed' : 'pending'}
                    </span>
                  </div>
                  {selected === 'batch' && <ReadValueLine row={r} />}
                  <p className="text-sm">Source evidence · {r.health.evidence.state}
                    {r.health.evidence.observedAt != null && ` · ${stamp.format(r.health.evidence.observedAt)}`}
                    {r.evidenceRun && admin && <> · <Link className="underline" href={'/admin/crawls?runId=' + encodeURIComponent(r.evidenceRun)}>Read log</Link></>}
                  </p>
                  {r.completed && r.delta.state !== 'same' && (
                    <p className="text-sm">
                      {r.delta.changed.length > 0 && <>Source changed · {r.delta.changed.join(', ')}. </>}
                      {r.delta.unknown.length > 0 && <>Cannot compare · {r.delta.unknown.join(', ')}. </>}
                      Check the current provider page before relying on older evidence.
                      {r.previousRun && !r.evidenceRun && admin && <> <Link className="underline" href={'/admin/crawls?runId=' + encodeURIComponent(r.previousRun)}>Earlier read log</Link></>}
                    </p>
                  )}
                  {r.limited && <p className="text-sm">Last success · {r.limited}</p>}
                  {r.urgent && r.openingDate && (
                    <p className="font-semibold">
                      Listed opening · {formatRegistrationDate(r.openingDate, r.openingTime ?? null)}
                      {!r.openingTime && ' · Time unconfirmed'}
                    </p>
                  )}
                </div>
                {target && (
                  <Link
                    prefetch={false}
                    className="btn-secondary text-sm inline-flex gap-2 items-center min-h-11"
                    href={target[1]}
                  >
                    {target[0]}
                    <ArrowRight aria-hidden size={15} />
                  </Link>
                )}
              </div>
              <details
                key={selected}
                open={selected === 'moves' || selected === 'listing' || undefined}
                className="group"
              >
                <summary className="cursor-pointer flex min-h-11 items-center gap-2 text-pine-700 font-semibold">
                  <ChevronDown className="shrink-0 group-open:rotate-180" size={16} aria-hidden />
                  {hasWatch ? <DateSummary row={r} year={year} /> : 'Check history and controls'}
                </summary>
                <div className="space-y-2 border-l-2 border-current/15 pl-3">
                  {r.problem && (
                    <p>
                      {r.problem}
                      {r.streak >= 2 &&
                        ' · ' + (r.streak === 4 ? '4+' : r.streak) + ' consecutive checks on this page'}
                    </p>
                  )}
                  <p>
                    Last attempt {r.tried ? stamp.format(r.tried) : 'never'} · Last success{' '}
                    {r.completed ? stamp.format(r.completed) : 'never'}
                  </p>
                  <p className="font-semibold">
                    {r.hold
                      ? refreshKind(r) + ' on hold · ' + r.hold
                      : (scheduled ? '' : 'Paused · ') +
                        (r.due
                          ? refreshKind(r) + ' due'
                          : r.next
                            ? refreshKind(r) + ' eligible ' + stamp.format(r.next)
                            : '')}
                    {r.cutoffRetry
                      ? ` · Next limit ${r.cutoffRetry.from.toLocaleString('en-US')} → ${r.cutoffRetry.to.toLocaleString('en-US')} tokens`
                      : !r.hold && ' · Check every ' + r.interval + (r.interval === 1 ? ' day' : ' days')}
                  </p>
                  {notes.map((note) => (
                    <p key={note}>{note}</p>
                  ))}
                  <div className="flex gap-x-4 flex-wrap">
                    {target?.[1] !== edit && (
                      <Link prefetch={false} className="underline py-3" href={edit}>
                        Edit camp
                      </Link>
                    )}
                    {(r.draft || r.visible) && (
                      <Link
                        prefetch={false}
                        className="underline py-3"
                        href={
                          (r.draft ? '/admin/drafts?' : '/admin/camps?') +
                          new URLSearchParams({
                            ...(r.draft ? { tab: 'drafts' } : { view: 'public' }),
                            community: r.area,
                            q: r.name,
                          })
                        }
                      >
                        Visibility
                      </Link>
                    )}
                    {checks.has(r.id) && target?.[1] !== source && (
                      <Link prefetch={false} className="underline py-3" href={source}>
                        Check this camp
                      </Link>
                    )}
                    {r.problem && !checks.has(r.id) && target?.[1] !== diagnostic && (
                      <Link prefetch={false} className="underline py-3" href={diagnostic}>
                        View diagnostics
                      </Link>
                    )}
                  </div>
                  {hasWatch && <DateDetails row={r} admin={admin} year={year} />}
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Why this listing sits where it does in the daily batch: its wait, its record and its cost. */
function ReadValueLine({ row }: { row: RefreshRow }) {
  const { record, value } = row;
  const wait = row.reason === 'Updated source' ? 'Link corrected'
    : !row.tried ? 'Never read'
      : `Waited ${value.need.toFixed(1)}× its ${row.interval}-day interval`;
  return (
    <p data-testid="read-value" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs admin-text-subtle">
      <span className="inline-flex items-center gap-1"><Hourglass aria-hidden size={13} />{wait}</span>
      <span className="inline-flex items-center gap-1">
        <CircleCheck aria-hidden size={13} />
        {record.reads ? `${record.worked} of ${record.reads} reads worked` : 'No reads measured yet'}
      </span>
      <span className="inline-flex items-center gap-1">
        <Coins aria-hidden size={13} />
        {row.dateOnly ? 'No model used' : record.cost !== undefined ? `About ${formatCost(record.cost)} a read` : record.tokens === null ? 'Cost not measured yet' : `About ${record.tokens.toLocaleString('en-US')} tokens a read`}
      </span>
    </p>
  );
}

function DateSummary({ row, year }: { row: RefreshRow; year: number }) {
  const w = row.watch;
  const published = w.outcome === 'publish';
  const monitor = monitoredPage(w.proof);
  const leads = dateLeads(w.proof, year);
  const failedLinks = w.proof.slice(1).filter((p) => p.error).length;
  const state = monitor
    ? 'Source moved · Check details'
    : w.proof[0]?.error && !w.reviewed
      ? 'Source unreadable · Check details'
      : published
        ? 'Review auto-added dates'
        : leads.length
          ? 'Compare possible dates'
          : w.hold && !w.observeOnly
            ? 'Date checks paused'
            : w.observeOnly
              ? 'Watching during review'
              : w.retry
                ? 'Date retry'
                : w.revisit
                  ? 'Schedule recheck'
                  : 'Date checks';
  return (
    <span>
      {state}
      {failedLinks > 0 && ' · ' + failedLinks + (failedLinks === 1 ? ' link failed' : ' links failed')}
    </span>
  );
}

function DateDetails({ row, admin, year }: { row: RefreshRow; admin: boolean; year: number }) {
  const w = row.watch;
  const published = w.outcome === 'publish';
  const monitor = monitoredPage(w.proof);
  const ageDifference = monitor?.providerAges && w.listedAges && monitor.providerAges !== w.listedAges;
  const leads = dateLeads(w.proof, year);
  return (
    <div className="pb-3 space-y-3">
      {!published && (
        <p className="font-semibold">
          {w.hold && !w.observeOnly
            ? 'Date checks paused · ' + w.hold
            : w.due || w.observeDue
              ? 'Date check due'
              : w.next
                ? 'Date check eligible ' + stamp.format(w.next)
                : 'Date check pending'}
          {w.revisit && ' · Recheck requested ' + stamp.format(w.revisit)}
        </p>
      )}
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
          {w.reviewedByAI ? 'AI' : 'Staff'} page check · {stamp.format(w.reviewed)} · No session dates found.
          Automatic checks continue.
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
        <p>Check the exact program and venue before adding sessions in Edit camp.</p>
      )}
      <DateControls
        choices={
          admin &&
          !row.pending &&
          !w.hold &&
          !w.proof[0]?.reviewOnly &&
          !w.booking &&
          !w.revisit &&
          w.proof[0]?.error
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
          w.outcome === 'check' && w.proof[0]?.error && !w.proof[0].reviewOnly && !w.hold
            ? w.reviewed
              ? 'checked'
              : 'open'
            : null
        }
        revisit={w.revisit ? denverDate(w.revisit) : null}
        booking={w.booking}
        options={
          w.observeOnly || w.proof[0]?.reviewOnly
            ? []
            : w.proof
                .slice(1)
                .filter((p) => !p.replacement && p.ref && bookingPage(p.url))
                .map((p) => p.url)
        }
      />
    </div>
  );
}
