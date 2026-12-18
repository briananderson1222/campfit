import { describe, expect, it } from 'vitest';
import { isCurrent } from '@/app/admin/admin-sidebar';

// Every sidebar destination, as the sidebar declares it.
const destinations = [
  { href: '/admin' },
  { href: '/admin/review', also: ['/admin/provider-review'] },
  { href: '/admin/trust' },
  { href: '/admin/crawl-failures' },
  { href: '/admin/directory?tab=drafts' },
  { href: '/admin/inbox' },
  { href: '/admin/camps' },
  { href: '/admin/providers' },
  { href: '/admin/people' },
  { href: '/admin/pictures' },
  { href: '/admin/crawls' },
  { href: '/admin/crawls/coverage' },
  { href: '/admin/crawl-failures?show=diagnostics' },
  { href: '/admin/aggregators' },
  { href: '/admin/crawls/usage' },
  { href: '/admin/crawls/evals' },
  { href: '/admin/insights' },
  { href: '/admin/users' },
];
const current = (pathname: string, show?: string) =>
  destinations.filter((item) => isCurrent(item, pathname, show)).map((item) => item.href);

describe('sidebar current page', () => {
  it.each([
    ['/admin', undefined, '/admin'],
    ['/admin/review', undefined, '/admin/review'],
    ['/admin/review/p-1', undefined, '/admin/review'],
    // Provider changes are a tab of Changes.
    ['/admin/provider-review', undefined, '/admin/review'],
    ['/admin/provider-review/pp-1', undefined, '/admin/review'],
    ['/admin/trust', undefined, '/admin/trust'],
    ['/admin/directory', undefined, '/admin/directory?tab=drafts'],
    ['/admin/camps', undefined, '/admin/camps'],
    ['/admin/camps/new', undefined, '/admin/camps'],
    ['/admin/camps/c-1', undefined, '/admin/camps'],
    ['/admin/providers/p-1', undefined, '/admin/providers'],
    ['/admin/people/x', undefined, '/admin/people'],
    ['/admin/aggregators/a-1', undefined, '/admin/aggregators'],
    ['/admin/insights', undefined, '/admin/insights'],
    ['/admin/users', undefined, '/admin/users'],
    ['/admin/inbox', undefined, '/admin/inbox'],
    // Pages under the crawl monitor's path are destinations of their own.
    ['/admin/crawls', undefined, '/admin/crawls'],
    ['/admin/crawls/coverage', undefined, '/admin/crawls/coverage'],
    ['/admin/crawls/usage', undefined, '/admin/crawls/usage'],
    ['/admin/crawls/evals', undefined, '/admin/crawls/evals'],
    // One page, two destinations, told apart by `show`.
    ['/admin/crawl-failures', undefined, '/admin/crawl-failures'],
    ['/admin/crawl-failures', 'diagnostics', '/admin/crawl-failures?show=diagnostics'],
    ['/admin/crawl-failures', 'failed', '/admin/crawl-failures?show=diagnostics'],
    ['/admin/crawl-failures', 'preserved', '/admin/crawl-failures?show=diagnostics'],
    ['/admin/crawl-failures', 'unknown', '/admin/crawl-failures'],
  ])('%s (show=%s) → %s', (pathname, show, href) => {
    expect(current(pathname, show)).toEqual([href]);
  });

  it('marks nothing on a page outside the sidebar', () => {
    for (const pathname of ['/admin/unknown', '/admin/reviews', '/admin/campsite', '/dashboard', '/'])
      expect(current(pathname), pathname).toEqual([]);
  });
});
