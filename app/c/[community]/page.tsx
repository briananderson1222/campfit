import { communityLabel, statewide } from '@/lib/communities';
import { publicMetadata } from '@/lib/seo/public-metadata';
import { routes } from '@/lib/routes';
import { coverageText } from '@/lib/season-coverage';
import type { PlaceQuery } from '@/lib/places';
import { directory, DirectoryView } from '@/components/directory-view';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ community: string }> };

export async function generateMetadata({ params }: Props) {
  const { community } = await params;
  const { camps, coverage } = await directory(community);
  if (!camps.length) return {};
  const name = community === statewide ? 'Colorado' : communityLabel(community, camps[0].displayName);
  const season = coverage.sessions ? ` ${coverage.year}` : '';
  const intro = coverage.sessions ? coverageText(coverage) + '.' : `Browse kids’ camps near ${name}.`;
  return publicMetadata(routes.community(community), `${name} Kids Camps${season} | Dates, Ages & Prices`,
    `${intro} Compare camps by week, age, activity and price. Check registration with each provider.`);
}

export default async function CommunityPage({ params, searchParams }: Props & { searchParams: Promise<PlaceQuery & {week?: string}> }) {
  return <DirectoryView community={(await params).community} query={await searchParams} />;
}
