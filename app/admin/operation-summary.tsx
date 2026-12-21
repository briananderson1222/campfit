import type { operations } from '@/lib/admin/operations';
import type { VerifiedCoverageMetric } from '@/lib/admin/metrics-repository';
import { summerYear } from '@/lib/types';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

export function Meter({
  value,
  total,
  tone = 'pine',
}: {
  value: number;
  total: number;
  tone?: 'pine' | 'rust' | 'sky' | 'gold' | 'slate';
}) {
  return (
    <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-current/10">
      <span
        className={'block h-full rounded-full ops-' + tone}
        style={{ width: (total ? Math.min(100, (100 * value) / total) : 0) + '%' }}
      />
    </span>
  );
}
export function OperationSummary({
  data,
  verified,
}: {
  data: Awaited<ReturnType<typeof operations>>;
  verified: VerifiedCoverageMetric;
}) {
  const { coverage: c } = data;
  const cards = [
    [
      'With ' + summerYear(new Date()) + ' dates',
      c.dated,
      c.public,
      'sky',
      '/admin/crawls/refresh?view=missing',
      'Find missing dates (' + (c.public - c.dated) + ')',
    ],
    [
      'Full provider page reads · 30 days',
      c.full,
      c.public,
      'pine',
      '/admin/crawls/refresh?view=evidence',
      'Review gaps (' + (c.public - c.full) + ')',
    ],
    [
      'Verified coverage',
      verified.verified,
      verified.total,
      'pine',
      '/admin/camps?view=verification',
      'Verify listings (' + (verified.total - verified.verified) + ')',
    ],
  ] as const;
  return (
    <section aria-label="Public coverage" className="glass-panel min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap justify-between items-baseline gap-2">
        <h2 className="font-display text-lg font-bold">Public listings</h2>
        <Link href="/admin/camps?view=public" className="text-sm font-semibold hover:underline">
          {c.public} camps ↗
        </Link>
      </div>
      <div className="mt-2 divide-y divide-current/10">
        {cards.map(([name, n, total, tone, href, hint], i) => (
          <Link
            key={name}
            href={href}
            className="group block py-3"
            data-testid={i === 2 ? 'verified-coverage' : undefined}
          >
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold group-hover:underline">{name}</h3>
              <span
                className="font-display text-xl font-bold tabular-nums"
                data-testid={i === 2 ? 'coverage-pct' : undefined}
              >
                {total ? Math.round((100 * n) / total) + '%' : '—'}
              </span>
            </div>
            <div className="my-1.5">
              <Meter value={n} total={total} tone={tone} />
            </div>
            <div className="flex flex-wrap justify-between gap-x-2 text-xs admin-text-subtle">
              <span>
                {n} of {total}
              </span>
              <span className="inline-flex gap-1 items-center">
                {hint}
                <ArrowUpRight size={13} aria-hidden />
              </span>
            </div>
          </Link>
        ))}
      </div>
      <p className="mt-1 text-xs admin-text-subtle">
        A limited check can confirm dates. Verification requires staff review of the camp and its sessions.
      </p>
    </section>
  );
}
export function OperationLinks({ data }: { data: Awaited<ReturnType<typeof operations>> }) {
  return (
    <nav aria-label="Refresh queue" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {(
        [
          ['Due for refresh', data.ready, 'due'],
          ['Due without AI', data.automatic, 'automatic'],
          ['Unresolved failures', data.failures, 'failed'],
          ['Unreadable date pages', data.unreadable, 'unreadable'],
        ] as const
      ).map(([label, n, key]) => (
        <Link
          key={key}
          href={'/admin/crawls/refresh?view=' + key}
          className="glass-panel group min-w-0 px-4 py-3"
        >
          <span className="flex items-center justify-between gap-2 font-display text-2xl font-bold tabular-nums">
            {n}
            <ArrowUpRight size={16} aria-hidden />
          </span>
          <span className="text-sm group-hover:underline">{label}</span>
        </Link>
      ))}
    </nav>
  );
}
