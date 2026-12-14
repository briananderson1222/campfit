import type { CampAgeGroup, CampFilters, CampPricing, PricingUnit } from "./types";
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

export const priceUnit: Record<PricingUnit, string> = {
  PER_WEEK: "/week", PER_DAY: "/day", PER_SESSION: "/session", PER_CAMP: "/camp", FLAT: " total",
};

export function lowestRate<T extends Pick<CampPricing, "amount" | "unit">>(pricing: T[], unit?: PricingUnit): T | null {
  return pricing.reduce<T | null>((lowest, rate) => {
    if (!Number.isFinite(rate.amount) || (unit && rate.unit !== unit)) return lowest;
    return !lowest || rate.amount < lowest.amount ? rate : lowest;
  }, null);
}

export function matchesAgeGroup(
  group: Pick<CampAgeGroup, "minAge" | "maxAge" | "minGrade" | "maxGrade">,
  selection: NonNullable<CampFilters["ageGroup"]>,
): boolean {
  if (group.minGrade != null || group.maxGrade != null) {
    return (group.minGrade ?? -1) <= selection.maxGrade && (group.maxGrade ?? 12) >= selection.minGrade;
  }
  if (group.minAge == null && group.maxAge == null) return false;
  return (group.minAge ?? 0) <= selection.maxAge && (group.maxAge ?? Infinity) >= selection.minAge;
}

type AgeBand = { minAge: number | null; maxAge: number | null; label: string };

/** Keep grades and program labels alongside ages, without printing a range twice. */
export function formatAgeBand({ label, minAge, maxAge }: AgeBand): string {
  const name = label.trim();
  if (minAge == null || maxAge == null) return name || "Ages not listed";
  const range = minAge === maxAge ? `Age ${minAge}` : `Ages ${minAge}–${maxAge}`;
  if (!name) return range;
  const match = /^(?:(?:children\s+)?ages?\s*)?(\d+(?:\.\d+)?)\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?)(?:\s+years? old)?(?=$|[\s,;()])/i.exec(name);
  if (match && Number(match[1]) === minAge && Number(match[2]) === maxAge) {
    return range + name.slice(match[0].length);
  }
  if (minAge === maxAge && name.toLowerCase() === range.toLowerCase()) return range;
  // Named programs can already include their age band after the title.
  const suffix = /\bages?\s+(\d+(?:\.\d+)?)(?:\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?))?\s*\)?$/i.exec(name);
  if (suffix && Number(suffix[1]) === minAge && Number(suffix[2] ?? suffix[1]) === maxAge) return name;
  return `${name} (${range.toLowerCase()})`;
}

export function getAgeRangeSummary(ageGroups: AgeBand[]): string {
  if (ageGroups.length === 0) return "Ages not listed";
  if (ageGroups.length === 1) return formatAgeBand(ageGroups[0]);
  // Joining unrelated bands into a single range can imply eligibility in a gap.
  const labels = [...new Set(ageGroups.map(formatAgeBand))];
  if (ageGroups.some(g => g.minAge == null || g.maxAge == null)) return labels.join(", ");
  const sorted = [...ageGroups].sort((a, b) => a.minAge! - b.minAge!);
  let max = sorted[0].maxAge!;
  for (const band of sorted.slice(1)) {
    const adjacent = Number.isInteger(max) && Number.isInteger(band.minAge) ? 1 : 0;
    if (band.minAge! > max + adjacent) return labels.join(", ");
    max = Math.max(max, band.maxAge!);
  }
  return formatAgeBand({ minAge: sorted[0].minAge, maxAge: max, label: "" });
}
