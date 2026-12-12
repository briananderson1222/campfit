/**
 * GET /llms-full.txt — Complete CampFit camp data as markdown.
 * https://llmstxt.org/
 *
 * All camps inlined with full details — pricing, ages, schedules, registration.
 * Use this when an LLM needs to answer questions about camps without fetching
 * individual pages (e.g. "which STEM camps are under $400/week for ages 8-10?")
 */

export const dynamic = "force-dynamic";
export const revalidate = 3600;

import { getAllCamps, getDistinctCommunities } from "@/lib/camp-repository";
import {
  CATEGORY_LABELS,
  CAMP_TYPE_LABELS,
  getEffectiveStatus,
  Camp,
} from "@/lib/types";
import { formatCurrency, priceUnit } from "@/lib/utils";

const BASE = "https://camp.fit";

function campToMarkdown(camp: Camp): string {
  const lines: string[] = [];

  lines.push(`### [${camp.name}](${BASE}/c/${camp.communitySlug}/camps/${camp.slug})`);
  lines.push(``);

  const meta: string[] = [
    `**Community:** ${camp.displayName}`,
    `**Category:** ${CATEGORY_LABELS[camp.category]}`,
    `**Type:** ${CAMP_TYPE_LABELS[camp.campType]}`,
  ];
  if (camp.neighborhood) meta.push(`**Neighborhood:** ${camp.neighborhood}`);
  if (camp.registrationStatus) meta.push(`**Registration:** ${getEffectiveStatus(camp.registrationStatus, camp.registrationOpenDate, camp.registrationCloseDate ?? null)}`);
  lines.push(meta.join(" · "));
  lines.push(``);

  if (camp.description) {
    lines.push(camp.description);
    lines.push(``);
  }

  // Ages
  if (camp.ageGroups.length > 0) {
    const ageStr = camp.ageGroups.map((ag) => {
      if (ag.minAge !== null && ag.maxAge !== null) {
        return `${ag.label} (ages ${ag.minAge}–${ag.maxAge})`;
      }
      return ag.label;
    }).join(", ");
    lines.push(`**Ages:** ${ageStr}`);
    lines.push(``);
  }

  // Pricing
  if (camp.pricing.length > 0) {
    const priceStr = camp.pricing.filter(p => Number.isFinite(p.amount)).map((p) => {
      const discount = p.discountNotes ? ` (${p.discountNotes})` : "";
      return `${p.label}: ${formatCurrency(p.amount)}${priceUnit[p.unit]}${discount}`;
    }).join("; ");
    if (priceStr) lines.push(`**Pricing:** ${priceStr}`);
    lines.push(``);
  }

  if (camp.schedules.length) {
    lines.push("**Current and upcoming sessions**");
    for (const session of camp.schedules) {
      const range = session.endDate && session.endDate !== session.startDate
        ? `${session.startDate} to ${session.endDate}` : session.startDate;
      const hours = [session.startTime, session.endTime].filter(Boolean).join("–");
      const details = [session.label, range, hours, session.earlyDropOff && `Early drop-off ${session.earlyDropOff}`,
        session.latePickup && `Late pickup ${session.latePickup}`];
      lines.push(`- ${details.filter(Boolean).join(" · ")}`);
    }
    lines.push("");
  } else {
    lines.push("No current or upcoming dates listed.", "");
  }

  if (camp.lunchIncluded) {
    lines.push(`**Lunch:** Included`);
    lines.push(``);
  }

  if (camp.registrationOpenDate) {
    lines.push(`**Registration opens:** ${[camp.registrationOpenDate, camp.registrationOpenTime].filter(Boolean).join(" at ")}`);
    lines.push(``);
  }

  if (camp.websiteUrl) {
    lines.push(`**Camp website:** ${camp.websiteUrl}`);
    lines.push(``);
  }

  if (camp.interestingDetails) {
    lines.push(`> ${camp.interestingDetails}`);
    lines.push(``);
  }

  return lines.join("\n");
}

export async function GET() {
  const communities = await getDistinctCommunities();
  const campArrays = await Promise.all(
    communities.map((c) => getAllCamps(c.communitySlug))
  );
  const camps = campArrays.flat();

  // Group camps by category
  const byCategory = new Map<string, Camp[]>();
  for (const camp of camps) {
    const cat = camp.category;
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat)!.push(camp);
  }

  const lines: string[] = [
    `# CampFit — Complete Camp Directory`,
    ``,
    `> CampFit lists ${camps.length} ${camps.length === 1 ? 'camp' : 'camps'} in ${communities.length} ${communities.length === 1 ? 'community' : 'communities'}. All prices are in USD.`,
    ``,
    `**Base URL:** ${BASE}`,
    `Confirm dates, prices and availability with each provider before registering.`,
    ``,
    `**How to use this file:** Search for camp names, filter by category headers, or scan pricing and age data to answer parent questions about kids' camps.`,
    ``,
    `---`,
    ``,
  ];

  for (const [category, categoryCamps] of Array.from(byCategory.entries())) {
    lines.push(`## ${CATEGORY_LABELS[category as keyof typeof CATEGORY_LABELS] ?? category} (${categoryCamps.length} camps)`);
    lines.push(``);
    for (const camp of categoryCamps) {
      lines.push(campToMarkdown(camp));
      lines.push(`---`);
      lines.push(``);
    }
  }

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
