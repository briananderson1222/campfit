import Link from 'next/link';
import type { OpenCorrection } from '@/lib/admin/work-queue';

export function ProviderAttention({
  corrections,
  inbox,
}: {
  corrections: OpenCorrection[];
  inbox: { access: number; additions: number; leads: number } | null;
}) {
  const reports = corrections.filter((c) => c.provider);
  const missing = reports.filter((c) => c.type === 'MISSING_INFO');
  const care = missing.filter((c) => c.pickup);
  const total = reports.length + (inbox?.access ?? 0) + (inbox?.additions ?? 0);
  if (!total && !inbox?.leads) return null;
  const links = [
    { href: '/admin/changes?tab=corrections&origin=missing', label: 'Missing details', count: missing.length },
    {
      href: '/admin/changes?tab=corrections&origin=provider',
      label: 'All provider reports',
      count: reports.length,
    },
    { href: '/admin/requests?view=provider', label: 'New camp requests and inquiries', count: inbox?.additions },
    { href: '/admin/requests?view=access', label: 'Access requests', count: inbox?.access },
  ];
  return (
    <section
      aria-labelledby="provider-attention"
      className="rounded-xl border border-amber-500/60 bg-amber-50 p-4 dark:bg-amber-950/30 space-y-2 wrap-anywhere"
    >
      <h2 id="provider-attention" className="font-display text-lg font-bold">
        {total ? `Provider requests · ${total} awaiting review` : 'Aftercare leads'}
      </h2>
      {!!missing.length && (
        <p>
          {missing.length} with missing details
          {care.length ? `, including ${care.length} with aftercare information` : ''}. Check the source
          before updating the listing.
        </p>
      )}
      {!!missing.length && (
        <ul className="space-y-1">
          {missing.slice(0, 3).map((item) => (
            <li key={item.id}>
              <Link
                href={'/admin/changes?tab=corrections&origin=missing&report=' + encodeURIComponent(item.id)}
                className="font-semibold underline"
                prefetch={false}
              >
                {item.name} · {item.pickup ? 'Aftercare' : 'Listing details'}
              </Link>{' '}
              ·{' '}
              {item.createdAt.toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                timeZone: 'America/Denver',
              })}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {links
          .filter((l) => l.count)
          .map((l) => (
            <Link key={l.href} className="btn-secondary text-sm" href={l.href} prefetch={false}>
              {l.label} ({l.count})
            </Link>
          ))}
      </div>
      {!!inbox?.leads && (
        <p>
          <Link
            href="/admin/drafts?tab=leads&community=denver"
            className="font-semibold underline"
            prefetch={false}
          >
            Review aftercare leads ({inbox.leads})
          </Link>{' '}
          · Check the 2027 schedules before creating private drafts.
        </p>
      )}
    </section>
  );
}
