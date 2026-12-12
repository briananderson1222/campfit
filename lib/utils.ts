import type { CampPricing, PricingUnit } from "./types";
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

export function lowestRate(pricing: CampPricing[], unit?: PricingUnit): CampPricing | null {
  return pricing.reduce<CampPricing | null>((lowest, rate) => {
    if (!Number.isFinite(rate.amount) || (unit && rate.unit !== unit)) return lowest;
    return !lowest || rate.amount < lowest.amount ? rate : lowest;
  }, null);
}

export function getAgeRangeSummary(
  ageGroups: { minAge: number | null; maxAge: number | null; label: string }[]
): string {
  if (ageGroups.length === 0) return "Ages not listed";
  if (ageGroups.length === 1) return ageGroups[0].label;

  const allAges = ageGroups.flatMap((g) => [g.minAge, g.maxAge].filter(Boolean));
  if (allAges.length === 0) return ageGroups.map((g) => g.label).join(", ");

  const min = Math.min(...(allAges as number[]));
  const max = Math.max(...(allAges as number[]));
  return `Ages ${min}-${max}`;
}
