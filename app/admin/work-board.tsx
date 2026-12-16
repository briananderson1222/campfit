import Link from 'next/link';
import { ArrowRight, Bot, CheckCircle2, Clock3, UserRound } from 'lucide-react';
import { areaName } from '@/lib/communities';
import {
  groupByKind,
  kindQueues,
  kindTitles,
  laneTitles,
  lanes,
  type Lane,
  type Resolution,
  type WorkItem,
  type WorkKind,
} from '@/lib/admin/work-queue';

const stamp = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
// A short preview keeps every kind on screen. Full lists are one link away.
const PREVIEW = 3;
const EXPANDED = 200;
const icons = { needs: UserRound, handled: Clock3, resolved: CheckCircle2 } as const;
const notes: Record<Lane, string> = {
  needs: 'A person decides the next step. Oldest first, with registration openings this week at the top.',
  handled: 'No decision needed now. The daily refresh takes the next step. Times are the earliest it may run, in Mountain time.',
  resolved: 'Decisions and automatic fixes from the last 14 days. This is an audit trail and does not count as open work.',
};

export function age(since: Date, now = Date.now()) {
  const hours = Math.max(0, (now - since.getTime()) / 3600000);
  if (hours < 1) return 'Under an hour';
  if (hours < 48) return Math.floor(hours) + (Math.floor(hours) === 1 ? ' hour' : ' hours');
  return Math.floor(hours / 24) + ' days';
}

export type WorkBoardProps = {
  lane: Lane;
  expanded?: string;
  period?: string;
  needs: WorkItem[];
  handled: WorkItem[];
  resolved: Resolution[];
  resolvedLimit: number;
  links: { label: string; href: string; count?: number }[];
  // Whether the daily refresh is on. Only this flag reaches the board.
  scheduled: boolean;
};

const PAUSED = 'Daily refresh is off. Automatic steps are paused until an admin turns it back on.';
// Replaces the scheduled note so a paused board never says the refresh will run.
const PAUSED_NOTE =
  'No decision needed now. These steps wait for the daily refresh. Times are the earliest each may run once it is back on, in Mountain time.';
// Amber on cream in light, pale amber on the dark surface.
const WARN = 'text-amber-800 dark:text-amber-200';

