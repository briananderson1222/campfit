'use client';

import type { OperationDay } from '@/lib/admin/operations';
import { useState } from 'react';
import { useHydrated } from '@/lib/use-hydrated';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

const views = [
  {
    name: 'Crawls',
    unit: 'listing checks',
    href: '/admin/crawls',
    link: 'Crawl monitor',
    note: 'By run start. Each logged attempt counts once, including retries.',
    series: [
      ['reads', 'Other completed', 'pine'],
      ['dates', 'Dates only', 'sky'],
      ['protected', 'Review kept', 'slate'],
      ['partial', 'Partial', 'gold'],
      ['errors', 'Failed', 'rust'],
    ],
  },
  {
    name: 'Discovery',
    unit: 'date events',
    href: '/admin/crawls/coverage?view=missing',
    link: 'Date queue',
    note: 'Each auto-add is one listing update. A later undo is a separate event.',
    series: [
      ['observed', 'Read only', 'sky'],
      ['published', 'Auto-added', 'pine'],
      ['undone', 'Undone', 'gold'],
      ['unreadable', 'Unreadable', 'rust'],
    ],
  },
  {
    name: 'Reviews',
    unit: 'proposal events',
    href: '/admin/review',
    link: 'Camp changes',
    note: 'Opening and deciding a proposal count separately. Decisions use the recorded review date.',
    series: [
      ['opened', 'Opened', 'sky'],
      ['approved', 'Approved', 'pine'],
      ['skipped', 'Skipped', 'slate'],
      ['rejected', 'Rejected', 'rust'],
    ],
  },
  {
    name: 'AI usage',
    unit: 'model calls',
    href: '/admin/crawls#schedule',
    link: 'Budget settings',
    note: 'Only attempts reporting usage. A cutoff means the response reached its output limit.',
    series: [
      ['normal', 'Other calls', 'sky'],
      ['cutoffs', 'Cut short', 'rust'],
    ],
  },
] as const;
const format = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
function label(iso: string) {
  return format.format(new Date(iso + 'T00:00Z'));
}

export function OperationChart({ days, admin }: { days: OperationDay[]; admin: boolean }) {
  const ready = useHydrated();
  const [mode, setMode] = useState(0);
  const [index, select] = useState<number | null>(null);
  const view = views[mode];
  const data = days.map((day) => {
    const values = view.series.map(([key]) =>
      key === 'normal' ? Math.max(0, day.calls - day.cutoffs) : day[key],
    );
    return { day: label(day.day), values, total: values.reduce((a, b) => a + b, 0) };
  });
  const peak = Math.max(0, ...data.map((d) => d.total));
  const all = view.series.map((_, i) => data.reduce((sum, d) => sum + d.values[i], 0));
  const current = index === null ? undefined : data[index];
  const values = current?.values ?? all;
  return (
    <section className="glass-panel min-w-0 p-4 sm:p-5" aria-label="Operations history">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold">Operations</h2>
        <span className="text-xs admin-text-subtle">14 days · Denver time</span>
      </div>
      <div
        role="group"
        aria-label="Chart metric"
        className={
          'mt-3 grid gap-1 min-[440px]:flex min-[440px]:flex-wrap ' + (admin ? 'grid-cols-2' : 'grid-cols-3')
        }
      >
        {views.map((option, i) =>
          i === 3 && !admin ? null : (
            <button
              key={option.name}
              disabled={!ready}
              type="button"
              aria-pressed={mode === i}
              onClick={() => {
                setMode(i);
                select(null);
              }}
              className="ops-choice min-h-10 rounded-lg px-1 text-xs min-[440px]:px-2.5 min-[440px]:text-sm font-semibold"
            >
              {option.name}
            </button>
          ),
        )}
      </div>
      <div className="mt-4 flex flex-wrap gap-2 items-center justify-between">
        <div aria-live="polite" aria-atomic="true" className="text-sm">
          <strong className="font-display text-3xl tabular-nums">
            {(current?.total ?? all.reduce((a, b) => a + b, 0)).toLocaleString('en-US')}
          </strong>{' '}
          {view.unit}
        </div>
        <select
          aria-label="Inspect a day"
          disabled={!ready}
          value={index ?? ''}
          onChange={(e) => select(e.target.value === '' ? null : Number(e.target.value))}
          className="min-h-10 rounded-lg border border-current/25 bg-transparent px-2 text-xs font-semibold"
        >
          <option value="">All 14 days</option>
          {data.map(({ day }, i) => (
            <option key={day} value={i}>
              {day}
            </option>
          ))}
        </select>
      </div>
      {peak > 0 ? (
        <div className="mt-2">
          <div className="ops-plot flex h-36 items-stretch" role="group" aria-label="Choose a day to inspect">
            {data.map(({ day, total, values }, i) => (
              <button
                key={day}
                disabled={!ready}
                type="button"
                aria-pressed={index === i}
                aria-label={
                  day +
                  ' · ' +
                  total +
                  ' ' +
                  view.unit +
                  ', ' +
                  view.series.map(([, name], j) => name + ' ' + values[j]).join(', ')
                }
                title={day + ' · ' + total + ' ' + view.unit}
                onClick={() => select(index === i ? null : i)}
                className="ops-column relative flex flex-1 min-w-0 flex-col-reverse items-center px-0.5 sm:px-1"
              >
                <span
                  className="flex w-full max-w-9 flex-col-reverse overflow-hidden rounded-t-sm"
                  style={{ height: (100 * total) / peak + '%' }}
                >
                  {values.map((n, j) =>
                    n ? <span key={j} className={'ops-' + view.series[j][2]} style={{ flex: n }} /> : null,
                  )}
                </span>
                {!total && <span className="ops-slate mb-1 h-1 w-1 rounded-full" />}
              </button>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-xs admin-text-subtle">
            <span>{data[0].day}</span>
            <span>Daily peak {peak.toLocaleString('en-US')}</span>
            <span>Today</span>
          </div>
        </div>
      ) : (
        <p className="my-6 rounded-lg border border-current/15 p-4 text-sm">
          No {view.unit} recorded in this period.
        </p>
      )}
      <ul aria-live="polite" className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {view.series.map(([, name, tone], i) => (
          <li key={name} className="flex gap-1.5 items-center">
            <span className={'size-2.5 rounded-sm ops-' + tone} />
            {name} <strong className="tabular-nums">{values[i].toLocaleString('en-US')}</strong>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2 items-center justify-between text-xs">
        <p className="admin-text-subtle">{view.note}</p>
        <Link
          className="inline-flex items-center gap-1 font-semibold text-pine-700 hover:underline"
          href={view.href}
        >
          {view.link}
          <ArrowUpRight size={15} aria-hidden />
        </Link>
      </div>
    </section>
  );
}
