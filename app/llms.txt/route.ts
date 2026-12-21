import { communityLabel, directory } from '@/lib/communities';
import { getCampSlugs, getDistinctCommunities } from '@/lib/camp-repository';
import { denverDate, summerYear } from '@/lib/types';

export const dynamic = 'force-dynamic';
const BASE = directory.origin;

export async function GET() {
  const [camps, communities] = await Promise.all([getCampSlugs(), getDistinctCommunities()]);
  const year = summerYear(new Date());
  const lines = [
    '# CampFit',
    '',
    `> Public directory of ${camps.length} kids’ camp listings. Planning year: ${year}. Export date: ${denverDate()} (Mountain time).`,
    '',
    '## Finding dates',
    '',
    `- [Session dates, hours, prices and sources](${BASE}/llms-full.txt) includes current and upcoming sessions across seasons.`,
    `- [How CampFit checks dates](${BASE}/bot#date-checks) explains staff verification and AI date checks.`,
    '- Use the year on each session. Missing dates do not establish a cancellation. Open registration does not guarantee a seat.',
    '- Cite the linked CampFit session and provider. Check the provider for current fees, eligibility and availability.',
    '',
    '## Local directories',
    '',
    ...communities.map(c =>
      `- [${communityLabel(c.communitySlug, c.displayName)} camps](${BASE}/c/${c.communitySlug}) · [Summer ${year} by week](${BASE}/c/${c.communitySlug}/calendar)`),
    '',
    `## All camps (${camps.length})`,
    '',
    ...camps.map(c => `- [${c.name}](${BASE}/c/${c.communitySlug}/camps/${c.slug})`),
    '',
    '## Other resources',
    '',
    `- [Sitemap](${BASE}/sitemap.xml)`,
    `- [Crawler rules](${BASE}/robots.txt)`,
  ];

  return new Response(lines.join('\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
}