export function WorkBoard({
  lane,
  expanded,
  period,
  needs,
  handled,
  resolved,
  resolvedLimit,
  links,
  scheduled,
}: WorkBoardProps) {
  const counts = { needs: needs.length, handled: handled.length, resolved: resolved.length };
  const href = (next: Lane, all?: WorkKind, at?: WorkKind) => {
    const query = new URLSearchParams({ ...(period ? { period } : {}), work: next, ...(all ? { all } : {}) });
    // Expanding or collapsing a kind returns to that kind, not the top.
    return '/admin?' + query + (at ? '#work-group-' + at : '#work');
  };
  return (
    <section id="work" aria-labelledby="work-heading" className="glass-panel min-w-0 scroll-mt-24 p-4 sm:p-5">
      <h2 id="work-heading" className="font-display text-lg font-bold">
        Work
      </h2>
      <nav aria-label="Work status" className="mt-3 grid grid-cols-3 gap-1.5 sm:gap-3">
        {lanes.map((key) => {
          const Icon = icons[key];
          const id = 'work-lane-' + key;
          const current = lane === key;
          const paused = key === 'handled' && !scheduled;
          return (
            // The name stays "count lane" so navigation by name is stable.
            // Paused is a description, so screen readers still hear it.
            <Link
              key={key}
              href={href(key)}
              prefetch={false}
              aria-current={current ? 'page' : undefined}
              aria-labelledby={id + '-count ' + id + '-title'}
              aria-describedby={paused ? id + '-paused' : undefined}
              className={
                'flex min-h-11 min-w-0 flex-col gap-1 rounded-2xl px-2 py-3 hover:underline sm:px-4 ' +
                (current ? 'filter-chip-active' : 'admin-surface-raised border border-current/15 bg-cream-100')
              }
            >
              <span className="flex items-center gap-1.5">
                <Icon aria-hidden size={17} className="shrink-0" />
                <strong id={id + '-count'} className="font-display text-lg tabular-nums sm:text-xl">
                  {key === 'resolved' && counts.resolved >= resolvedLimit ? resolvedLimit + '+' : counts[key]}
                </strong>
              </span>
              <span id={id + '-title'} className="text-xs font-semibold sm:text-sm">
                {laneTitles[key]}
              </span>
              {paused && (
                // On the selected lane the tag keeps the active chip's contrast.
                <span id={id + '-paused'} className={'text-xs font-semibold ' + (current ? '' : WARN)}>
                  Paused
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="mt-4 space-y-1">
        <h3 className="font-display text-base font-bold">{laneTitles[lane]}</h3>
        <p className="text-sm admin-text-subtle">{lane === 'handled' && !scheduled ? PAUSED_NOTE : notes[lane]}</p>
        {lane === 'handled' && !scheduled && (
          <p role="status" className={'text-sm font-semibold ' + WARN}>
            {PAUSED}
          </p>
        )}
      </div>
      {lane === 'resolved' ? (
        <ResolvedList items={resolved} limit={resolvedLimit} />
      ) : (
        <WorkGroups
          items={lane === 'needs' ? needs : handled}
          lane={lane}
          expanded={expanded}
          paused={!scheduled}
          more={(all, at) => href(lane, all, at)}
        />
      )}
      <nav aria-label="Review queues" className="mt-4 border-t border-current/10 pt-3">
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-pine-700">
          {links.map((link) => (
            <li key={link.href}>
              <Link href={link.href} prefetch={false} className="inline-flex min-h-11 items-center hover:underline">
                {link.label}
                {link.count !== undefined && <span className="ml-1 tabular-nums">({link.count})</span>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </section>
  );
}

function WorkGroups({
  items,
  lane,
  expanded,
  paused,
  more,
}: {
  items: WorkItem[];
  lane: Lane;
  expanded?: string;
  paused: boolean;
  more: (all: WorkKind | undefined, at: WorkKind) => string;
}) {
  if (!items.length)
    return (
      <p className="mt-3 rounded-lg border border-current/15 p-4 text-sm">
        {lane === 'needs' ? 'Nothing needs a decision right now.' : 'No listings are waiting on automatic checks.'}
      </p>
    );
  return (
    <div className="mt-3 space-y-4">
      {groupByKind(items).map(({ kind, items: list }) => {
        const open = expanded === kind;
        const shown = list.slice(0, open ? EXPANDED : PREVIEW);
        const name = kindTitles[kind].toLowerCase();
        const heading = 'work-' + kind;
        return (
          <section
            key={kind}
            id={'work-group-' + kind}
            aria-labelledby={heading}
            className="min-w-0 scroll-mt-24 rounded-2xl border border-current/10 px-3 sm:px-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-current/10">
              <h4 id={heading} className="font-semibold">
                {kindTitles[kind]} <span className="tabular-nums admin-text-subtle">· {list.length}</span>
              </h4>
              <Link
                href={kindQueues[kind]}
                prefetch={false}
                aria-describedby={heading}
                className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-pine-700 hover:underline"
              >
                Open queue
                <ArrowRight aria-hidden size={14} />
              </Link>
            </div>
            <ul className="divide-y divide-current/10">
              {shown.map((item) => (
                <WorkRow key={item.key} item={item} paused={paused} />
              ))}
            </ul>
            {list.length > PREVIEW && (
              <p className="flex flex-wrap items-center gap-x-3 border-t border-current/10 text-sm">
                <span className="admin-text-subtle tabular-nums">
                  Showing {shown.length} of {list.length}
                </span>
                {list.length > shown.length ? (
                  open ? (
                    <Link
                      className="inline-flex min-h-11 items-center font-semibold text-pine-700 underline"
                      href={kindQueues[kind]}
                      prefetch={false}
                    >
                      Open the full queue for the other {list.length - shown.length}
                    </Link>
                  ) : (
                    <Link
                      className="inline-flex min-h-11 items-center font-semibold text-pine-700 underline"
                      href={more(kind, kind)}
                      prefetch={false}
                    >
                      {list.length > EXPANDED
                        ? 'Show the first ' + EXPANDED + ' ' + name
                        : 'Show all ' + list.length + ' ' + name}
                    </Link>
                  )
                ) : null}
                {open && (
                  <Link
                    className="inline-flex min-h-11 items-center font-semibold text-pine-700 underline"
                    href={more(undefined, kind)}
                    prefetch={false}
                  >
                    Show fewer {name}
                  </Link>
                )}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}

// One compact row. For staff work the action link is the next step, so it is
// not repeated as text. Scheduled work names the automatic step instead.
function WorkRow({ item, paused }: { item: WorkItem; paused: boolean }) {
  const { next } = item;
  const title = 'work-item-' + item.key.replace(/\s+/g, '-');
  return (
    <li className="py-2.5 text-sm wrap-anywhere" data-work-kind={item.kind}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <div className="min-w-[min(100%,12rem)] flex-1">
          <p id={title} className="font-semibold">
            {item.title}
          </p>
          <p className="text-xs admin-text-subtle">
            {item.area ? areaName(item.area) : 'Site-wide'}
            {item.urgent && ' · Registration this week'}
            {item.started && ' · Review started'}
          </p>
        </div>
        {next.kind === 'action' && (
          <Link
            href={next.href}
            prefetch={false}
            aria-describedby={title}
            className="btn-secondary inline-flex min-h-11 items-center gap-1.5 px-3.5 py-2 text-sm"
          >
            {next.label}
            <ArrowRight aria-hidden size={15} />
          </Link>
        )}
      </div>
      <dl className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
        <div className="flex basis-full gap-1.5 text-sm">
          <dt className="shrink-0 admin-text-subtle">Why</dt>
          <dd className="min-w-0">{item.why}</dd>
        </div>
        {item.since && (
          <div className="flex gap-1">
            <dt className="admin-text-subtle">Open for</dt>
            <dd>
              <time dateTime={item.since.toISOString()}>{age(item.since)}</time>
            </dd>
          </div>
        )}
        <div className="flex min-w-0 gap-1">
          <dt className="shrink-0 admin-text-subtle">Last attempt</dt>
          <dd className="min-w-0">
            {item.last ? (
              <>
                {item.last.label} ·{' '}
                <time dateTime={item.last.at.toISOString()}>{stamp.format(item.last.at)}</time>
              </>
            ) : (
              'None recorded'
            )}
          </dd>
        </div>
        {next.kind === 'auto' && (
          <div className="flex basis-full gap-1.5 text-sm">
            <dt className="inline-flex shrink-0 items-center gap-1 admin-text-subtle">
              <Bot aria-hidden size={14} className="shrink-0" />
              Automatic next step
            </dt>
            <dd className="min-w-0">
              {paused && <strong className={WARN}>Paused · </strong>}
              {next.label}
              {next.at && (
                <>
                  {' · '}
                  <time dateTime={next.at.toISOString()}>{stamp.format(next.at)}</time>
                </>
              )}
            </dd>
          </div>
        )}
      </dl>
    </li>
  );
}

function ResolvedList({ items, limit }: { items: Resolution[]; limit: number }) {
  if (!items.length)
    return (
      <p className="mt-3 rounded-lg border border-current/15 p-4 text-sm">
        No decisions or automatic fixes were recorded in the last 14 days.
      </p>
    );
  const automatic = items.filter((item) => item.automatic).length;
  return (
    <div className="mt-3">
      <p className="text-sm">
        {items.length >= limit ? 'Latest ' + limit : items.length} · {items.length - automatic} by staff ·{' '}
        {automatic} automatic
      </p>
      <ol className="mt-2 divide-y divide-current/10">
        {items.map((item) => (
          <li key={item.key} className="py-3 text-sm wrap-anywhere" data-resolution={item.kind}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <p className="font-semibold">
                <CheckCircle2 aria-hidden size={15} className="mr-1 inline text-pine-700" />
                {item.outcome}
              </p>
              <time dateTime={item.at.toISOString()} className="text-xs admin-text-subtle">
                {stamp.format(item.at)}
              </time>
            </div>
            <p>
              {item.title} · {item.area ? areaName(item.area) : 'Site-wide'}
            </p>
            <p className="admin-text-subtle">
              {item.automatic || item.by.startsWith('Staff') ? item.by : 'Staff · ' + item.by}
            </p>
            {item.detail && <p className="mt-1 border-l-2 border-current/20 pl-2">{item.detail}</p>}
            <p className="flex flex-wrap gap-x-4">
              {item.evidence && (
                <a
                  className="inline-flex min-h-11 items-center underline"
                  href={item.evidence.href}
                  {...(item.evidence.href.startsWith('/') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                >
                  {item.evidence.label}
                  {!item.evidence.href.startsWith('/') && ' ↗'}
                </a>
              )}
              <Link className="inline-flex min-h-11 items-center underline" href={item.trail.href} prefetch={false}>
                {item.trail.label}
              </Link>
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}
