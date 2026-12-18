import Link from 'next/link';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { campViews, type CampView } from './views';

const item = 'flex items-center justify-between min-h-11 px-3 gap-3 rounded-xl text-sm hover:underline ';
const selected = 'bg-pine-100 text-pine-700 font-bold underline';
const other = 'bg-cream-50 text-bark-600';

/**
 * One picker for the Camps list. "All camps" is the searchable record table.
 * Every other view lists public camps that share one gap in a season.
 */
export function ViewPicker({
  current,
  counts,
  href,
}: {
  current?: CampView;
  /** Counts are shown only where the page already has them. */
  counts?: Partial<Record<CampView, number>>;
  href: (view: CampView) => string;
}) {
  const count = current ? counts?.[current] : undefined;
  return (
    <details className="group" key={current ?? 'all'}>
      <summary className="btn-secondary inline-flex min-h-11 max-w-full cursor-pointer list-none px-3 text-sm [&::-webkit-details-marker]:hidden">
        <SlidersHorizontal size={16} aria-hidden className="shrink-0" /> View
        <span className="min-w-0 text-pine-700 [overflow-wrap:anywhere]">
          {current ? campViews[current] : 'All camps'}
          {count !== undefined && ' (' + count + ')'}
        </span>
        <ChevronDown size={16} aria-hidden className="shrink-0 group-open:rotate-180" />
      </summary>
      <nav aria-label="Camp views" className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <Link
          prefetch={false}
          href="/admin/camps"
          aria-current={current ? undefined : 'page'}
          className={item + (current ? other : selected)}
        >
          All camps
        </Link>
        {(Object.keys(campViews) as CampView[]).map((key) => (
          <Link
            key={key}
            prefetch={false}
            href={href(key)}
            aria-current={current === key ? 'page' : undefined}
            className={item + (current === key ? selected : other)}
          >
            {campViews[key]}
            {counts?.[key] !== undefined && <span className="font-bold tabular-nums">{counts[key]}</span>}
          </Link>
        ))}
      </nav>
    </details>
  );
}
