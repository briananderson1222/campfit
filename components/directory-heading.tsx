import { carryNearby } from './nearby';
import type { Nearby } from '@/lib/geo/nearby';
import Link from 'next/link';
import { CalendarDays, ChevronLeft, List } from 'lucide-react';
import { useCommunity } from '@/lib/community-context';
import { resumeAreaList } from '@/lib/use-list-history';

/** Icon link that shows its words from `lg` up; narrower, the words stay as its accessible name. */
export const headingAction = 'inline-flex items-center justify-center min-h-11 min-w-11 gap-1.5 rounded-xl hover:underline lg:justify-start lg:px-1';

/**
 * One wrapping row: back, title, the dates disclosure (children) and icon actions.
 * Wide windows keep everything on one line; phones put the actions beside the
 * title and the disclosure on its own short line. Layout follows the width
 * only, so resizing never resets the list.
 */
export function DirectoryHeading({
  near,
  calendar,
  switchHref,
  actions,
  children,
}: {
  near?: Nearby;
  calendar?: boolean;
  switchHref?: string;
  /** Extra icon links placed before the list/calendar switch (e.g. Multiple cities). */
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { slug, displayName } = useCommunity();
  const area = slug === 'denver' ? 'Denver area' : displayName;
  const Icon = calendar ? List : CalendarDays;
  return (
    <header className="mb-1 flex flex-wrap items-center gap-x-2 sm:gap-x-4 gap-y-0">
      <div className="flex min-w-0 flex-1 sm:flex-initial items-center gap-1 sm:gap-2">
        <Link href="/" className={headingAction + ' -ml-2 lg:ml-0 shrink-0 text-sm font-semibold text-pine-700 dark:text-pine-200'}>
          <ChevronLeft aria-hidden size={18} />
          <span className="max-lg:sr-only">Change area</span>
        </Link>
        <h1 className="min-w-0 font-display text-[clamp(1.25rem,6vw,1.5rem)] lg:text-4xl leading-tight font-extrabold tracking-tight text-bark-700 dark:text-cream-100 [overflow-wrap:anywhere]">
          {area} {calendar ? 'calendar' : 'camps'}
        </h1>
      </div>
      <div className="order-3 basis-full sm:order-none sm:basis-auto min-w-0 flex flex-wrap items-baseline gap-x-4 text-sm text-bark-500 dark:text-cream-300">
        {children}
      </div>
      <nav aria-label="Directory views" className="ml-auto flex shrink-0 items-center lg:gap-3 text-sm font-semibold text-pine-700 dark:text-pine-200">
        {actions}
        {switchHref && (
          <Link
            href={switchHref}
            onNavigate={() => { resumeAreaList(switchHref); carryNearby(switchHref, near); }}
            className={headingAction}
          >
            <Icon aria-hidden size={18} />
            <span className="max-lg:sr-only">{calendar ? 'Camp list' : 'Summer calendar'}</span>
          </Link>
        )}
      </nav>
    </header>
  );
}
