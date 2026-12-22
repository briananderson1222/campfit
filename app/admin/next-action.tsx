import Link from 'next/link';
import type { WorkItem } from '@/lib/admin/work-queue';
import { areaName } from '@/lib/communities';

// Use the first human decision in the already scoped, ordered queue. Never
// prefetch the destination: viewing a proposal can start a review session.
export function NextAction({ first, scheduled, admin, catalogCount, ready, followUps = 0 }: {
  first?: WorkItem;
  scheduled: boolean;
  admin: boolean;
  catalogCount: number;
  ready: number;
  /** Providers asked over 14 days ago with no recorded answer. */
  followUps?: number;
}) {
  const item = first?.next.kind === 'action' ? { ...first, next: first.next } : null;
  if (!item && !catalogCount && !followUps && scheduled) return null;
  return (
    <section aria-label="Next action" className="glass-panel divide-y divide-current/10 px-4 sm:px-5">
      {item && (
        <div className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="min-w-0 flex-auto wrap-anywhere">
            <p className="text-xs font-bold uppercase tracking-wide admin-text-subtle">
              {item.urgent ? 'Urgent · Start here' : 'Start here'}{item.area && ` · ${areaName(item.area)}`}
            </p>
            <h2 className="font-display text-lg font-bold">{item.title}</h2>
            <p className="text-sm">{item.why}</p>
          </div>
          <Link prefetch={false} href={item.next.href} className="btn-primary min-h-11 text-sm">
            {item.next.label} <span aria-hidden>→</span>
          </Link>
        </div>
      )}
      {!scheduled && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 py-3 text-sm">
          <p>Daily refresh is off. {admin ? 'Check the batch and budget before restarting.' : 'Ask an admin to review the schedule.'}</p>
          {admin && <Link prefetch={false} className="inline-flex min-h-11 items-center font-semibold underline" href="/admin/crawls#schedule">Review schedule</Link>}
        </div>
      )}
      {followUps > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <p>{followUps} {followUps === 1 ? 'provider hasn’t' : 'providers haven’t'} answered in 14 days</p>
          <Link href="/admin/source-checks#questions" prefetch={false} className="btn-secondary min-h-11 text-sm">Follow up</Link>
        </div>
      )}
      {catalogCount > 0 && (
        <div id="catalog" className="flex scroll-mt-24 flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <p>Catalog checks · {catalogCount} to review{ready > 0 && ` · ${ready} ready to fix`}</p>
          <Link href="/admin/source-checks#catalog" prefetch={false} className="btn-secondary min-h-11 text-sm">
            Review catalog findings
          </Link>
        </div>
      )}
    </section>
  );
}
