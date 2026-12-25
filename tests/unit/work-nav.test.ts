import { describe, expect, it } from 'vitest';
import { isCurrent } from '@/app/admin/admin-sidebar';

// Every sidebar destination, as the sidebar declares it.
const destinations = [
  { href: '/admin' },
  { href: '/admin/changes', also: ['/admin/provider-changes'] },
  { href: '/admin/flags' },
  { href: '/admin/source-checks' },
  { href: '/admin/drafts' },
  { href: '/admin/requests' },
  { href: '/admin/camps' },
  { href: '/admin/providers' },
  { href: '/admin/staff' },
  { href: '/admin/pictures' },
  { href: '/admin/crawls' },
  { href: '/admin/crawls/refresh' },
  { href: '/admin/crawls/diagnostics' },
  { href: '/admin/discovery' },
  { href: '/admin/crawls/usage' },
  { href: '/admin/crawls/evals' },
  { href: '/admin/insights' },
  { href: '/admin/users' },
  { href: '/admin/assistants' },
];
const current = (pathname: string) =>
  destinations.filter((item) => isCurrent(item, pathname)).map((item) => item.href);

describe('sidebar current page', () => {
  it.each([
    ['/admin', '/admin'],
    ['/admin/changes', '/admin/changes'],
    ['/admin/changes/p-1', '/admin/changes'],
    // Provider changes are a tab of Changes.
    ['/admin/provider-changes', '/admin/changes'],
    ['/admin/provider-changes/pp-1', '/admin/changes'],
    ['/admin/flags', '/admin/flags'],
    ['/admin/drafts', '/admin/drafts'],
    ['/admin/camps', '/admin/camps'],
    ['/admin/camps/new', '/admin/camps'],
    ['/admin/camps/c-1', '/admin/camps'],
    ['/admin/providers/p-1', '/admin/providers'],
    ['/admin/staff/x', '/admin/staff'],
    ['/admin/discovery/a-1', '/admin/discovery'],
    ['/admin/insights', '/admin/insights'],
    ['/admin/users', '/admin/users'],
    ['/admin/requests', '/admin/requests'],
    // Pages under the crawl monitor's path are destinations of their own.
    ['/admin/crawls', '/admin/crawls'],
    ['/admin/crawls/refresh', '/admin/crawls/refresh'],
    ['/admin/crawls/usage', '/admin/crawls/usage'],
    ['/admin/crawls/evals', '/admin/crawls/evals'],
    ['/admin/crawls/diagnostics', '/admin/crawls/diagnostics'],
    ['/admin/source-checks', '/admin/source-checks'],
  ])('%s → %s', (pathname, href) => {
    expect(current(pathname)).toEqual([href]);
  });

  it('marks nothing on a page outside the sidebar', () => {
    for (const pathname of ['/admin/unknown', '/admin/reviews', '/admin/campsite', '/dashboard', '/'])
      expect(current(pathname), pathname).toEqual([]);
  });
});
