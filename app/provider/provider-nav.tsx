import Link from 'next/link';
import { BarChart3, CalendarRange, List } from 'lucide-react';

const tabs = [
  { key: 'listings', href: '/provider', label: 'Listings', Icon: List },
  { key: 'season', href: '/provider/season', label: 'Season', Icon: CalendarRange },
  { key: 'insights', href: '/provider/insights', label: 'Insights', Icon: BarChart3 },
] as const;

/** Provider tabs. Season and Insights appear only while their rollout switch is on. */
export function ProviderNav({
  current,
  season = true,
  insights = false,
}: {
  current: (typeof tabs)[number]['key'];
  season?: boolean;
  insights?: boolean;
}) {
  const shown = tabs.filter((t) => (t.key === 'season' ? season : t.key === 'insights' ? insights : true));
  if (shown.length < 2) return null;
  return (
    <nav aria-label="Provider" className="flex flex-wrap gap-2">
      {shown.map(({ key, href, label, Icon }) => (
        <Link
          key={key}
          href={href}
          aria-current={key === current ? 'page' : undefined}
          className={'filter-chip inline-flex items-center gap-1.5 ' + (key === current ? 'filter-chip-active' : 'filter-chip-inactive')}
        >
          <Icon aria-hidden className="h-4 w-4" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
