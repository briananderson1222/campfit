import { carryNearby } from './nearby';
import type { Nearby } from '@/lib/geo/nearby';
import Link from 'next/link';
import { CalendarDays, ChevronLeft, List } from 'lucide-react';
import { useCommunity } from '@/lib/community-context';
import { resumeAreaList } from '@/lib/use-list-history';

export function DirectoryHeading({
  near,
  calendar,
  switchHref,
  children,
}: {
  near?: Nearby;
  calendar?: boolean;
  switchHref?: string;
  children: React.ReactNode;
}) {
  const { slug, displayName } = useCommunity();
  const area = slug === 'denver' ? 'Denver area' : displayName;
  const Icon = calendar ? List : CalendarDays;
  return (
    <header className="mb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm font-semibold text-pine-700 dark:text-pine-200">
        <Link href="/" className="inline-flex items-center min-h-11 gap-1 hover:underline">
          <ChevronLeft aria-hidden size={16} />
          Change area
        </Link>
        {switchHref && (
          <Link
            href={switchHref}
            onNavigate={() => { resumeAreaList(switchHref); carryNearby(switchHref, near); }}
            className="inline-flex items-center min-h-11 gap-2 hover:underline"
          >
            <Icon aria-hidden size={16} />
            {calendar ? 'Camp list' : 'Summer calendar'}
          </Link>
        )}
      </div>
      <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-bark-700 dark:text-cream-100">
        {area} {calendar ? 'calendar' : 'camps'}
      </h1>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-4 text-sm text-bark-500 dark:text-cream-300">
        {children}
      </div>
    </header>
  );
}
