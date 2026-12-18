import Link from 'next/link';
import { cn } from '@/lib/utils';

export type ChangeTab = 'camps' | 'providers' | 'corrections';

/** The page heading for each tab. The tab and its page always share a name. */
export const changeTabTitles: Record<ChangeTab, string> = {
  camps: 'Camp changes',
  providers: 'Provider changes',
  corrections: 'Corrections',
};

const paths: Record<ChangeTab, string> = {
  camps: '/admin/changes',
  providers: '/admin/provider-changes',
  corrections: '/admin/changes?tab=corrections',
};

export function changeTabHref(tab: ChangeTab, community?: string) {
  if (!community) return paths[tab];
  return paths[tab] + (paths[tab].includes('?') ? '&' : '?') + 'community=' + encodeURIComponent(community);
}

/**
 * One set of tabs for everything that proposes a change to a record: camp
 * proposals, provider proposals and corrections. Both review queues render
 * it, so staff move between them without returning to the sidebar. Counts
 * are open items in the caller's scope and selected community.
 */
export function ChangeTabs({
  current,
  counts,
  community,
}: {
  current: ChangeTab;
  counts: Record<ChangeTab, number>;
  community?: string;
}) {
  return (
    <nav aria-label="Changes" className="grid grid-cols-3 sm:flex gap-1 mb-5 border-b border-cream-300/60">
      {(Object.keys(changeTabTitles) as ChangeTab[]).map((tab) => (
        <Link
          key={tab}
          href={changeTabHref(tab, community)}
          prefetch={false}
          aria-current={current === tab ? 'page' : undefined}
          className={cn(
            'min-w-0 min-h-11 px-1 sm:px-4 py-2.5 text-xs sm:text-sm font-medium flex flex-col sm:flex-row gap-1 items-center justify-center text-center border-b-2 -mb-px transition-colors',
            current === tab
              ? 'border-pine-500 text-pine-600'
              : 'border-transparent text-bark-400 hover:text-bark-600 hover:border-bark-300',
          )}
        >
          {changeTabTitles[tab]}
          {counts[tab] > 0 && (
            <span className="inline-flex items-center justify-center min-w-5 h-5 rounded-full bg-pine-100 text-pine-700 px-1.5 text-xs font-bold">
              {counts[tab]}
              <span className="sr-only"> open</span>
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
