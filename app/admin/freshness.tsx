import Link from 'next/link';
import { CrawlModal } from './crawl-modal';
import { Meter } from './operation-summary';

const stamp = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/**
 * How current the directory is, beside the button that makes it current. A
 * crawl is the main way staff confirm that camps still say what their
 * providers say, so it leads the page instead of sitting in a corner.
 */
export function Freshness({
  checked,
  limited,
  total,
  due,
  last,
  communities,
}: {
  /** Current, full reads of the same provider page only. */
  checked: number;
  limited: number;
  total: number;
  /** Due public listings, before holds, budget and batch selection. */
  due: number;
  last: { id: string; startedAt: Date | string } | null;
  communities?: string[];
}) {
  const percent = total ? Math.round((100 * checked) / total) : 0;
  return (
    <section
      aria-labelledby="freshness-heading"
      className="glass-panel flex flex-wrap items-center gap-x-6 gap-y-4 p-4 sm:p-5"
    >
      <div className="min-w-[min(100%,15rem)] flex-1 space-y-2">
        <h2 id="freshness-heading" className="font-display text-base font-bold">
          Full provider page reads
        </h2>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <strong className="font-display text-3xl tabular-nums">{total ? percent + '%' : '—'}</strong>
          <span className="text-sm admin-text-subtle">
            {checked} of {total} public camps in the last 30 days
          </span>
        </p>
        <Meter value={checked} total={total} tone={percent >= 80 ? 'pine' : percent >= 50 ? 'gold' : 'rust'} />
        <p className="flex flex-wrap gap-x-4 text-xs admin-text-subtle">
          {total > checked && <Link href="/admin/crawls/refresh?view=evidence" prefetch={false} className="inline-flex min-h-11 items-center font-bold underline">
            Inspect {total - checked} without a full read
          </Link>}
          {limited > 0 && <Link href="/admin/crawls/refresh?view=limited" prefetch={false} className="inline-flex min-h-11 items-center underline">
            Review limited checks ({limited})
          </Link>}
          {due > 0 && <Link href="/admin/crawls/refresh?view=public-due" prefetch={false} className="inline-flex min-h-11 items-center underline">
            View due public camps ({due})
          </Link>}
          {last ? (
            <Link
              href={'/admin/crawls?runId=' + encodeURIComponent(last.id)}
              prefetch={false}
              className="inline-flex min-h-11 items-center underline"
            >
              Last crawl · <time dateTime={new Date(last.startedAt).toISOString()} className="ml-1">{stamp.format(new Date(last.startedAt))}</time>
            </Link>
          ) : (
            <span className="inline-flex min-h-11 items-center">No crawl recorded yet</span>
          )}
        </p>
      </div>
      {/* On a phone the two buttons share the full width. */}
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>button]:whitespace-nowrap max-sm:[&>button]:px-3.5 max-sm:[&>button:last-of-type]:flex-1">
        <CrawlModal links communities={communities} prominent />
      </div>
    </section>
  );
}
