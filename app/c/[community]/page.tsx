import { SUMMER_WEEKS } from '@/lib/types';
import { browseCamp } from '@/lib/browse-camp';
import { directory as site } from '@/lib/communities';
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

export default async function CommunityPage({ params, searchParams }: Props & { searchParams: Promise<{week?: string}> }) {
  const { community } = await params;
  const { camps, coverage } = await directory(community);
  const requested = (await searchParams).week;
  const week = SUMMER_WEEKS.find(w => w.start === requested)?.start;
  const listing = site.itemList(applyDefaultRanking(camps).map(camp => ({
    name: camp.name, path: routes.campDetail(community, camp.slug),
  })));
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(listing).replace(/</g, '\\u003c') }} />
    <CampExplorer key={week ?? "all"} initialWeek={week} camps={camps.map(browseCamp)} coverage={coverage} />
  </>;
}
