import { cache } from 'react';
import { getAllCamps } from '@/lib/camp-repository';
import { CampExplorer } from '@/components/camp-explorer';
import { publicDateChecks } from '@/lib/session-date-checks';
import { coverageText, seasonCoverage } from '@/lib/season-coverage';
import { publicMetadata } from '@/lib/seo/public-metadata';
import { routes } from '@/lib/routes';
import { applyDefaultRanking } from '@/lib/trust';

export const dynamic = 'force-dynamic';

const directory = cache(async (slug: string) => {
  const camps = await getAllCamps(slug);
  const coverage = seasonCoverage(camps, await publicDateChecks(camps));
  return { camps, coverage };
});

type Props = { params: Promise<{ community: string }> };

export async function generateMetadata({ params }: Props) {
  const { community } = await params;
  const { camps, coverage } = await directory(community);
  if (!camps.length) return {};
  const name = camps[0].displayName;
  const season = coverage.sessions ? ` ${coverage.year}` : '';
  const intro = coverage.sessions ? coverageText(coverage) + '.' : `Browse kids’ camps near ${name}.`;
  return publicMetadata(routes.community(community), `${name} Kids Camps${season} | Dates, Ages & Prices`,
    `${intro} Compare camps by week, age, activity and price. Check registration with each provider.`);
}

export default async function CommunityPage({ params }: Props) {
  const { community } = await params;
  const { camps, coverage } = await directory(community);
  const listing = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    numberOfItems: camps.length,
    itemListElement: applyDefaultRanking(camps).map((camp, i) => ({
      '@type': 'ListItem', position: i + 1, name: camp.name,
      url: 'https://camp.fit' + routes.campDetail(community, camp.slug),
    })),
  };
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(listing).replace(/</g, '\\u003c') }} />
    <CampExplorer camps={camps} coverage={coverage} />
  </>;
}
