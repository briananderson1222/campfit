import { listingZone, zoneLabel } from '@/lib/date-format';
import { registrationSeasonLabel } from "@/lib/registration-season";
import { venueCity } from '@/lib/venue';
import { communityLabel, directory } from '@/lib/communities';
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

import { publicDateChecks } from '@/lib/session-date-checks';
import { coverageText, reviewText, seasonCoverage } from '@/lib/season-coverage';
import { trustStatus } from '@/lib/trust';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { lunchSummary, sessionHours, sessionRateLabel } from "@/lib/public-availability";
import { sessionAgesLabel } from "@/lib/session-ages";
import { getAllCamps, getDistinctCommunities } from "@/lib/camp-repository";
import {
  CATEGORY_LABELS,
  CAMP_TYPE_LABELS, denverDate, SUMMER_YEAR,
  Camp,
} from "@/lib/types";
import { formatAgeBand, formatCurrency, priceUnit } from "@/lib/utils";

const BASE = directory.origin;

function campToMarkdown(camp: Camp, checks: ReadonlyMap<string, string>): string {
  const canonical = `${BASE}/c/${camp.communitySlug}/camps/${camp.slug}`;
  const lines: string[] = [];

  lines.push(`### [${camp.name}](${canonical})`);
  lines.push(``);

  const meta: string[] = [
    `**Community:** ${communityLabel(camp.communitySlug, camp.displayName)}`,
    `**Category:** ${CATEGORY_LABELS[camp.category]}`,
    `**Type:** ${CAMP_TYPE_LABELS[camp.campType]}`,
  ];
  meta.push(`**Listing review:** ${trustStatus(camp).label}`);
  if (!camp.schedules.some(s=>s.startDate.startsWith(SUMMER_YEAR+'-'))) {
    meta.push(`**${SUMMER_YEAR} schedule:** Pending. Do not infer dates, hours or rates from other seasons.`);
  }
  if (venueCity(camp)) meta.push(`**Venue city:** ${venueCity(camp)}`);
  if (camp.address) meta.push(`**Listed address:** ${camp.address}`);
  if (camp.neighborhood) meta.push(`**Neighborhood:** ${camp.neighborhood}`);
  if (camp.registrationStatus) meta.push(`**Registration:** ${camp.registrationStatus}`);
  lines.push(meta.join(" · "));
  lines.push(``);

  if (camp.description) {
    lines.push(camp.description);
    lines.push(``);
  }

  // Ages
  if (camp.ageGroups.length > 0) {
    const ageStr = camp.ageGroups.map(formatAgeBand).join(", ");
    lines.push(`**Ages:** ${ageStr}`);
    lines.push(``);
  }

  // Pricing
  if (camp.pricing.length > 0) {
    const priceStr = camp.pricing.filter(p => !p.scheduleId && Number.isFinite(p.amount)).map((p) => {
      const discount = p.discountNotes ? ` (${p.discountNotes})` : "";
      const age = p.ageQualifier ? ` (${p.ageQualifier})` : "";
      return `${p.label}${age}: ${formatCurrency(p.amount)}${priceUnit[p.unit]}${discount}`;
    }).join("; ");
    if (priceStr) lines.push(`**Pricing:** ${priceStr}`);
    lines.push(``);
  }

  if (camp.schedules.length) {
    lines.push("**Current and upcoming sessions**");
    for (const session of camp.schedules) {
      const range = session.endDate && session.endDate !== session.startDate
        ? `${session.startDate} to ${session.endDate}` : session.startDate;
      const hours = sessionHours(session);
      const details = [session.label, range, sessionAgesLabel(session), hours, session.earlyDropOff && `Early drop-off ${session.earlyDropOff}`,
        session.latePickup && `Late pickup ${session.latePickup}`];
      for(const rate of camp.pricing.filter(p=>p.scheduleId===session.id && Number.isFinite(p.amount))) {
        details.push([sessionRateLabel(session,rate.label),formatCurrency(rate.amount)+priceUnit[rate.unit],rate.ageQualifier,rate.discountNotes].filter(Boolean).join(' '));
      }
      const checked = checks.get(session.id);
      if (checked) details.push(`AI date check on ${checked}`);
      details.push(`[Session](${canonical}#session-${encodeURIComponent(session.id)})`);
      lines.push(`- ${details.filter(Boolean).join(" · ")}`);
    }
    lines.push("");
  } else {
    lines.push("No current or upcoming dates listed.", "");
  }

  if (camp.lunchIncluded && camp.schedules.length) {
    lines.push(`**Lunch:** ${lunchSummary(camp)}`);
    lines.push(``);
  }

  if (camp.registrationOpenDate) {
    const season = camp.registrationSeason ? ` (${registrationSeasonLabel(camp.registrationSeason, camp)})` : "";
    const zone = zoneLabel(listingZone(camp));
    lines.push(`**Registration opens:** ${camp.registrationOpenDate}${camp.registrationOpenTime && zone ? ` at ${camp.registrationOpenTime} ${zone}` : ""}${season}`);
    lines.push(``);
  }

  const website = safeExternalHref(camp.websiteUrl);
  if (website) {
    lines.push(`**Camp website:** ${website}`);
    lines.push(``);
  }

  if (camp.paymentTerms) {
    lines.push(`**Payment:** ${camp.paymentTerms}`);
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
  const checks = await publicDateChecks(camps);
  const coverage = seasonCoverage(camps, checks);

  // Group camps by category
  const byCategory = new Map<string, Camp[]>();
  for (const camp of camps) {
    const cat = camp.category;
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat)!.push(camp);
  }

  const lines: string[] = [
    `# CampFit public camp directory`,
    ``,
    `> CampFit lists ${camps.length} ${camps.length === 1 ? 'camp' : 'camps'} in ${communities.length} ${communities.length === 1 ? 'community' : 'communities'}. All prices are in USD.`,
    ``,
    `**Base URL:** ${BASE}`,
    `**Export date:** ${denverDate()} (Mountain time). Each session has its own year. The export date does not establish when a listing was checked.`,
    coverageText(coverage), reviewText(coverage),
    `[About these checks](${BASE}/bot#date-checks). Automatic checks cover session dates only. Open registration does not guarantee seats. Rates and age ranges can vary by session.`,
    `Confirm dates, prices and availability with each provider before registering.`,
    ``,
    `Cite the individual session link and the provider website. Missing dates or prices mean the details are unknown.`,
    ``,
    `---`,
    ``,
  ];

  for (const [category, categoryCamps] of Array.from(byCategory.entries())) {
    lines.push(`## ${CATEGORY_LABELS[category as keyof typeof CATEGORY_LABELS] ?? category} (${categoryCamps.length} ${categoryCamps.length === 1 ? 'camp' : 'camps'})`);
    lines.push(``);
    for (const camp of categoryCamps) {
      lines.push(campToMarkdown(camp, checks));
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
