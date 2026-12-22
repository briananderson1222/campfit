import { directory } from '@/lib/communities';
import type { MetadataRoute } from 'next';
import { getCampSlugs, getDistinctCommunities } from '@/lib/camp-repository';
import { resolvePgConfig } from '@/lib/db-config';
import { GUIDE_PATHS } from '@/lib/guides/catalog';
import { routes } from '@/lib/routes';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // A crawl attempt also bumps Camp.updatedAt. Omit lastmod until we can
  // distinguish substantive public edits from internal bookkeeping.
  const paths = ['/', '/c/colorado', '/c/colorado/calendar', ...GUIDE_PATHS, '/bot', '/contact', '/privacy', '/premium', '/terms'];
  if (resolvePgConfig()) {
    const [camps, communities] = await Promise.all([getCampSlugs(), getDistinctCommunities()]);
    for (const { communitySlug } of communities) {
      paths.push(routes.community(communitySlug), routes.communityCalendar(communitySlug));
    }
    for (const camp of camps) paths.push(routes.campDetail(camp.communitySlug, camp.slug));
  }
  return paths.map(path => ({ url: directory.canonical(path) }));
}
