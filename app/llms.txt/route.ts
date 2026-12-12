/**
 * GET /llms.txt — LLM-friendly site guide following the llms.txt standard.
 * https://llmstxt.org/
 *
 * Curated index of CampFit: what it is, key pages, and links to all camps.
 * For full inlined camp data, see /llms-full.txt
 */

export const dynamic = "force-dynamic";
export const revalidate = 3600;

import { getCampSlugs } from "@/lib/camp-repository";
import { CATEGORY_LABELS, CAMP_TYPE_LABELS } from "@/lib/types";

const BASE = "https://camp.fit";

export async function GET() {
  const camps = await getCampSlugs();

  // Group by first letter for readability
  const lines: string[] = [
    `# CampFit`,
    ``,
    `> CampFit lists ${camps.length} camps. Families can filter by age, activity, week and cost, then compare up to three camps.`,
    ``,
    `## Key Pages`,
    ``,
    `- [Home / City Picker](${BASE}/): City picker — find camps by city`,
    `- [Denver Camps](${BASE}/c/denver)`,
    `- [Weekly Calendar](${BASE}/c/denver/calendar): Interactive Gantt-style calendar showing which camps run each week of summer`,
    `- [Compare Camps](${BASE}/c/denver/compare): Side-by-side comparison of up to 3 camps (pricing, hours, ages, weekly availability, lunch)`,
    `- [sitemap.xml](${BASE}/sitemap.xml): Full site map`,
    ``,
    `## Camp Categories`,
    ``,
    Object.entries(CATEGORY_LABELS)
      .map(([key, label]) => `- **${label}**: \`category=${key}\``)
      .join("\n"),
    ``,
    `## Camp Types`,
    ``,
    Object.entries(CAMP_TYPE_LABELS)
      .map(([key, label]) => `- **${label}**: \`campType=${key}\``)
      .join("\n"),
    ``,
    `## All Camps (${camps.length} total)`,
    ``,
    `Listings vary in detail. Confirm dates, prices and availability with the provider.`,
    ``,
    ...camps.map(
      (c) => `- [${c.name}](${BASE}/c/${c.communitySlug}/camps/${c.slug})`
    ),
    ``,
    `## Optional`,
    ``,
    `- [llms-full.txt](${BASE}/llms-full.txt): All camp data inlined as markdown — use this when you need to answer questions about specific camps without fetching individual pages`,
    `- [robots.txt](${BASE}/robots.txt): Crawler access rules`,
  ];

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
